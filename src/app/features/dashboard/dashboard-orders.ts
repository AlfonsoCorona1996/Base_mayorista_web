import { inject } from "@angular/core";
import { collection, getCountFromServer, query, where } from "firebase/firestore";
import { FIRESTORE } from "../../core/firebase.providers";
import { ORDERS_SNAPSHOT_SOURCE, OrdersService, type OrdersSnapshotSource, type OrdersSnapshotEvent } from "../../core/orders.service";
import type { BusinessId } from "../../core/rbac.constants";

/** Ningún KPI o alerta actual utiliza status=closed. Los demás estados, incluso
 * los antiguos, siguen siendo necesarios. Firestore omite campos ausentes en !=.
 * Se comprueba la cobertura antes de publicar el primer resultado acotado. */
async function expectedCount(ids: BusinessId[]): Promise<number> {
  const all = query(collection(FIRESTORE, "orders"), where("business_id", "in", ids));
  const [total, closed] = await Promise.all([
    getCountFromServer(all),
    getCountFromServer(query(all, where("status", "==", "closed"))),
  ]);
  return total.data().count - closed.data().count;
}

export function dashboardSource(
  source: OrdersSnapshotSource,
  count = expectedCount,
): OrdersSnapshotSource {
  return {
    listen(ids, next, error) {
      let stopped = false;
      let full = false;
      let validated = false;
      let expected: number | undefined;
      let first: OrdersSnapshotEvent | undefined;
      let cancel: (() => void) | undefined;
      const fallback = () => {
        if (stopped || full) return;
        full = true;
        clearTimeout(timer);
        cancel?.();
        first = undefined;
        cancel = source.listen(ids, next, error);
      };
      const verify = () => {
        if (stopped || full || validated || expected === undefined || !first) return;
        if (first.size !== expected) return fallback();
        validated = true;
        clearTimeout(timer);
        next(first);
        first = undefined;
      };
      const timer = setTimeout(fallback, 8000);
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        fallback();
      } else {
        void count(ids).then(n => { expected = n; verify(); }, fallback);
        const stopFiltered = source.listen(ids, event => {
          if (full || stopped) return;
          if (validated) return next(event);
          if (event.fromCache) return;
          first = event;
          verify();
        }, cause => validated ? error(cause) : fallback(), true);
        if (full) stopFiltered();
        else cancel = stopFiltered;
      }
      return () => {
        stopped = true;
        clearTimeout(timer);
        first = undefined;
        cancel?.();
      };
    },
  };
}

/** Nunca entregar datos parciales al servicio compartido de Pedidos, Finanzas o Historial. */
export const dashboardOrdersProviders = [
  {
    provide: ORDERS_SNAPSHOT_SOURCE,
    useFactory: () => dashboardSource(inject(ORDERS_SNAPSHOT_SOURCE, { skipSelf: true })),
  },
  {
    provide: OrdersService,
    useFactory: () => {
      const shared = inject(OrdersService, { skipSelf: true });
      return shared.hasCurrentListener() ? shared : new OrdersService();
    },
  },
];
