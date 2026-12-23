import { provideHttpClient } from "@angular/common/http";
import { TestBed } from "@angular/core/testing";
import { collection, getDocs, query, where, connectFirestoreEmulator, doc, getDocFromServer, setDoc } from "firebase/firestore";
import { connectAuthEmulator } from "firebase/auth";
import { FIRESTORE, FIREBASE_AUTH } from "./firebase.providers";
import { BusinessScopeService } from "./business-scope.service";
import { OrdersService, type Order } from "./orders.service";
import { ReturnsService } from "./returns.service";
import { FeatureFlagsService } from "./feature-flags.service";
import { isTrulyClosed } from "./order-closure";

// Solo en un emulador vacío y desechable. Ejecutar este archivo de forma aislada.
// El artículo confirmado simula el resultado de la API de artículos de Node.
describe("Ciclo de pedido nuevo en Firestore Emulator", () => {
  beforeAll(() => {
    connectFirestoreEmulator(FIRESTORE, "127.0.0.1", 8080);
    connectAuthEmulator(FIREBASE_AUTH, "http://127.0.0.1:9099", { disableWarnings: true });
  });
  it("pagina movimientos con la misma fecha sin duplicarlos ni omitirlos", async () => {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(),
      { provide: BusinessScopeService, useValue: {
        activeBusinessIds: () => ["bm"], availableBusinessIds: () => ["bm"], writeBusinessId: () => "bm",
      } },
    ] });
    const orders = TestBed.inject(OrdersService);
    const id = crypto.randomUUID();
    const createdAt = new Date();
    await Promise.all(Array.from({length: 24}, (_, i) =>
      setDoc(doc(FIRESTORE, "orders", id, "events", "event-" + i), {createdAt, type: "ITEM_PACKED"})));
    const first = await orders.listEventsPage(id);
    const second = await orders.listEventsPage(id, 20, first.cursor);
    expect(first.events.length).toBe(20);
    expect(second.events.length).toBe(4);
    expect(new Set([...first.events, ...second.events].map(e => e.id)).size).toBe(24);
  }, 25000);

  for (const advance of [100, 300]) {
    it("con anticipo de " + advance + " conserva el cierre y acredita una sola devolución", async () => {
      TestBed.configureTestingModule({ providers: [
        provideHttpClient(),
        { provide: BusinessScopeService, useValue: {
          activeBusinessIds: () => ["bm"], availableBusinessIds: () => ["bm"], writeBusinessId: () => "bm",
        } },
        { provide: FeatureFlagsService, useValue: { enabled: () => true } },
      ] });
      const orders = TestBed.inject(OrdersService);
      const returns = TestBed.inject(ReturnsService);
      const customer = doc(FIRESTORE, "customers", "test-" + crypto.randomUUID());
      const accountId = "test-" + crypto.randomUUID();
      await setDoc(customer, { business_id: "bm", customer_id: customer.id, credit_balance: 0 });
      await setDoc(doc(FIRESTORE, "finance_accounts", accountId), { business_id: "bm", balance: 0, active: true });
      await orders.loadFromFirestore();
      const id = await orders.createDraft(customer.id, null, "Test", "bm");
      const ref = doc(FIRESTORE, "orders", id);
      const read = async () => (await getDocFromServer(ref)).data() as Order;
      expect((await read()).status).toBe("borrador");
      await setDoc(ref, { status: "empaque", items: [{
        item_id: "i0", title: "Blusa", source: "catalogo", state: "empaque", quantity: 1,
        confirmed_qty: 1, confirmation_state: "confirmed", price_clienta: 300, price_cost: 180, supplier_id: "s1",
      }], totals: { total_amount: 300, balance_due: 300, paid_amount: 0 } }, { merge: true });
      await orders.markReadyForRoute(id, 1);
      const pay = (amount: number) => orders.registerCustomerCollection(id, amount, "efectivo", null, null, { accountId });
      await pay(advance);
      expect((await read()).status).toBe("ready_for_route");
      await orders.markSettlement(id, "reconciled");
      expect(isTrulyClosed(await read())).toBeFalse();
      expect((await orders.markOrderDelivered(id)).ok).toBeTrue();
      const delivered = await read();
      expect(delivered.delivery_status).toBe("delivered");
      expect(delivered.totals?.balance_due).toBe(300 - advance);
      if (advance < 300) {
        await orders.markSettlement(id, "reconciled");
        expect((await read()).status).toBe("pagado_parcial");
        await pay(300 - advance);
      }
      if (advance === 300) {
        // La vista conserva la conciliación, otra sesión modifica el documento.
        await setDoc(ref, { settlement_status: "difference" }, { merge: true });
        await expectAsync(orders.closeReconciledOrder(id)).toBeRejectedWithError(/Revisa/);
        await setDoc(ref, { settlement_status: "reconciled", totals: { paid_amount: 200 } }, { merge: true });
        await expectAsync(orders.closeReconciledOrder(id)).toBeRejectedWithError(/Revisa/);
        expect((await read()).status).not.toBe("closed");
        await setDoc(ref, { totals: { paid_amount: 300 } }, { merge: true });
        await Promise.all([orders.closeReconciledOrder(id), orders.closeReconciledOrder(id)]);
      } else {
        await expectAsync(orders.closeReconciledOrder(id)).toBeRejected();
        await orders.markSettlement(id, "reconciled");
      }
      const events = await getDocs(query(collection(FIRESTORE, "order_settlement_events"), where("order_id", "==", id)));
      expect(events.size).toBe(advance === 300 ? 2 : 3);
      const closed = await read();
      expect(isTrulyClosed(closed)).toBeTrue();
      expect((await orders.markOrderDelivered(id)).alreadyDelivered).toBeTrue();
      expect((await read()).delivered_at).toEqual(delivered.delivered_at);
      const request = { order: closed, item: closed.items[0], qty: 1, disposition: "review",
        paymentResolution: "credit", inventoryMode: "hold_unverified", attemptId: crypto.randomUUID() } as const;
      await returns.registerReturn(request);
      await returns.registerReturn(request);
      const final = await read();
      expect(isTrulyClosed(final)).toBeTrue();
      expect(final.closed_at).toEqual(closed.closed_at);
      expect(final.items[0].returned_qty).toBe(1);
      expect((await getDocFromServer(customer)).get("credit_balance")).toBe(300);
    }, 25000);
  }
});
