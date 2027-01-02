import { signal, WritableSignal } from "@angular/core";
import { ComponentFixture, fakeAsync, flushMicrotasks, TestBed, tick } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import PedidoDetallePage from "./pedido-detalle";
import { OrdersService } from "../../core/orders.service";
import { CustomersService } from "../../core/customers.service";
import { CustomerFollowupsService } from "../../core/customer-followups.service";
import { SuppliersService } from "../../core/suppliers.service";
import { RoutesService } from "../../core/routes.service";
import { LocalitiesService } from "../../core/localities.service";
import {
  InventoryItem,
  InventoryService,
  InventoryStockInsufficientError,
} from "../../core/inventory.service";
import { NormalizedListingDoc, NormalizedListingsService } from "../../core/normalized-listings.service";
import { CatalogProductsService } from "../../core/catalog-products.service";
import { CatalogImportJobsService } from "../../core/catalog-import-jobs.service";
import { BarcodeProductLookupService } from "../../core/barcode-product-lookup.service";
import { PhysicalBarcodeScannerService } from "../../core/physical-barcode-scanner.service";
import {
  SupplierOperationRow,
  SupplierOperationsService,
} from "../../core/supplier-operations.service";
import { ManualProductHistoryService } from "../../core/manual-product-history.service";
import { ReturnsService } from "../../core/returns.service";
import { FinanceAccount, FinanceService } from "../../core/finance.service";
import { BusinessScopeService } from "../../core/business-scope.service";
import { AuthzService } from "../../core/authz.service";
import { AuthService } from "../../core/auth.service";
import { SalesNoteRenderService } from "./sales-note-render.service";
import { RouteRunsService } from "../../services/route-runs.service";
import { ShipmentsService } from "../../core/shipments.service";
import { OperationalExpenseReportsService } from "../../core/operational-expense-reports.service";
import { UserAdminApiService } from "../../services/user-admin-api.service";
import type { Order, OrderItem } from "../../core/orders.service";
import type { CatalogProduct, CatalogProductSearchResult } from "../../core/catalog-products.service";
import { calculateOrderFinancials } from "../../core/order-financials";
import { auditOrder } from "../../core/profit-audit";
import { calculateWithdrawalProfit } from "../../core/withdrawal-profit";

/**
 * Estas pruebas cubren la lógica aislada de selección, precios, inventario,
 * opción provisional, badge por producto y tabs.
 * La mayoría comprueba lógica y servicios sin render. Las comprobaciones de
 * disposición responsive renderizan el template e interrumpen ngOnInit(),
 * que dispara llamadas reales a servicios.
 */
describe("PedidoDetallePage - descuento Precio clienta y tabs", () => {
  let component: PedidoDetallePage;
  let fixture: ComponentFixture<PedidoDetallePage>;
  let inventoryRows: WritableSignal<InventoryItem[]>;
  let reserveStock: jasmine.Spy;
  let releaseReservation: jasmine.Spy;
  let loadInventory: jasmine.Spy;
  let addOrderItem: jasmine.Spy;
  let updateOrderItems: jasmine.Spy;
  let logOrderEvent: jasmine.Spy;
  let ordersGetById: jasmine.Spy;
  let syncDerivedStatus: jasmine.Spy;
  let supplierRows: WritableSignal<SupplierOperationRow[]>;
  let upsertSupplierOperations: jasmine.Spy;
  let receiveSupplierLine: jasmine.Spy;
  let loadSupplierOperations: jasmine.Spy;
  let getRawPostImageUrls: jasmine.Spy;
  let searchCatalogProducts: jasmine.Spy;
  let financeAccountRows: WritableSignal<FinanceAccount[]>;

  const routeMock = {
    snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } },
    queryParamMap: { pipe: () => ({ subscribe: () => {} }) },
  };

  beforeEach(async () => {
    inventoryRows = signal<InventoryItem[]>([]);
    reserveStock = jasmine.createSpy("reserveStock").and.resolveTo();
    releaseReservation = jasmine.createSpy("releaseReservation").and.resolveTo();
    loadInventory = jasmine.createSpy("loadFromFirestore").and.resolveTo();
    addOrderItem = jasmine.createSpy("addItem").and.resolveTo();
    updateOrderItems = jasmine.createSpy("updateItems").and.resolveTo();
    logOrderEvent = jasmine.createSpy("logEvent").and.resolveTo();
    ordersGetById = jasmine.createSpy("getById").and.returnValue(null);
    syncDerivedStatus = jasmine.createSpy("syncDerivedStatus").and.resolveTo("recibido_qa");
    supplierRows = signal<SupplierOperationRow[]>([]);
    upsertSupplierOperations = jasmine.createSpy("upsertFromConfirmedOrder").and.resolveTo(0);
    receiveSupplierLine = jasmine.createSpy("receiveLineAndAllocate").and.resolveTo();
    loadSupplierOperations = jasmine.createSpy("loadFromFirestore").and.resolveTo();
    getRawPostImageUrls = jasmine.createSpy("getRawPostImageUrls").and.resolveTo([]);
    searchCatalogProducts = jasmine.createSpy("searchCatalog").and.resolveTo([]);
    financeAccountRows = signal<FinanceAccount[]>([]);

    await TestBed.configureTestingModule({
      imports: [PedidoDetallePage],
      providers: [
        { provide: ActivatedRoute, useValue: routeMock },
        { provide: Router, useValue: { events: { pipe: () => ({ subscribe: () => {} }) } } },
        {
          provide: OrdersService,
          useValue: {
            addItem: addOrderItem,
            updateItems: updateOrderItems,
            logEvent: logOrderEvent,
            getById: ordersGetById,
            syncDerivedStatus,
            list: () => [],
          },
        },
        { provide: CustomersService, useValue: { getById: () => null, customers: () => [] } },
        { provide: CustomerFollowupsService, useValue: {} },
        { provide: SuppliersService, useValue: { getById: () => null, getActive: () => [] } },
        { provide: RoutesService, useValue: { getById: () => null } },
        { provide: LocalitiesService, useValue: {} },
        {
          provide: InventoryService,
          useValue: {
            items: inventoryRows,
            reserveStock,
            releaseReservation,
            loadFromFirestore: loadInventory,
          },
        },
        { provide: NormalizedListingsService, useValue: { getRawPostImageUrls, loadAllValidated: jasmine.createSpy("loadAllValidated").and.resolveTo([]) } },
        { provide: CatalogProductsService, useValue: { searchCatalog: searchCatalogProducts } },
        { provide: CatalogImportJobsService, useValue: { stop: () => {}, completedJobs: () => [] } },
        { provide: BarcodeProductLookupService, useValue: {} },
        { provide: PhysicalBarcodeScannerService, useValue: { activeMode: () => null, lastCode: () => null, stop: () => {} } },
        {
          provide: SupplierOperationsService,
          useValue: {
            rows: supplierRows,
            upsertFromConfirmedOrder: upsertSupplierOperations,
            receiveLineAndAllocate: receiveSupplierLine,
            loadFromFirestore: loadSupplierOperations,
            loadForOrder: loadSupplierOperations,
          },
        },
        { provide: ManualProductHistoryService, useValue: {
          load: jasmine.createSpy("load").and.resolveTo(),
          record: jasmine.createSpy("record").and.resolveTo(), entries: () => [], search: () => [],
        } },
        { provide: ReturnsService, useValue: { returns: () => [] } },
        {
          provide: FinanceService,
          useValue: {
            accounts: financeAccountRows,
            loadAccounts: jasmine.createSpy("loadAccounts").and.resolveTo(),
          },
        },
        { provide: BusinessScopeService, useValue: { unlockScope: () => {} } },
        { provide: AuthzService, useValue: { canCap: () => true, canSection: () => false, currentUserSig: () => ({ uid: "test-user" }) } },
        { provide: AuthService, useValue: {} },
        { provide: SalesNoteRenderService, useValue: {} },
        { provide: RouteRunsService, useValue: {} },
        { provide: ShipmentsService, useValue: { rows: () => [] } },
        { provide: OperationalExpenseReportsService, useValue: { reportsForOrder: () => [] } },
        { provide: UserAdminApiService, useValue: {} },
      ],
    }).compileComponents();

    spyOn(PedidoDetallePage.prototype, "ngOnInit");
    fixture = TestBed.createComponent(PedidoDetallePage);
    component = fixture.componentInstance;
    // Deliberadamente NO se llama a fixture.detectChanges(): eso dispararia
    // ngOnInit() (watch() de servicios reales, resolucion de ruta), que no
    // aplica a pruebas de logica pura de descuento/tabs.
  });

  describe("Búsqueda local en pedidos BM", () => {
    function search(term: string) {
      component.newItemSearch.set(term);
      component["catalogSearchTerm"].set(term);
      return component.catalogMatches();
    }

    beforeEach(() => {
      spyOn(component, "isCatalogoOrder").and.returnValue(false);
      spyOn(component["suppliers"], "getById").and.returnValue({ display_name: "Óxido" } as any);
      component.newItemSource.set("catalogo");
      component["catalogRows"].set([
        { normalized_id: "new", created_at: "2026-09-09", listing: {
          title: "Abrigo", items: [{ variant_name: "CH", sku: "BM-100", colors: ["verde"] }],
        } },
        { normalized_id: "old", supplier_id: "ox", created_at: "2023-06-06", listing: {
          title: "Abrigo con botones", category_hint: "Abrigos", supplierSku: "MK-381",
          items: [
            { variant_name: "CH", sku: "BM-777-CH", color: "rojo", stock_state: "in_stock" },
            { variant_name: "M", sku: "BM-777-M", color_stock: [
              { color_name: "vino", stock_state: "in_stock" },
              { color_name: "negro", stock_state: "out_of_stock" },
            ] },
          ],
        } },
      ] as unknown as NormalizedListingDoc[]);
    });

    it("encuentra el SKU de una variante antigua y el código de proveedor sin guiones", () => {
      expect(search("bm777m").map(c => c.variant.variant_name)).toEqual(["M"]);
      expect(search("MK381").map(c => c.doc.normalized_id)).toEqual(["old"]);
      expect(search("oxido").map(c => c.doc.normalized_id)).toEqual(["old"]);
    });

    it("no sustituye un color agotado por otro al filtrar por disponibilidad", () => {
      const [match] = search("abrigo negro M");
      expect([match.variant.variant_name, match.color, match.stock]).toEqual(["M", "negro", "Agotado"]);
      component.setCatalogFilter("stock", "Disponible");
      expect(search("abrigo negro M")).toEqual([]);
      expect(search("abrigo vino M")[0].color).toBe("vino");
    });

    it("combina filtros, conserva el formato antiguo y limpia al cerrar", () => {
      component.setCatalogFilter("supplier", "ox");
      component.setCatalogFilter("category", "Abrigos");
      component.setCatalogFilter("year", "2023");
      expect(search("abrigo rojo")[0].color).toBe("rojo");
      expect(component.catalogFilterCount()).toBe(3);
      component.closeAddItemModal();
      expect(component.catalogFilterCount()).toBe(0);
      expect(search("abrigo")[0].stock).toBe("Sin confirmar");
    });
  });

  describe("Inventario al cambiar de pestaña", () => {
    beforeEach(() => {
      spyOn(component, "orderBusinessId").and.returnValue("bm");
      spyOnProperty(document, "visibilityState", "get").and.returnValue("visible");
    });

    it("solo pide el catálogo BM tras escribir una búsqueda local válida", fakeAsync(() => {
      const load = TestBed.inject(NormalizedListingsService).loadAllValidated;
      component.openAddItemModal();
      tick(200);
      expect(load).not.toHaveBeenCalled();
      component.onNewItemSearchChange("a");
      tick(200);
      expect(load).not.toHaveBeenCalled();
      component.onNewItemSearchChange("ab");
      component.onNewItemSearchChange("abrigo");
      tick(200);
      expect(load).toHaveBeenCalledOnceWith("bm");
    }));

    it("no inicia una búsqueda pendiente al cerrar o pasar a inventario", fakeAsync(() => {
      component.openAddItemModal();
      component.onNewItemSearchChange("abrigo");
      component.closeAddItemModal();
      tick(200);
      component.openAddItemModal();
      component.onNewItemSearchChange("vestido");
      component.onNewItemSourceChange("inventario");
      component.onNewItemSearchChange("sandalia");
      tick(200);
      expect(TestBed.inject(NormalizedListingsService).loadAllValidated).not.toHaveBeenCalled();
    }));

    it("conserva la carga de variantes durante la edición de una ficha BM", async () => {
      const item = { item_id: "1", source: "catalogo", product_id: "ref" } as OrderItem;
      ordersGetById.and.returnValue({ items: [item] } as Order);
      component.orderId.set("p1");
      component.addItemMode.set("edit");
      component.editTargetItemId.set("1");
      await component["refreshAddItemSources"]({ force: true });
      expect(TestBed.inject(NormalizedListingsService).loadAllValidated).toHaveBeenCalledOnceWith("bm");
    });

    it("reutiliza una consulta reciente y vuelve a pedir existencias sin movimientos tras seis segundos", fakeAsync(() => {
      component["onVisibilityChange"]();
      expect(loadInventory).not.toHaveBeenCalled();
      component.addItemModalOpen.set(true);
      component["onVisibilityChange"]();
      component["onWindowFocus"]();
      flushMicrotasks();
      tick(5999);
      component["onVisibilityChange"]();
      flushMicrotasks();
      expect(loadInventory).toHaveBeenCalledOnceWith({ includeMovements: false });
      tick(1);
      component["onWindowFocus"]();
      flushMicrotasks();
      expect(loadInventory).toHaveBeenCalledTimes(2);
      expect(component.inventoryLoaded()).toBeTrue();
    }));

    it("permite reintento manual y descarta la carga reciente si falla el inventario", fakeAsync(() => {
      component.addItemModalOpen.set(true);
      component.retryAddItemInventory();
      flushMicrotasks();
      loadInventory.and.rejectWith(new Error("sin conexión"));
      component.retryAddItemInventory();
      flushMicrotasks();
      expect(component.inventorySourceError()).toBeTruthy();
      loadInventory.and.resolveTo();
      component["onVisibilityChange"]();
      flushMicrotasks();
      expect(loadInventory).toHaveBeenCalledTimes(3);
      expect(component.inventorySourceError()).toBeNull();
    }));

    it("recupera resultados al escribir aunque el campo conserve el foco", fakeAsync(() => {
      component.newItemSource.set("inventario");
      component.showProductList.set(false);
      component.onNewItemSearchChange("Prenda 199");
      expect(component.showProductList()).toBeTrue();
      tick(1000);
    }));

    it("prepara la imagen de la nota sin cargar el historial de movimientos", async () => {
      await component["ensureSalesNoteImageSourcesReady"]();
      expect(loadInventory).toHaveBeenCalledOnceWith({ includeMovements: false });
    });
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("sugiere responsables sin consultar Firestore: los de las incidencias y la persona en sesión", () => {
    TestBed.inject(AuthzService).currentUserSig = (() => ({ uid: "u1", displayName: "Alfonso Corona" })) as AuthzService["currentUserSig"];
    component.incidents.set([
      { assigneeId: " Jazmin " },
      { assigneeId: null },
      { assigneeId: "Blanca Trejo" },
      { assigneeId: "Jazmin" },
    ] as unknown as ReturnType<typeof component.incidents>);

    expect(component.assigneeOptions()).toEqual(["Alfonso Corona", "Blanca Trejo", "Jazmin"]);
  });

  describe("costo editable por pedido", () => {
    function costOrder(items: OrderItem[] = []): Order {
      return {
        order_id: "PED-COSTO", business_id: "bm", customer_id: "customer", route_id: null,
        status: "borrador", created_at: "2026-10-28", updated_at: "2026-10-28", items,
        packages: [], timeline: [], totals: { total_amount: 0, paid_amount: 0, balance_due: 0 },
        packing: { status: "in_progress", packages_count: 0, completed_at: null },
        dispatch_request: { status: "none", requested_at: null, requested_by: null, note: null },
      };
    }

    beforeEach(() => {
      spyOn(component, "refreshEvents").and.resolveTo();
      component.newItemTitle.set("Pantalonera Tela Tipo Pana para Dama");
      component.newItemPricePublic.set(199);
      component.newItemPriceClienta.set(149.25);
      component.newItemPriceCost.set(99.5);
    });

    it("habilita el costo en catálogo e inventario y envía la edición explícita", () => {
      const order = costOrder();
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      component.initialHydration.set(false);
      component.addItemModalOpen.set(true);
      component.selectedPreview.set({ title: "Pantalonera Tela Tipo Pana para Dama", variant: "UNITALLA", color: "Negro", image: null, source: "catalogo" });
      for (const source of ["catalogo", "inventario"] as const) {
        component.newItemSource.set(source);
        fixture.detectChanges();
        const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>("#add-item-price-cost");
        expect(input).not.toBeNull();
        expect(input!.disabled).toBeFalse();
        expect(input!.readOnly).toBeFalse();
        input!.value = "120.50";
        input!.dispatchEvent(new Event("input"));
        expect(component.newItemPriceCost()).toBe(120.5);
        const item = (component as unknown as {
          buildOrderItemFromForm: (id: string, source: "catalogo" | "inventario", state: "borrador") => OrderItem;
        }).buildOrderItemFromForm("new-item", source, "borrador");
        expect(item.price_cost).toBe(120.5);
        expect(item.price_cost_override).toBeTrue();
      }
    });

    it("guarda un costo mayor al editar sin cambiar el precio a la clienta", async () => {
      const item: OrderItem = { item_id: "pantalon", source: "catalogo", product_ref_type: "normalized_listing", product_id: "prod-1", title: "Pantalonera", quantity: 1, state: "borrador", price_cost: 99.5, price_clienta: 149.25, price_public: 199 };
      const order = costOrder([item]);
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      component.newItemSource.set("catalogo");
      component.editTargetItemId.set(item.item_id);
      component.onPriceInputChange("costo", "120.50");
      await component.updateExistingItem(order);
      expect(updateOrderItems).toHaveBeenCalledWith(order.order_id, [jasmine.objectContaining({ price_cost: 120.5, price_cost_override: true, price_clienta: 149.25, price_public: 199 })], jasmine.any(Array));
      expect(component.newItemCostError()).toBeNull();
    });

    it("impide guardar costos inválidos y conserva el dato para corregirlo", async () => {
      const order = costOrder();
      component.newItemSource.set("manual");
      for (const value of ["", "0", "-20", "abc"]) {
        component.onPriceInputChange("costo", value);
        expect(component.newItemCostError()).toBe("Ingresa un costo mayor a cero.");
        expect(component.addItemSubmitDisabled(order)).toBeTrue();
        await component.addItem(order);
        expect(addOrderItem).not.toHaveBeenCalled();
      }
      component.onPriceInputChange("costo", "120");
      expect(component.newItemCostError()).toBeNull();
    });

    it("espera el alta una sola vez y libera el formulario aunque la bitácora siga pendiente", async () => {
      const order = costOrder();
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      component.newItemSource.set("manual");
      let confirm!: () => void;
      let logged!: () => void;
      const pending = new Promise<void>(resolve => { confirm = resolve; });
      addOrderItem.and.returnValue(pending);
      logOrderEvent.and.returnValue(new Promise<void>(resolve => { logged = resolve; }));
      const saving = component.submitItemForm(order);
      expect(component.addItemSaving()).toBeTrue();
      await component.submitItemForm(order);
      confirm();
      await saving;
      expect(addOrderItem).toHaveBeenCalledTimes(1);
      expect(logOrderEvent).toHaveBeenCalledTimes(1);
      expect(component.addItemSaving()).toBeFalse();
      expect(component.refreshEvents).not.toHaveBeenCalled();
      logged();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(component.refreshEvents).toHaveBeenCalledTimes(1);
    });

    it("no combina el mismo producto si el nuevo costo es diferente", async () => {
      const order = costOrder([{ item_id: "original", title: "Pantalonera Tela Tipo Pana para Dama", source: "manual", quantity: 1, confirmation_state: "pending", state: "borrador", price_cost: 99.5, price_clienta: 149.25, price_public: 199 }]);
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      component.newItemSource.set("manual");
      component.onPriceInputChange("costo", "120");
      await component.addItem(order);
      expect(addOrderItem).toHaveBeenCalled();
      expect(updateOrderItems).not.toHaveBeenCalled();
      expect(order.items[0].price_cost).toBe(99.5);
    });
  });

  describe("regalos manuales sin cargo", () => {
    let order: Order;

    beforeEach(() => {
      order = {
        order_id: "PED-REGALO", business_id: "bm", customer_id: "customer", route_id: null,
        status: "borrador", created_at: "2026-10-13", updated_at: "2026-10-13", items: [],
        packages: [], timeline: [], totals: { total_amount: 0, paid_amount: 0, balance_due: 0 },
        packing: { status: "in_progress", packages_count: 0, completed_at: null },
        dispatch_request: { status: "none", requested_at: null, requested_by: null },
      };
      ordersGetById.and.returnValue(order);
      spyOn(component, "refreshEvents").and.resolveTo();
      spyOn(TestBed.inject(AuthzService), "canCap").and.returnValue(false);
      component.newItemSource.set("manual");
      component.newItemTitle.set("Espejo y Bolsa de regalo");
      component.newItemVariant.set("NA");
      component.newItemColor.set("NA");
      component.newItemPricePublic.set(0);
      component.newItemPriceClienta.set(0);
      component.newItemPriceCost.set(109);
    });

    it("pide confirmación y conserva el costo y la auditoría sin permiso de venta bajo costo", async () => {
      const saving = component.addItem(order);
      expect(component.popupConfirmOpen()).toBeTrue();
      expect(component.popupConfirmTitle()).toBe("Confirmar regalo sin cargo");
      expect(component.popupConfirmMessage()).toContain("$109.00");
      expect(addOrderItem).not.toHaveBeenCalled();
      expect(component.priceRuleInvalid()).toBeFalse();

      component.closeConfirmPopup(true);
      await saving;

      const item = addOrderItem.calls.mostRecent().args[1] as OrderItem;
      expect(item).toEqual(jasmine.objectContaining({
        source: "manual", price_clienta: 0, price_public: 0, price_cost: 109,
        price_selected_tier: "manual", price_override_reason: "Regalo sin cargo",
        price_override_by: "test-user", price_override_to: 0, price_override_below_cost: true,
      }));
      expect(item.price_override_at).toBeTruthy();
      expect(logOrderEvent).toHaveBeenCalledWith("PED-REGALO", "ITEM_ADDED", jasmine.any(String),
        jasmine.objectContaining({ priceOverrideReason: "Regalo sin cargo", priceOverrideTo: 0 }));
      // La auditoría incluye piezas pendientes; los totales reconocen las confirmadas.
      expect(auditOrder({ ...order, items: [item] }).profit).toBe(-109);
      const totals = calculateOrderFinancials({ ...order, items: [{ ...item, confirmation_state: "confirmed", confirmed_qty: 1 }] });
      expect(totals.netAmount).toBe(0);
      expect(totals.netCost).toBe(109);
      expect(totals.grossProfit).toBe(-109);
    });

    it("cancelar conserva el formulario sin guardar ni registrar movimientos", async () => {
      const saving = component.addItem(order);
      component.closeConfirmPopup(false);
      await saving;
      expect(addOrderItem).not.toHaveBeenCalled();
      expect(updateOrderItems).not.toHaveBeenCalled();
      expect(logOrderEvent).not.toHaveBeenCalled();
      expect(component.newItemPriceCost()).toBe(109);
      expect(component.newItemPriceClienta()).toBe(0);
    });

    it("muestra el costo por cantidad y resta el regalo a la utilidad de los productos vendidos", async () => {
      order.items = [{ item_id: "venta", source: "manual", title: "Venta", quantity: 1,
        state: "borrador", confirmation_state: "confirmed", confirmed_qty: 1,
        price_clienta: 500, price_cost: 200 }];
      component.newItemQty.set(2);
      const saving = component.addItem(order);
      expect(component.popupConfirmMessage()).toContain("$218.00");
      component.closeConfirmPopup(true);
      await saving;
      const item = addOrderItem.calls.mostRecent().args[1] as OrderItem;
      const report = auditOrder({ ...order, items: [...order.items, item] });
      expect(report.sale).toBe(500);
      expect(report.cost).toBe(418);
      expect(report.profit).toBe(82);
      const withdrawal = calculateWithdrawalProfit([{
        ...order, status: "entregado", totals: { ...order.totals, paid_amount: 500 },
        items: [...order.items, { ...item, confirmation_state: "confirmed", confirmed_qty: 2 }],
      }], 0);
      expect(withdrawal.collectedNetProfit).toBe(82);
    });

    it("mantiene la protección para una venta manual con precio positivo inferior al costo", async () => {
      component.newItemPriceClienta.set(1);
      const saving = component.addItem(order);
      expect(component.priceRuleInvalid()).toBeTrue();
      expect(component.popupConfirmOpen()).toBeFalse();
      expect(component.addItemSubmitDisabled(order)).toBeTrue();
      expect(component.popupAlertOpen()).toBeFalse();
      await saving;
      expect(addOrderItem).not.toHaveBeenCalled();
    });

    it("no aplica la excepción a inventario, catálogo, un precio vacío o un costo inválido", () => {
      for (const source of ["inventario", "catalogo"] as const) {
        component.newItemSource.set(source);
        expect(component.isManualGift()).toBeFalse();
        expect(component.priceRuleInvalid()).toBeTrue();
      }
      component.newItemSource.set("manual");
      component.newItemPriceClienta.set(null);
      expect(component.isManualGift()).toBeFalse();
      component.newItemPriceClienta.set(0);
      for (const cost of [null, 0, -1, NaN, Infinity]) {
        component.newItemPriceCost.set(cost);
        expect(component.isManualGift()).toBeFalse();
      }
    });

    it("permite editar un regalo conservando su costo y registro", async () => {
      order.items = [{ item_id: "regalo", source: "manual", title: "Regalo", quantity: 1,
        state: "borrador", price_clienta: 0, price_public: 0, price_cost: 109 }];
      component.editTargetItemId.set("regalo");
      component.newItemQty.set(2);
      const saving = component.updateExistingItem(order);
      expect(component.popupConfirmMessage()).toContain("$218.00");
      component.closeConfirmPopup(true);
      await saving;
      expect(updateOrderItems).toHaveBeenCalledWith("PED-REGALO", [jasmine.objectContaining({
        item_id: "regalo", quantity: 2, price_clienta: 0, price_cost: 109,
        price_override_reason: "Regalo sin cargo",
      })], jasmine.any(Array));
    });

    it("limpia la marca de regalo al cambiarlo a una venta normal", async () => {
      order.items = [{ item_id: "regalo", source: "manual", title: "Regalo", quantity: 1,
        state: "borrador", price_clienta: 0, price_public: 0, price_cost: 109,
        price_selected_tier: "manual", price_override_reason: "Regalo sin cargo", price_override_below_cost: true }];
      component.editTargetItemId.set("regalo");
      component.newItemPriceClienta.set(150);
      await component.updateExistingItem(order);
      expect(component.popupConfirmOpen()).toBeFalse();
      expect(updateOrderItems).toHaveBeenCalledWith("PED-REGALO", [jasmine.objectContaining({
        price_clienta: 150, price_cost: 109, price_override_reason: null, price_override_below_cost: null,
      })], jasmine.any(Array));
    });

    it("muestra el aviso completo sin desbordar el modal en los tamaños requeridos", async () => {
      TestBed.inject(AuthzService).canCap = () => true;
      component.initialHydration.set(false);
      component.addItemModalOpen.set(true);
      component.newItemTitle.set("Espejo y bolsa de regalo con un nombre largo para comprobar la lectura del producto");
      component.newItemPricePublic.set(109);
      component.newItemPriceClienta.set(105);
      component.newItemPriceCost.set(109);
      component.priceOverrideReason.set("Liquidación de mercancía rezagada");
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const notice = root.querySelector<HTMLElement>(".manual-below-cost-reason");
      const lossSummary = root.querySelector<HTMLElement>(".catalog-price-summary--negative");
      expect(notice?.textContent).toContain("Autorizar venta con pérdida");
      expect(lossSummary?.textContent).toContain("$105.00");
      expect(lossSummary?.textContent).toContain("$4.00");
      expect(lossSummary?.getAttribute("role")).toBe("status");
      expect(root.querySelector(".manual-below-cost-authorize")).toBeTruthy();

      const css = Array.from(document.styleSheets).flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText)).join("\n");
      for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [440, 956], [390, 844], [360, 800], [320, 568], [844, 390]]) {
        const frame = document.createElement("iframe");
        frame.style.width = `${width}px`;
        frame.style.height = `${height}px`;
        frame.style.position = "fixed";
        frame.style.border = "0";
        document.body.appendChild(frame);
        try {
          const doc = frame.contentDocument!;
          doc.open();
          doc.write("<!doctype html><html><head></head><body></body></html>");
          doc.close();
          const style = doc.createElement("style");
          style.textContent = css;
          doc.head.appendChild(style);
          doc.body.appendChild(root.cloneNode(true));
          // Comprueba la disposición final, después de la animación de apertura.
          await new Promise<void>(resolve => frame.contentWindow!.setTimeout(resolve, 200));
          const dialog = doc.querySelector<HTMLElement>(".sheet-add-item-ios")!;
          const message = doc.querySelector<HTMLElement>(".catalog-price-summary--negative")!;
          const body = doc.querySelector<HTMLElement>(".sheet-add-item-ios .sheet-body")!;
          body.scrollTop = body.scrollHeight;
          const label = `${width} × ${height}`;
          expect(doc.documentElement.scrollWidth).withContext(label).toBeLessThanOrEqual(width);
          expect(dialog.scrollWidth).withContext(label).toBeLessThanOrEqual(dialog.clientWidth);
          expect(message.scrollWidth).withContext(label).toBeLessThanOrEqual(message.clientWidth);
          expect(message.clientHeight).withContext(label).toBeGreaterThan(0);
          const actions = doc.querySelector<HTMLElement>(".sheet-add-item-ios .sheet-footer")!;
          expect(message.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(actions.getBoundingClientRect().top);
          if (width <= 1024) {
            const backdrop = doc.querySelector<HTMLElement>(".product-editor-backdrop")!;
            const visible = height < 450 ? 190 : 420;
            doc.documentElement.style.setProperty("--add-item-vv-height", visible + "px");
            doc.documentElement.style.setProperty("--add-item-vv-top", "30px");
            const field = dialog.querySelector<HTMLInputElement>("input:not([disabled]):not([type=hidden]):not([type=radio])")!;
            field.focus();
            expect(dialog.getBoundingClientRect().top).withContext(label).toBeGreaterThanOrEqual(29);
            expect(dialog.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(visible + 31);
            if (visible === 190) {
              // La primera vista sobre el teclado debe incluir las dos acciones.
              expect(actions.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(visible + 31);
              expect(body.clientHeight).withContext(label).toBeGreaterThanOrEqual(44);
              dialog.scrollTop = dialog.scrollHeight;
            }
            expect(actions.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(visible + 31);
            expect(backdrop.getBoundingClientRect().height).withContext(label).toBeCloseTo(height, 0);
            field.blur();
            dialog.scrollTop = 0;
            body.scrollTop = body.scrollHeight;
            if (width <= 640 || height < 450) {
              expect(dialog.getBoundingClientRect().height).withContext(label).toBeCloseTo(height, 0);
            }
            expect(dialog.scrollWidth).withContext(label).toBeLessThanOrEqual(dialog.clientWidth);
          }
          const save = actions.querySelector<HTMLButtonElement>(".primary")!;
          const authorize = doc.querySelector<HTMLButtonElement>(".manual-below-cost-authorize");
          expect(save.getBoundingClientRect().height).withContext(label).toBeGreaterThanOrEqual(44);
          expect(actions.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(height);
          if (authorize) {
            expect(authorize.scrollWidth).withContext(label).toBeLessThanOrEqual(authorize.clientWidth);
            expect(authorize.getBoundingClientRect().height).withContext(label).toBeGreaterThanOrEqual(44);
            expect(authorize.getBoundingClientRect().bottom).withContext(label).toBeLessThanOrEqual(actions.getBoundingClientRect().top);
          }
        } finally {
          frame.remove();
        }
      }
    });
  });

  describe("autorización de liquidaciones manuales debajo del costo", () => {
    let order: Order;

    beforeEach(() => {
      order = {
        order_id: "PED-LIQUIDACION", business_id: "bm", customer_id: "customer", route_id: null,
        status: "borrador", created_at: "2026-10-14", updated_at: "2026-10-14", items: [],
        packages: [], timeline: [], totals: { total_amount: 0, paid_amount: 0, balance_due: 0 },
        packing: { status: "in_progress", packages_count: 0, completed_at: null },
        dispatch_request: { status: "none", requested_at: null, requested_by: null },
      };
      ordersGetById.and.returnValue(order);
      spyOn(component, "refreshEvents").and.resolveTo();
      component.newItemSource.set("manual");
      component.newItemTitle.set("Bolsa rezagada");
      component.newItemQty.set(2);
      component.newItemPricePublic.set(109);
      component.newItemPriceClienta.set(105);
      component.newItemPriceCost.set(109);
      component.priceOverrideReason.set("Liquidación de mercancía rezagada");
    });

    it("muestra la pérdida total, solicita autorización explícita y registra motivo y usuario", async () => {
      expect(component.isManualBelowCost()).toBeTrue();
      expect(component.priceRuleInvalid()).toBeTrue();
      expect(component.manualBelowCostRecoveryLabel()).toBe("$210.00");
      expect(component.manualBelowCostLossLabel()).toBe("$8.00");
      expect(component.manualBelowCostApprovalDisabled()).toBeFalse();
      expect(component.addItemSubmitDisabled(order)).toBeTrue();

      const authorization = component.authorizeManualBelowCost();
      expect(component.popupConfirmTitle()).toBe("Autorizar venta por debajo del costo");
      expect(component.popupConfirmMessage()).toContain("$210.00");
      expect(component.popupConfirmMessage()).toContain("$8.00");
      component.closeConfirmPopup(true);
      await authorization;

      expect(component.manualBelowCostAuthorized()).toBeTrue();
      expect(component.addItemSubmitDisabled(order)).toBeFalse();
      await component.addItem(order);

      const item = addOrderItem.calls.mostRecent().args[1] as OrderItem;
      expect(item).toEqual(jasmine.objectContaining({
        source: "manual", price_clienta: 105, price_cost: 109,
        price_selected_tier: "manual", price_override_reason: "Liquidación de mercancía rezagada",
        price_override_by: "test-user", price_override_from: 109, price_override_to: 105,
        price_override_below_cost: true,
      }));
      expect(item.price_override_at).toBeTruthy();
      expect(logOrderEvent).toHaveBeenCalledWith("PED-LIQUIDACION", "ITEM_ADDED", jasmine.any(String),
        jasmine.objectContaining({
          priceOverrideReason: "Liquidación de mercancía rezagada",
          priceOverrideBelowCost: true,
        }));
      expect(auditOrder({ ...order, items: [item] }).profit).toBe(-8);
    });

    it("requiere confirmar otra vez si se modifica el precio, el costo, la cantidad o el motivo", async () => {
      const authorization = component.authorizeManualBelowCost();
      component.closeConfirmPopup(true);
      await authorization;
      expect(component.manualBelowCostAuthorized()).toBeTrue();

      component.newItemPriceCost.set(110);
      expect(component.manualBelowCostAuthorized()).toBeFalse();
      expect(component.addItemSubmitDisabled(order)).toBeTrue();

      component.newItemPriceClienta.set(104);
      expect(component.manualBelowCostAuthorized()).toBeFalse();
      component.priceOverrideReason.set("Liquidación por rezago");
      expect(component.manualBelowCostAuthorized()).toBeFalse();
    });

    it("bloquea la autorización si falta permiso o el motivo tiene menos de ocho caracteres", async () => {
      component.priceOverrideReason.set("rezago");
      expect(component.manualBelowCostApprovalDisabled()).toBeTrue();

      component.priceOverrideReason.set("Liquidación rezagada");
      spyOn(TestBed.inject(AuthzService), "canCap").and.returnValue(false);
      expect(component.manualBelowCostApprovalDisabled()).toBeTrue();
      await component.authorizeManualBelowCost();
      expect(component.priceOverrideError()).toContain("no puede autorizar");
      expect(component.manualBelowCostAuthorized()).toBeFalse();
      expect(component.popupConfirmOpen()).toBeFalse();
      expect(component.addItemSubmitDisabled(order)).toBeTrue();
    });

    it("no confunde una liquidación debajo del costo con un regalo", () => {
      expect(component.isManualBelowCost()).toBeTrue();
      expect(component.isManualGift()).toBeFalse();
      expect(component.manualBelowCostLossLabel()).toBe("$8.00");
    });
  });

  describe("agrupar productos repetidos al cambiar color", () => {
    const makeOrder = (items: OrderItem[]): Order => ({
      order_id: 'PED-MK', business_id: 'bm', customer_id: 'customer', route_id: null,
      status: 'borrador', created_at: '2026-10-07', updated_at: '2026-10-07', items,
      packages: [], timeline: [], totals: { total_amount: 0, paid_amount: 0, balance_due: 0 },
      packing: { status: 'in_progress', packages_count: 0, completed_at: null },
      dispatch_request: { status: 'none', requested_at: null, requested_by: null },
    });
    const makeItem = (id: string, color = 'gris'): OrderItem => ({
      item_id: id, business_id: 'bm', title: 'Pantalón MK5224', source: 'catalogo',
      supplier_id: 'bommy', product_id: 'mk', product_ref_type: 'normalized_listing',
      variant: 'M', color, quantity: 1, confirmation_state: 'pending', confirmed_qty: null,
      state: 'confirmando_proveedor', price_public: 250, price_clienta: 187.5,
      price_cost: 125, discount_pct: 25, catalog_option_status: 'pending_review',
      catalog_option_base_product_id: 'mk', catalog_option_image_source: 'catalog',
      image_url: 'https://example.test/mk.jpg',
    });

    // Las líneas de proveedor del pedido ya se cargaron: sin ellas no se fusionan renglones.
    beforeEach(() => component.dependencyState.set({ supplier_operations: "ready" }));

    it("guarda una sola línea después de editar y deja constancia de los IDs agrupados", async () => {
      const items = [makeItem('gris-1'), makeItem('edit', 'tinto'), makeItem('gris-2')];
      const order = makeOrder(items);
      ordersGetById.and.returnValue(order);
      spyOn(component, 'refreshEvents').and.resolveTo();
      component.editTargetItemId.set('edit');
      component.newItemSource.set('catalogo');
      component.newItemTitle.set('Pantalón MK5224');
      component.newItemVariant.set('M');
      component.newItemColor.set('gris');
      component.newItemQty.set(1);
      component.newItemPricePublic.set(250);
      component.newItemPriceClienta.set(187.5);
      component.newItemPriceCost.set(125);
      component.selectedPreview.set({ title: 'Pantalón MK5224', variant: 'M', color: 'gris', image: 'https://example.test/mk.jpg', source: 'Catálogo' });

      await component.updateExistingItem(order);

      expect(updateOrderItems).toHaveBeenCalledWith('PED-MK', [jasmine.objectContaining({ item_id: 'edit', quantity: 3, color: 'gris', catalog_option_status: 'pending_review' })], jasmine.any(Array));
      // FIX 03A-2: la base incluye los renglones fusionados; así el backend sabe que se quitaron a propósito.
      const baseIds = (updateOrderItems.calls.mostRecent().args[2] as { item_id: string }[]).map((item) => item.item_id);
      expect(baseIds).toEqual(jasmine.arrayContaining(['edit', 'gris-1', 'gris-2']));
      expect(logOrderEvent).toHaveBeenCalledWith('PED-MK', 'ITEM_UPDATED', jasmine.any(String), jasmine.objectContaining({ mergedItemIds: ['gris-1', 'gris-2'], savedQty: 3 }));
      expect(reserveStock).not.toHaveBeenCalled();
      expect(releaseReservation).not.toHaveBeenCalled();
    });

    it("al agregar suma una opción provisional repetida sin convertirla en oficial", async () => {
      const existing = makeItem('gris');
      const order = makeOrder([existing]);
      spyOn(component, 'refreshEvents').and.resolveTo();
      component.newItemSource.set('catalogo');
      component.newItemTitle.set(existing.title);
      component.newItemProductId.set('mk');
      component.newItemSupplierId.set('bommy');
      component.newItemVariant.set('M');
      component.newItemColor.set('gris');
      component.newItemQty.set(2);
      component.newItemPricePublic.set(250);
      component.newItemPriceClienta.set(187.5);
      component.newItemPriceCost.set(125);
      component.selectedPreview.set({ title: existing.title, variant: 'M', color: 'gris', image: existing.image_url || null, source: 'Catálogo' });
      component.addItemProvisionalOption.set({ variant: 'M', color: 'gris', imageId: 'mk', imageUrl: existing.image_url || '', uploadedFileName: null });

      await component.addItem(order);

      expect(addOrderItem).not.toHaveBeenCalled();
      expect(updateOrderItems).toHaveBeenCalledWith('PED-MK', [jasmine.objectContaining({ item_id: 'gris', quantity: 3, catalog_option_status: 'pending_review' })], jasmine.any(Array));
    });
  });

  describe("cuenta General para devolver dinero", () => {
    function makeFinanceAccount(
      accountId: string,
      businessId: "bm" | "catalogo",
      name: string,
      balance: number,
    ): FinanceAccount {
      return {
        account_id: accountId,
        business_id: businessId,
        name,
        balance,
        notes: null,
      };
    }

    function makeReturnOrder(orderId: string, businessId: "bm" | "catalogo"): Order {
      return {
        order_id: orderId,
        business_id: businessId,
        customer_id: "customer-return",
        route_id: null,
        status: "pagado",
        created_at: "2026-08-18T00:00:00.000Z",
        updated_at: "2026-08-18T00:00:00.000Z",
        items: [],
        packages: [],
        timeline: [],
        packing: { status: "done", packages_count: 0 },
        dispatch_request: { status: "none" },
        totals: {
          total_amount: 0,
          paid_amount: 0,
          balance_due: 0,
        },
      };
    }

    it("muestra sólo las cuentas del negocio del pedido y preselecciona General", () => {
      const order = makeReturnOrder("PED-RETURN-BM", "bm");
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      financeAccountRows.set([
        makeFinanceAccount("acc_catalogo_general", "catalogo", "General", 800),
        makeFinanceAccount("acc_banco_principal", "bm", "Banco principal", 1200),
        makeFinanceAccount("acc_caja_general", "bm", "General", 5000),
      ]);

      expect(component.financeAccounts().map((account) => account.account_id)).toEqual([
        "acc_banco_principal",
        "acc_caja_general",
      ]);

      component.setReturnPaymentResolution("refund");

      expect(component.returnRefundAccountId()).toBe("acc_caja_general");
      expect(component.selectedReturnRefundAccount()?.balance).toBe(5000);
    });

    it("usa la única cuenta disponible aunque tenga otro nombre", () => {
      const order = makeReturnOrder("PED-RETURN-CATALOGO", "catalogo");
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      financeAccountRows.set([
        makeFinanceAccount("acc_catalogo_operativa", "catalogo", "Operativa", 900),
      ]);

      component.setReturnPaymentResolution("refund");

      expect(component.returnRefundAccountId()).toBe("acc_catalogo_operativa");
    });
  });

  describe("inventario disponible al agregar productos", () => {
    function makeInventoryItem(
      inventoryId: string,
      available: number,
      overrides: Partial<InventoryItem> = {},
    ): InventoryItem {
      const reserved = Math.max(0, Math.trunc(Number(overrides.reserved_qty || 0)));
      return {
        inventory_id: inventoryId,
        business_id: "bm",
        title: "Sandalia de inventario",
        sku: inventoryId,
        product_id: inventoryId,
        variant_id: null,
        category_hint: null,
        supplier_id: null,
        variant_name: "24",
        color_name: "Rosa",
        size_label: "24",
        on_hand_qty: available + reserved,
        reserved_qty: reserved,
        available_qty: available,
        in_review_qty: 0,
        damaged_qty: 0,
        unit_price: 50,
        notes: null,
        image_urls: [],
        source_reason: "ajuste_manual",
        ...overrides,
      };
    }

    function makeOrder(items: OrderItem[] = []): Order {
      return {
        order_id: "PED-001",
        business_id: "bm",
        status: "borrador",
        items,
        totals: {},
      } as Order;
    }

    async function selectInventory(item: InventoryItem): Promise<void> {
      inventoryRows.set([item]);
      await component.pickInventory(item);
    }

    it("difiere las fotos del pedido y de las sugerencias sin perder su descripción", () => {
      const image = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
      const order = makeOrder([{
        item_id: "sandalia", title: "Sandalia rosa", source: "catalogo", state: "borrador",
        image_url: image, quantity: 1, price_cost: 50, price_clienta: 80, price_public: 100,
      }]);
      order.packages = [];
      order.timeline = [];
      ordersGetById.and.returnValue(order);
      component.orderId.set(order.order_id);
      component.initialHydration.set(false);
      inventoryRows.set([makeInventoryItem("INV-1", 2, { image_urls: [image] })]);
      component.addItemModalOpen.set(true);
      component.newItemSource.set("inventario");
      component.newItemSearch.set("sandalia");
      component.showProductList.set(true);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const photo = root.querySelector<HTMLImageElement>(".image-container img");
      const thumb = root.querySelector<HTMLImageElement>(".listbox-thumb");
      expect(photo?.alt).toBe("Sandalia rosa");
      expect(thumb?.closest("button")?.getAttribute("aria-label")).toContain("Sandalia de inventario");
      for (const img of [photo, thumb]) {
        expect(img?.loading).toBe("lazy");
        expect(img?.decoding).toBe("async");
        expect(img?.getAttribute("src")).toBe(image);
      }
    });

    it("excluye de las sugerencias los artículos sin piezas disponibles", () => {
      inventoryRows.set([
        makeInventoryItem("INV-AGOTADO", 0, { reserved_qty: 1, on_hand_qty: 1 }),
        makeInventoryItem("INV-DISPONIBLE", 2),
      ]);
      component.newItemSource.set("inventario");
      component.newItemSearch.set("sandalia");

      expect(component.inventorySuggestions().map((item) => item.inventory_id)).toEqual(["INV-DISPONIBLE"]);
      expect(component.unavailableInventoryMatchesCount()).toBe(1);
    });

    it("limita la cantidad a las piezas realmente disponibles", async () => {
      await selectInventory(makeInventoryItem("INV-2", 2));

      component.newItemQty.set(2);
      expect(component.newItemQuantityMax()).toBe(2);
      expect(component.canIncreaseNewItemQty()).toBeFalse();
      expect(component.newItemInventoryQuantityError()).toBeNull();

      component.newItemQty.set(3);
      expect(component.newItemInventoryQuantityError()).toContain("Solo hay 2");
      expect(component.addItemSubmitDisabled(makeOrder())).toBeTrue();
    });

    it("reserva inventario antes de agregar el renglón al pedido", async () => {
      const sequence: string[] = [];
      reserveStock.and.callFake(async () => {
        sequence.push("reserve");
      });
      addOrderItem.and.callFake(async () => {
        sequence.push("order");
      });
      await selectInventory(makeInventoryItem("INV-3", 3));
      spyOn(component, "refreshEvents").and.resolveTo();

      await component.addItem(makeOrder());

      expect(sequence).toEqual(["reserve", "order"]);
      expect(releaseReservation).not.toHaveBeenCalled();
    });

    it("libera la reserva si falla la actualización del pedido", async () => {
      const sequence: string[] = [];
      reserveStock.and.callFake(async () => {
        sequence.push("reserve");
      });
      addOrderItem.and.callFake(async () => {
        sequence.push("order");
        throw new Error("Pedido no disponible");
      });
      releaseReservation.and.callFake(async () => {
        sequence.push("release");
      });
      await selectInventory(makeInventoryItem("INV-4", 1));

      await expectAsync(component.addItem(makeOrder())).toBeRejectedWithError("Pedido no disponible");

      expect(sequence).toEqual(["reserve", "order", "release"]);
      expect(releaseReservation).toHaveBeenCalledTimes(1);
    });

    it("no modifica el pedido cuando otra operación tomó las piezas disponibles", async () => {
      reserveStock.and.rejectWith(new InventoryStockInsufficientError("INV-5", 0, 1));
      await selectInventory(makeInventoryItem("INV-5", 1));

      await expectAsync(component.addItem(makeOrder())).toBeRejectedWithError(/Ya no quedan piezas disponibles/);

      expect(addOrderItem).not.toHaveBeenCalled();
      expect(component.selectedInventoryAvailableQty()).toBe(0);
      expect(component.newItemInventoryQuantityError()).toContain("ya no tiene piezas");
    });

    it("no revierte pedido e inventario si solamente falla la bitácora", async () => {
      logOrderEvent.and.rejectWith(new Error("Bitácora no disponible"));
      await selectInventory(makeInventoryItem("INV-6", 1));
      spyOn(component, "refreshEvents").and.resolveTo();

      await component.addItem(makeOrder());

      expect(reserveStock).toHaveBeenCalledTimes(1);
      expect(addOrderItem).toHaveBeenCalledTimes(1);
      expect(releaseReservation).not.toHaveBeenCalled();
    });
  });

  describe("itemDiscountBadge (badge por producto en la lista)", () => {
    function makeItem(overrides: Partial<OrderItem>): OrderItem {
      return { price_public: null, price_clienta: null, ...overrides } as OrderItem;
    }

    it("returns null when there is no price_public", () => {
      const item = makeItem({ price_public: null, price_clienta: 100 });
      expect(component.itemDiscountBadge(item)).toBeNull();
    });

    it("returns null when price_clienta equals price_public (no discount)", () => {
      const item = makeItem({ price_public: 199, price_clienta: 199 });
      expect(component.itemDiscountBadge(item)).toBeNull();
    });

    it("returns null when price_clienta is above price_public", () => {
      const item = makeItem({ price_public: 199, price_clienta: 220 });
      expect(component.itemDiscountBadge(item)).toBeNull();
    });

    it("computes an integer percentage label when the discount is a round number", () => {
      const item = makeItem({ price_public: 200, price_clienta: 150 });
      expect(component.itemDiscountBadge(item)).toBe("25% dto. aplicado");
    });

    it("computes a decimal percentage label when the discount is not a round number", () => {
      const item = makeItem({ price_public: 300, price_clienta: 275 });
      expect(component.itemDiscountBadge(item)).toBe("8.3% dto. aplicado");
    });
  });

  describe("showClientaDiscountButton (visible cuando existe un precio base)", () => {
    function makeCatalogProduct(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
      return {
        product_id: "prod-1",
        catalog_product_id: "prod-1",
        business_id: "catalogo",
        prices: { cost: 50, clienta: 80, currency: "MXN" },
        price_cost: 50,
        price_clienta: 80,
        ...overrides,
      } as CatalogProduct;
    }

    it("is hidden when no product/source has been chosen yet (cannot submit)", () => {
      expect(component.canSubmitNewItem()).toBeFalse();
      expect(component.showClientaDiscountButton()).toBeFalse();
    });

    it("is visible as soon as the form can be submitted (manual source)", () => {
      component.newItemSource.set("manual");
      component.newItemPricePublic.set(100);
      expect(component.canSubmitNewItem()).toBeTrue();
      expect(component.showClientaDiscountButton()).toBeTrue();
    });

    it("uses the original catalog sale price as the discount base", () => {
      component.newItemSource.set("manual");
      component.selectedCatalogProduct.set(makeCatalogProduct());
      expect(component.canSubmitNewItem()).toBeTrue();
      expect(component.clientaDiscountBasePrice()).toBe(80);
      expect(component.showClientaDiscountButton()).toBeTrue();
    });
  });

  describe("catalogBasePrice / pickCatalogProduct (sin precio publico)", () => {
    function makeCatalogProduct(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
      return {
        product_id: "prod-1",
        catalog_product_id: "prod-1",
        business_id: "catalogo",
        name: "Producto de prueba",
        prices: { cost: 50, clienta: 80, currency: "MXN" },
        price_cost: 50,
        price_clienta: 80,
        ...overrides,
      } as CatalogProduct;
    }

    it("catalogBasePrice('clienta') reads prices.clienta and has no 'final' tier available", () => {
      component.selectedCatalogProduct.set(makeCatalogProduct());
      expect(component.catalogBasePrice("clienta")).toBe(80);
    });

    it("pickCatalogProduct never sets newItemPricePublic", () => {
      component.pickCatalogProduct(makeCatalogProduct());
      expect(component.newItemPricePublic()).toBeNull();
      expect(component.newItemPriceClienta()).toBe(80);
      expect(component.newItemPriceCost()).toBe(50);
      expect(component.catalogPriceTier()).toBe("clienta");
    });

    it("pickCatalogProduct falls back to manual tier when there is no clienta price", () => {
      component.pickCatalogProduct(makeCatalogProduct({ prices: { cost: 50, clienta: null, currency: "MXN" }, price_clienta: null }));
      expect(component.catalogPriceTier()).toBe("manual");
    });
  });

  describe("biblioteca de imágenes del producto", () => {
    it("incluye las fotos originales sin color y omite las excluidas", async () => {
      getRawPostImageUrls.and.resolveTo([
        "https://img.test/hueso.jpg",
        "https://img.test/detalle.jpg",
        "https://img.test/excluida.jpg",
        "https://img.test/detalle.jpg",
      ]);
      const variant = {
        variant_name: "Unitalla",
        sku: "SKU-1",
        stock_state: "in_stock" as const,
        notes: null,
        prices: [],
        color_names: ["Hueso"],
      };
      const doc = {
        schema_version: "normalized_v1.1",
        normalized_id: "producto-1",
        raw_post_id: "raw-1",
        supplier_id: "proveedor-1",
        cover_images: ["https://img.test/portada.jpg"],
        preview_image_url: "https://img.test/portada.jpg",
        product_colors: [{ name: "Hueso", image_url: "https://img.test/hueso.jpg" }],
        created_at: null,
        updated_at: null,
        listing: {
          title: "Playera estampada",
          category_hint: null,
          price_tiers_global: [],
          items: [variant],
        },
        workflow: { status: "validated", validated_by: null, validated_at: null },
        review: {
          preview_image_url: "https://img.test/portada.jpg",
          excluded_image_urls: ["https://img.test/excluida.jpg"],
          edited_at: null,
          edited_by: null,
        },
      } satisfies NormalizedListingDoc;

      component.pickCatalog(doc, variant, "Hueso");
      await fixture.whenStable();

      const images = component.addItemSelectionImages();
      expect(getRawPostImageUrls).toHaveBeenCalledOnceWith("raw-1");
      expect(images.map((image) => image.url)).toEqual([
        "https://img.test/hueso.jpg",
        "https://img.test/portada.jpg",
        "https://img.test/detalle.jpg",
      ]);
      expect(images.find((image) => image.url.endsWith("detalle.jpg"))?.color).toBeNull();
      expect(images.some((image) => image.url.endsWith("excluida.jpg"))).toBeFalse();
    });
  });

  describe("clientaDiscountSummary (leyenda en vivo)", () => {
    it("returns null when there is no final price yet", () => {
      component.newItemPricePublic.set(null);
      component.newItemPriceClienta.set(100);
      expect(component.clientaDiscountSummary()).toBeNull();
    });

    it("returns null when final and clienta prices are equal", () => {
      component.newItemPricePublic.set(199);
      component.newItemPriceClienta.set(199);
      expect(component.clientaDiscountSummary()).toBeNull();
    });

    it("describes the discount percentage and amount when clienta is below final", () => {
      component.newItemPricePublic.set(200);
      component.newItemPriceClienta.set(150);
      expect(component.clientaDiscountSummary()).toBe("25% de descuento sobre precio final ($50.00)");
    });

    it("describes an over-final price as such, not as a discount", () => {
      component.newItemPricePublic.set(200);
      component.newItemPriceClienta.set(230);
      const summary = component.clientaDiscountSummary();
      expect(summary).toContain("por encima del precio final");
    });
  });

  describe("selector de descuento: modo %, chips, personalizado y aplicar", () => {
    beforeEach(() => {
      component.newItemPricePublic.set(200);
      component.newItemPriceClienta.set(200);
    });

    it("defaults to percentage mode at 25%", () => {
      expect(component.clientaDiscountMode()).toBe("pct");
      expect(component.clientaDiscountPct()).toBe(25);
    });

    it("previews the discounted price for a given percentage chip", () => {
      component.setClientaDiscountPct(30);
      expect(component.previewClientaDiscount()).toBe(140);
    });

    it("clamps a custom percentage to the 0-100 range", () => {
      component.setClientaDiscountPct(150);
      expect(component.clientaDiscountPct()).toBe(100);

      component.setClientaDiscountPct(-10);
      expect(component.clientaDiscountPct()).toBe(0);
    });

    it("switches to fixed-amount mode and previews a flat discount", () => {
      component.setClientaDiscountMode("fixed");
      component.setClientaDiscountFixed(35);
      expect(component.clientaDiscountMode()).toBe("fixed");
      expect(component.previewClientaDiscount()).toBe(165);
    });

    it("never previews a negative price even if the fixed discount exceeds the final price", () => {
      component.setClientaDiscountMode("fixed");
      component.setClientaDiscountFixed(500);
      expect(component.previewClientaDiscount()).toBe(0);
    });

    it("applies the previewed discount to the real clienta price and closes the popover", () => {
      component.clientaDiscountOpen.set(true);
      component.setClientaDiscountPct(25);

      component.applyClientaDiscount();

      expect(component.newItemPriceClienta()).toBe(150);
      expect(component.clientaDiscountOpen()).toBeFalse();
      expect(component.clientaDiscountSummary()).toContain("25% de descuento sobre precio final");
    });

    it("does nothing when there is no final price to base the discount on", () => {
      component.newItemPricePublic.set(null);
      component.clientaDiscountOpen.set(true);

      component.applyClientaDiscount();

      expect(component.newItemPriceClienta()).toBe(200);
      expect(component.clientaDiscountOpen()).toBeTrue();
    });
  });

  describe("flujo completo de seleccion y opcion provisional", () => {
    function makeProduct(id: string, color: string, size: string): CatalogProduct {
      return {
        product_id: id,
        catalog_product_id: id,
        business_id: "catalogo",
        name: "Sandalia Winnie Pooh",
        color,
        size,
        sku: id,
        prices: { cost: 50, clienta: 100, currency: "MXN" },
        price_cost: 50,
        price_clienta: 100,
        sellable: true,
        image_url: `https://example.test/${color}.jpg`,
      } as CatalogProduct;
    }

    it("summarizes a grouped catalog result instead of exposing every combination as a search row", () => {
      const variants = [
        makeProduct("rosa-24", "Rosa", "24"),
        makeProduct("rosa-25", "Rosa", "25"),
        makeProduct("negro-24", "Negro", "24"),
      ];
      const result: CatalogProductSearchResult = {
        result_id: "sandalia",
        product: variants[0],
        group: null,
        bundle: null,
        variants,
        matched_identifier: null,
        requires_selection: true,
      };

      expect(component.catalogSearchResultRepresentative(result)?.product_id).toBe("rosa-24");
      expect(component.catalogSearchResultOptionSummary(result)).toBe("2 colores · 2 variantes · 3 combinaciones");
    });

    it("searches 888900 as an internet group identifier and keeps its variants selectable", fakeAsync(() => {
      const variants = [
        makeProduct("18558401", "Negro", "26"),
        makeProduct("18558402", "Negro", "26.5"),
      ];
      const result: CatalogProductSearchResult = {
        result_id: "internet:888900",
        product: null,
        group: {
          group_id: "185584",
          business_id: "catalogo",
          supplier_id: null,
          name: "AMERICAN FIRE A78",
          model: "A78",
          color: null,
          attributes: {},
        },
        bundle: null,
        variants,
        matched_identifier: {
          identifier_id: "internet:888900",
          type: "internet",
          value: "888900",
          normalized_value: "888900",
          scope: "group",
          namespace: null,
          supplier_id: null,
          is_primary: false,
        },
        requires_selection: true,
      };
      searchCatalogProducts.and.resolveTo([result]);
      spyOn(component, "isCatalogoOrder").and.returnValue(true);
      component.newItemSource.set("catalogo");

      component.onNewItemSearchChange("888900");
      tick(180);
      flushMicrotasks();

      expect(searchCatalogProducts).toHaveBeenCalledWith("888900", {
        businessId: "catalogo",
        types: [
          "barcode",
          "supplier_sku",
          "supplier_variant",
          "generic",
          "internet",
          "model",
          "style",
          "bundle",
          "ocr_alias",
          "custom",
        ],
        limit: 20,
        sellableOnly: true,
        onFallback: jasmine.any(Function),
      });
      expect(component.catalogProductSuggestions()).toEqual([result]);
      expect(component.catalogSearchResultMeta(result)).toBe("Coincidió por código de internet: 888900");
    }));

    it("searches Catalogo products from the exceptional BM flow", fakeAsync(() => {
      component.crossBusinessCatalogMode.set(true);
      component.newItemSource.set("catalogo");

      component.onNewItemSearchChange("sandalia");
      tick(180);
      flushMicrotasks();

      expect(searchCatalogProducts).toHaveBeenCalledWith("sandalia", jasmine.objectContaining({
        businessId: "catalogo",
        sellableOnly: true,
      }));
    }));

    it("marks exceptional Catalogo items with their source business", () => {
      component.crossBusinessCatalogMode.set(true);
      component.newItemSource.set("catalogo");
      component.newItemTitle.set("Producto de Catálogo");
      component.newItemProductId.set("catalog-product-1");
      component.newItemPriceClienta.set(180);
      component.newItemPriceCost.set(100);

      const item = (component as unknown as {
        buildOrderItemFromForm: (id: string, source: "catalogo", state: "confirmando_proveedor") => OrderItem;
      }).buildOrderItemFromForm("item-cross", "catalogo", "confirmando_proveedor");

      expect(item.business_id).toBe("bm");
      expect(item.source_business_id).toBe("catalogo");
      expect(item.product_ref_type).toBe("catalog_product");
    });

    it("keeps provisional edits separate until they are explicitly confirmed", () => {
      component.newItemSource.set("catalogo");
      component.newItemVariant.set("24");
      component.newItemColor.set("Rosa");
      component.selectedPreview.set({
        title: "Sandalia Winnie Pooh",
        variant: "24",
        color: "Rosa",
        image: "https://example.test/rosa.jpg",
        source: "Catálogo",
      });
      component.onAddItemProvisionalEditorChange(true);

      expect(component.addItemProvisionalEditorOpen()).toBeTrue();

      component.onAddItemProvisionalApply({
        variant: "26",
        color: "Verde menta",
        imageId: "verde",
        imageUrl: "https://example.test/verde.jpg",
        uploadedFileName: null,
      });

      expect(component.newItemVariant()).toBe("26");
      expect(component.newItemColor()).toBe("Verde menta");
      expect(component.selectedPreview()?.image).toContain("verde.jpg");
      expect(component.addItemProvisionalOption()).not.toBeNull();
    });

    it("blocks the order action while the provisional editor has an unconfirmed draft", () => {
      spyOn(component, "canSubmitNewItem").and.returnValue(true);
      spyOn(component, "canEditItems").and.returnValue(true);

      component.onAddItemProvisionalEditorChange(true);
      expect(component.addItemSubmitDisabled(null)).toBeTrue();

      component.onAddItemProvisionalEditorChange(false);
      expect(component.addItemSubmitDisabled(null)).toBeFalse();
    });

    it("does not dismiss the product dialog while the item is being saved", () => {
      component.addItemModalOpen.set(true);
      component.addItemSaving.set(true);

      component.closeAddItemModal();

      expect(component.addItemModalOpen()).toBeTrue();
    });

    it("calculates a catalog discount from the original sale price", () => {
      const product = makeProduct("rosa-24", "Rosa", "24");
      component.newItemSource.set("catalogo");
      component.selectedCatalogProduct.set(product);
      component.newItemPriceClienta.set(100);
      component.setClientaDiscountPct(25);

      expect(component.previewClientaDiscount()).toBe(75);
      component.applyClientaDiscount();
      expect(component.newItemPriceClienta()).toBe(75);
      expect(component.newItemDiscount()).toBe(25);
      expect(component.catalogPriceTier()).toBe("manual");
    });

    it("adds shipping after the global discount in the preview", () => {
      spyOn(component, "orderSubtotalClienta").and.returnValue(500);
      spyOn(component, "orderDiscountAmount").and.returnValue(50);
      component.shippingFeeDraft.set("125");

      expect(component.shippingFeeTotalPreview(null)).toBe(575);
    });
  });

  describe("recepción masiva de proveedor", () => {
    function makeSupplierOrder(itemCount: number): Order {
      const items: OrderItem[] = Array.from({ length: itemCount }, (_, index) => ({
        item_id: `item-${index + 1}`,
        title: `Producto ${index + 1}`,
        quantity: 1,
        confirmed_qty: 1,
        source: "catalogo",
        state: "en_transito",
        confirmation_state: "confirmed",
        supplier_id: "supplier-1",
        product_id: `product-${index + 1}`,
      }));
      return {
        order_id: "order-bulk",
        business_id: "bm",
        customer_id: "customer-1",
        route_id: null,
        status: "en_transito",
        created_at: "2026-08-13T00:00:00.000Z",
        updated_at: "2026-08-13T00:00:00.000Z",
        items,
        packages: [],
        timeline: [],
        packing: { status: "in_progress", packages_count: 0 },
        dispatch_request: { status: "none" },
        totals: { total_amount: itemCount, paid_amount: 0, balance_due: itemCount },
      };
    }

    function prepareBulkOrder(itemCount: number): Order {
      const order = makeSupplierOrder(itemCount);
      component.orderId.set(order.order_id);
      // Las líneas de proveedor del pedido ya se cargaron (sin ellas no hay recepción masiva).
      component.dependencyState.set({ supplier_operations: "ready" });
      ordersGetById.and.returnValue(order);
      spyOn(component, "refreshEvents").and.resolveTo();
      return order;
    }

    for (const status of ["entregado", "entregado_parcial", "pago_pendiente", "pagado_parcial", "pagado", "closed", "cancelado", "devuelto"] as const) {
      it("bloquea recepción individual y masiva sin línea de proveedor en " + status, async () => {
        const order = prepareBulkOrder(1);
        order.status = status;
        expect(component.visibleProductCardsVm()[0].showSupplierReceive).toBeFalse();
        expect(component.productBulkActionType(order)).toBeNull();
        await component.receiveItem(order, order.items[0]);
        await component.runProductBulkAction();
        expect(upsertSupplierOperations).not.toHaveBeenCalled();
        expect(receiveSupplierLine).not.toHaveBeenCalled();
      });
    }

    it("descarta el clic de una pestaña anterior a la entrega", async () => {
      const order = prepareBulkOrder(1);
      ordersGetById.and.returnValue({ ...order, delivery_status: "delivered" });
      await component.receiveItem(order, order.items[0]);
      expect(upsertSupplierOperations).not.toHaveBeenCalled();
    });

    it("muestra progreso mientras prepara y completa la recepción", async () => {
      prepareBulkOrder(3);
      let resolveUpsert!: (value: number) => void;
      upsertSupplierOperations.and.returnValue(new Promise<number>((resolve) => {
        resolveUpsert = resolve;
      }));

      const action = component.runProductBulkAction();

      expect(component.productBulkActionSaving()).toBeTrue();
      expect(component.productBulkActionProgress()).toEqual({ completed: 0, total: 3 });
      expect(component.productBulkActionProgressLabel()).toBe("Recibiendo 0 de 3...");
      expect(component.canRunProductBulkAction(component.order())).toBeFalse();

      resolveUpsert(3);
      await action;

      expect(component.productBulkActionSaving()).toBeFalse();
      expect(component.productBulkActionProgress()).toBeNull();
      expect(component.actionToast()).toContain("3 producto(s) recibido(s)");
    });

    it("distingue liquidación de cierre y evita ofrecer un segundo cobro", () => {
      const order = prepareBulkOrder(1);
      order.status = "pagado";
      order.delivered_at = "2026-12-22T12:00:00Z";
      order.delivery_status = "delivered";
      order.customer_payment_status = "collected";
      order.items[0].price_clienta = 100;
      order.totals = { ...order.totals, paid_amount: 100 };
      expect(component.closureNotice()?.label).toContain("conciliar");
      expect(component.canCompleteClosure(order)).toBeFalse();
      order.settlement_status = "reconciled";
      expect(component.canCompleteClosure(order)).toBeTrue();
      order.delivery_status = "pending";
      expect(component.canCompleteClosure(order)).toBeFalse();
      expect(component.canRegisterPayment(order)).toBeFalse();
    });

    it("muestra el cierre real en el detalle", () => {
      const order = prepareBulkOrder(1);
      order.status = "closed";
      order.delivered_at = "2026-12-22T12:00:00Z";
      order.totals = { ...order.totals, paid_amount: 100 };
      expect(component.closureNotice()?.label).toBe("Pedido cerrado");
    });

    it("procesa varias líneas a la vez y consolida actualizaciones y recargas", async () => {
      const order = prepareBulkOrder(6);
      let activeReceipts = 0;
      let maxConcurrentReceipts = 0;
      receiveSupplierLine.and.callFake(async () => {
        activeReceipts += 1;
        maxConcurrentReceipts = Math.max(maxConcurrentReceipts, activeReceipts);
        await Promise.resolve();
        activeReceipts -= 1;
      });

      await component.runProductBulkAction();

      expect(upsertSupplierOperations).toHaveBeenCalledTimes(1);
      expect(receiveSupplierLine).toHaveBeenCalledTimes(6);
      expect(maxConcurrentReceipts).toBeGreaterThan(1);
      expect(maxConcurrentReceipts).toBeLessThanOrEqual(4);
      expect(updateOrderItems).toHaveBeenCalledTimes(1);
      const updatedItems = updateOrderItems.calls.mostRecent().args[1] as OrderItem[];
      expect(updatedItems.every((item) => item.state === "recibido_qa")).toBeTrue();
      expect(syncDerivedStatus).toHaveBeenCalledOnceWith(order.order_id);
      expect(loadInventory).toHaveBeenCalledTimes(1);
      expect(loadSupplierOperations).toHaveBeenCalledTimes(1);
      expect(receiveSupplierLine.calls.first().args[2]).toEqual({
        refreshInventory: false,
        reloadSupplierOperations: false,
        syncOrderStatus: false,
      });
    });

    it("actualiza solamente las líneas exitosas y deja los fallos disponibles para reintento", async () => {
      prepareBulkOrder(3);
      receiveSupplierLine.and.callFake((lineId: string) => lineId.includes("item-2")
        ? Promise.reject(new Error("No se pudo apartar inventario"))
        : Promise.resolve());

      await component.runProductBulkAction();

      const updatedItems = updateOrderItems.calls.mostRecent().args[1] as OrderItem[];
      expect(updatedItems.find((item) => item.item_id === "item-1")?.state).toBe("recibido_qa");
      expect(updatedItems.find((item) => item.item_id === "item-2")?.state).toBe("en_transito");
      expect(updatedItems.find((item) => item.item_id === "item-3")?.state).toBe("recibido_qa");
      expect(component.actionError()).toContain("1 de 3 producto(s) no se pudieron recibir");
      expect(component.actionError()).toContain("No se pudo apartar inventario");
      expect(component.actionToast()).toContain("2 producto(s) recibido(s); 1 pendiente(s)");
      expect(component.popupAlertOpen()).toBeTrue();
      expect(component.popupAlertTitle()).toBe("Recepción incompleta");
    });
  });

  describe("empaque parcial", () => {
    function makePartialPackingOrder(): Order {
      return {
        order_id: "order-partial-packing",
        business_id: "bm",
        customer_id: "customer-1",
        route_id: null,
        status: "en_transito",
        created_at: "2026-08-13T00:00:00.000Z",
        updated_at: "2026-08-13T00:00:00.000Z",
        items: [
          {
            item_id: "inventory-ready",
            title: "Producto de inventario",
            quantity: 1,
            confirmed_qty: 1,
            source: "inventario",
            state: "reservado_inventario",
            confirmation_state: "confirmed",
            inventory_id: "inventory-1",
          },
          {
            item_id: "supplier-waiting",
            title: "Producto de proveedor",
            quantity: 1,
            confirmed_qty: 1,
            source: "catalogo",
            state: "en_transito",
            confirmation_state: "confirmed",
            supplier_id: "supplier-1",
            product_id: "product-1",
          },
        ],
        packages: [],
        timeline: [],
        packing: { status: "in_progress", packages_count: 0 },
        dispatch_request: { status: "none" },
        totals: { total_amount: 2, paid_amount: 0, balance_due: 2 },
      };
    }

    it("habilita Paquetes cuando existe al menos un producto empacable", () => {
      const order = makePartialPackingOrder();

      expect(component.unpackedItems(order).map((row) => row.item.item_id)).toEqual([
        "inventory-ready",
      ]);
      expect(component.packedCount(order)).toBe(0);
      expect(component.isPackingAvailable(order)).toBeTrue();
      expect(component.allowedCapabilities(order, "admin").canCreatePackages).toBeTrue();
      expect(component.isPackingWorkflowPhase(order)).toBeTrue();
    });

    it("mantiene Paquetes bloqueado cuando ningún producto está disponible", () => {
      const order = makePartialPackingOrder();
      order.items[0] = { ...order.items[0], confirmation_state: "pending" };

      expect(component.isPackingAvailable(order)).toBeFalse();
      expect(component.allowedCapabilities(order, "admin").canCreatePackages).toBeFalse();
    });

    it("impide terminar el empaque mientras haya productos esperando recepción", () => {
      const order = makePartialPackingOrder();
      order.packages = [
        {
          package_id: "package-1",
          label: "Caja 1",
          sequence: 1,
          total_packages: 1,
          state: "closed",
          amount_due: null,
          item_ids: ["inventory-ready"],
          items: [{ orderItemId: "inventory-ready", name: "Producto de inventario", qty: 1 }],
          closed_at: "2026-08-13T01:00:00.000Z",
          created_at: "2026-08-13T00:30:00.000Z",
        },
      ];

      expect(component.packBlockedCount(order)).toBe(1);
      expect(component.canFinishPacking(order)).toBeFalse();
      expect(component.isPackingComplete(order)).toBeFalse();
    });
  });

  describe("tabs: cambio de seccion activa", () => {
    it("defaults to the productos tab", () => {
      expect(component.activeTab()).toBe("productos");
    });

    it("switches the active tab", () => {
      component.setActiveTab("paquetes");
      expect(component.activeTab()).toBe("paquetes");
    });

    it("scrollToSection delegates to setActiveTab", () => {
      component.scrollToSection("incidencias");
      expect(component.activeTab()).toBe("incidencias");
    });

    it("applyFocus('packages') switches to the paquetes tab", () => {
      component.applyFocus("packages");
      expect(component.activeTab()).toBe("paquetes");
    });

    it("applyFocus('incidents') switches to the incidencias tab without opening the modal", () => {
      component.applyFocus("incidents");
      expect(component.activeTab()).toBe("incidencias");
      expect(component.incidentModalOpen()).toBeFalse();
    });

    it("applyFocus('incidents:new') switches tabs and opens the new-incident modal", () => {
      component.applyFocus("incidents:new");
      expect(component.activeTab()).toBe("incidencias");
      expect(component.incidentModalOpen()).toBeTrue();
    });
  });
});
