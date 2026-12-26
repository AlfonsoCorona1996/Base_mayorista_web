import { DASHBOARD_ORDERS, type DashboardOrders } from "../../core/smart-alerts.service";
import { computed, DestroyRef, inject, signal } from "@angular/core";
import { collection, getCountFromServer, query, where } from "firebase/firestore";
import { FIRESTORE } from "../../core/firebase.providers";
import { ORDERS_SNAPSHOT_SOURCE, OrdersService, type OrdersSnapshotSource, type OrdersSnapshotEvent } from "../../core/orders.service";
import type { BusinessId } from "../../core/rbac.constants";

/** Ningún KPI o alerta actual utiliza status=closed. Los demás estados, incluso
 * los antiguos, siguen siendo necesarios. Firestore omite campos ausentes en !=.
 * Se comprueba la cobertura antes de publicar el primer resultado acotado. */
async function expectedCount(ids: BusinessId[]) {
  const all = query(collection(FIRESTORE, "orders"), where("business_id", "in", ids));
  const [total, closed] = await Promise.all([
    getCountFromServer(all),
    getCountFromServer(query(all, where("status", "==", "closed"))),
  ]);
  return { total: total.data().count, active: total.data().count - closed.data().count };
}

// Solo para resolver diferencias persistentes en negocios pequeños con
// pedidos antiguos sin status. Una fila adicional detecta crecimiento concurrente.
const LEGACY_MAX = 300;

export function dashboardSource(
  source: OrdersSnapshotSource,
  count = expectedCount,
): OrdersSnapshotSource {
  return {
    listen(ids, next, error) {
      let phase: "checking" | "filtered" | "legacy" | "stopped" = "checking";
      let cancel: (() => void) | undefined;
      let expected: Awaited<ReturnType<typeof count>> | undefined;
      let first: OrdersSnapshotEvent | undefined;
      let checkedAgain = false;

      const stop = () => {
        if (phase === "stopped") return;
        phase = "stopped";
        clearTimeout(timer);
        first = undefined;
        cancel?.();
      };
      const fail = (cause: unknown) => {
        if (phase === "stopped") return;
        stop();
        error(cause);
      };
      const timer = setTimeout(() => fail(new Error("No se pudo verificar el panel a tiempo.")), 8000);

      function verify() {
        if (phase !== "checking" || !first || !expected) return;
        if (first.size === expected.active) {
          phase = "filtered";
          clearTimeout(timer);
          const confirmed = first;
          first = undefined;
          next(confirmed);
          return;
        }
        // Los dos conteos y el snapshot no son atómicos. Confirmar una vez
        // antes de atribuir la diferencia a registros antiguos.
        if (!checkedAgain) {
          checkedAgain = true;
          expected = undefined;
          recount();
          return;
        }
        if (expected.total > LEGACY_MAX || expected.active < first.size) {
          fail(new Error("El conteo de pedidos no coincide con el panel."));
          return;
        }
        phase = "legacy";
        first = undefined;
        cancel?.();
        cancel = undefined;
        const dispose = source.listen(ids, event => {
          if (phase !== "legacy" || event.fromCache) return;
          if (event.size > LEGACY_MAX) {
            fail(new Error("Se superó el límite de comprobación del panel."));
            return;
          }
          clearTimeout(timer);
          next(event);
        }, fail, false, LEGACY_MAX + 1);
        if (phase === "legacy") cancel = dispose;
        else dispose();
      }

      function recount() {
        void count(ids).then(result => {
          if (phase !== "checking") return;
          expected = result;
          verify();
        }, fail);
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        fail(new Error("Sin conexión para verificar los pedidos."));
        return stop;
      }
      const dispose = source.listen(ids, event => {
        if (phase === "filtered") return next(event);
        if (phase !== "checking" || event.fromCache) return;
        first = event;
        verify();
      }, cause => {
        if (phase === "checking" || phase === "filtered") fail(cause);
      }, true);
      if (phase === "checking") {
        cancel = dispose;
        recount();
      } else dispose();
      return stop;
    },
  };
}

/** Los retornos breves a Inicio reutilizan el historial. Para estancias largas
 * se espera la cobertura del servidor antes de liberar el historial compartido. */
export function dashboardOrders(
  shared: OrdersService, local: OrdersService, destroy: DestroyRef,
): DashboardOrders {
  if (!shared.hasCurrentListener()) return local;
  const active = signal(shared);
  let timer: ReturnType<typeof setTimeout> | undefined;
  destroy.onDestroy(() => clearTimeout(timer));
  return {
    list: computed(() => active().list()),
    syncState: computed(() => active().syncState()),
    async loadFromFirestore() {
      if (destroy.destroyed) return;
      if (active() === local || !shared.hasCurrentListener()) {
        clearTimeout(timer);
        active.set(local);
        return local.loadFromFirestore();
      }
      const loading = shared.loadFromFirestore();
      const release = shared.captureHistoryRelease();
      await loading;
      if (destroy.destroyed || !shared.hasCurrentListener()) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (destroy.destroyed || shared.syncState() !== "server") return;
        await local.loadFromFirestore();
        if (destroy.destroyed || active() === local) return;
        if (local.syncState() === "server" && release()) active.set(local);
        else local.stopListening();
      }, 5000);
    },
  };
}

/** Nunca entregar datos parciales al servicio compartido de Pedidos, Finanzas o Historial. */
export const dashboardOrdersProviders = [
  {
    provide: ORDERS_SNAPSHOT_SOURCE,
    useFactory: () => dashboardSource(inject(ORDERS_SNAPSHOT_SOURCE, { skipSelf: true })),
  },
  OrdersService,
  {
    provide: DASHBOARD_ORDERS,
    useFactory: () => dashboardOrders(
      inject(OrdersService, { skipSelf: true }), inject(OrdersService), inject(DestroyRef),
    ),
  },
];
