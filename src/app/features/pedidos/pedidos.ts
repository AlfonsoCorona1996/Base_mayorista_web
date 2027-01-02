import { NgZone, AfterViewInit, Component, ElementRef, OnDestroy, OnInit, QueryList, ViewChildren, computed, inject, signal, effect, ChangeDetectionStrategy, DestroyRef, HostListener, afterEveryRender, untracked, viewChild } from "@angular/core";
import { scheduleDetailWarmup } from "./detail-warmup";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { CurrencyPipe, DatePipe, NgClass } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { getBlob, ref as storageRef } from "firebase/storage";
// pdf-lib y JSZip solo se usan al exportar: se cargan bajo demanda para no pesar en la apertura (R5).
import type { PDFFont } from "pdf-lib";
import { CustomersService } from "../../core/customers.service";
import { OrdersService, Order, OrderItem, OrderStatus, IncidentSeverity } from "../../core/orders.service";
import { RoutesService } from "../../core/routes.service";
import { InventoryItem, InventoryService } from "../../core/inventory.service";
import { NormalizedListingsService, NormalizedListingDoc } from "../../core/normalized-listings.service";
import { ActionChecklist, PrimaryAction, getActionChecklist, getPrimaryAction } from "./order-primary-action.mapper";
import { resolveSalesNoteDiscountPct, SalesNoteRenderRow, SalesNoteRenderService, salesNoteOrderDate } from "./sales-note-render.service";
import { BusinessScopeService } from "../../core/business-scope.service";
import { BusinessId, normalizeBusinessId } from "../../core/rbac.constants";
import { STORAGE } from "../../core/firebase-storage";
import { calculateOrderFinancials, netItemQty } from "../../core/order-financials";
import { CustomerFollowupsService } from "../../core/customer-followups.service";
import { Shipment, ShipmentBusinessSummary, ShipmentItem, ShipmentsService } from "../../core/shipments.service";
import { AuthzService } from "../../core/authz.service";
import { DispatchOrderRow, RouteRunsService } from "../../services/route-runs.service";
import { canMarkOrderAsPaidFromTable } from "./order-table-bulk-actions";
import { hasDeliveryEvidence, isAtOrAfterDelivery, isTrulyClosed, supplierReceiptBlocked } from "../../core/order-closure";
import { deliveryInventoryOpen } from "../../core/delivery-inventory";
import { PerfMetricsService } from "../../core/perf-metrics.service";
import { CustomerPickerComponent, CustomerPickerOption } from "./customer-picker/customer-picker.component";
import { VirtualGridController, VirtualListChange } from "./virtual-grid";

type IntentFilter =
  | "hoy"
  | "por_confirmar"
  | "en_transito"
  | "en_empaque"
  | "listos_ruta"
  | "en_ruta"
  | "con_incidencias"
  | "cobranza_pendiente"
  | "cerrados";

type OrderAlert = { label: string; tone: "danger" | "warning" };

type OrderCardMeta = {
  customerName: string;
  routeName: string;
  primaryAlert: OrderAlert | null;
  hiddenAlertsCount: number;
  packagesMetaLabel: string;
  updatedAtRelative: string;
  visibleItems: Order["items"];
  hiddenItemsCount: number;
  ariaLabel: string;
};

type SalesNoteRow = SalesNoteRenderRow & { item: OrderItem };
type SalesNoteFile = { fileName: string; blob: Blob };

type TableRangePreset = "today" | "last7" | "last30";
type TableSortColumn = "updated_at" | "created_at" | "status" | "customer" | "route" | "items" | "total";
type TableMenuColumn = "route" | "status";
type TableMenuOption = { value: string; label: string; count: number };
type TableBulkAction = "create_bitacora" | "create_nota" | "create_embarque" | "mark_pagado" | "mark_entregado" | "mark_recibido" | "mark_listo_ruta" | "assign_run";
type TableStatusPill = { label: string; className: string };
type TableBulkOutcome = {
  label: string;
  orderIds: string[];
  status: "success" | "error" | "skipped";
  reason: string;
};
type BitacoraConfig = {
  includeProductCount: boolean;
  includeProductDetail: boolean;
  includeProductPrices: boolean;
  includeCustomerContact: boolean;
};
type PedidosUiStateSnapshot = {
  viewMode: "cards" | "table";
  search: string;
  intentFilter: IntentFilter;
  routeFilter: string;
  tableSortCol: TableSortColumn;
  tableSortDir: "asc" | "desc";
  tableDateFrom: string;
  tableDateTo: string;
  tableRouteSelections: string[] | null;
  tableStatusSelections: string[] | null;
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  selector: "app-pedidos",
  imports: [FormsModule, DatePipe, CurrencyPipe, NgClass, CustomerPickerComponent],
  templateUrl: "./pedidos.html",
  styleUrl: "./pedidos.css",
})
export default class PedidosPage implements OnInit, AfterViewInit, OnDestroy {
  private orders = inject(OrdersService);
  private customers = inject(CustomersService);
  private routes = inject(RoutesService);
  private inventory = inject(InventoryService);
  private catalog = inject(NormalizedListingsService);
  private salesNoteRender = inject(SalesNoteRenderService);
  private followups = inject(CustomerFollowupsService);
  private shipments = inject(ShipmentsService);
  private authz = inject(AuthzService);
  private routeRuns = inject(RouteRunsService);
  businessScope = inject(BusinessScopeService);
  private router = inject(Router);
  private activatedRoute = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private perf = inject(PerfMetricsService);
  private destroyed = false;
  private readonly uiStateStorageKey = "pedidos.ui-state.v1";
  private uiStateHydrated = signal(false);
  /**
   * "Incluir pedidos cerrados". Desmarcado por defecto en cada sesión del navegador y
   * conservado al entrar a un detalle y volver (sessionStorage, no localStorage).
   * Solo se ocultan pedidos realmente cerrados: `closed` con entrega registrada y saldo
   * cero. Un `pagado`, `devuelto` o `closed` sin fecha de entrega sigue visible.
   */
  readonly includeClosed = signal(readIncludeClosed());
  private readonly persistIncludeClosed = effect(() => writeIncludeClosed(this.includeClosed()));

  search = signal("");
  intentFilter = signal<IntentFilter>("por_confirmar");
  routeFilter = signal<string>("todos");
  creating = signal(false);
  newCustomerId = signal<string>("");
  newBusinessId = signal<BusinessId>("bm");
  customerQuery = signal<string>("");
  newNotes = signal<string>("");
  error = signal<string | null>(null);
  loading = computed(() => this.orders.loading());
  ordersLoadError = computed(() => this.orders.loadError());
  /**
   * Solo "ready" permite afirmar que no hay pedidos: un snapshot de caché todavía
   * no está confirmado por el servidor y un error no equivale a un listado vacío.
   */
  ordersListState = computed<"loading" | "syncing" | "error" | "ready">(() => {
    if (this.orders.loadError()) return "error";
    const sync = this.orders.syncState();
    if (sync === "server") return "ready";
    if (sync === "cache") return "syncing";
    return "loading";
  });
  customersLoadError = computed(() => this.customers.customersError());
  customersLoaded = computed(() => this.customers.customersLoaded());
  actionSheetOpen = signal(false);
  sheetOrder = signal<Order | null>(null);
  sheetAction = signal<PrimaryAction | null>(null);
  sheetChecklist = signal<ActionChecklist | null>(null);
  resolveFocus = signal<"incidents" | "packages">("packages");
  plannedModalOpen = signal(false);
  plannedOrder = signal<Order | null>(null);
  plannedPackagesInput = signal(1);
  partialReason = signal("");
  partialReasonError = signal<string | null>(null);
  bulkNoteMode = signal(false);
  bulkNotesLoading = signal(false);
  bulkSelected = signal<Record<string, boolean>>({});
  bulkNotesMessage = signal<string | null>(null);
  private inventoryLoaded = signal(false);
  private catalogLoaded = signal(false);
  private catalogRows = signal<NormalizedListingDoc[]>([]);
  private catalogById = computed(() => {
    const map = new Map<string, NormalizedListingDoc>();
    for (const row of this.catalogRows()) map.set(row.normalized_id, row);
    return map;
  });
  private inventoryById = computed(() => {
    const map = new Map<string, InventoryItem>();
    for (const row of this.inventory.items()) map.set(row.inventory_id, row);
    return map;
  });

  // â”€â”€ Vista tabla â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  viewMode = signal<"cards" | "table">("cards");
  tableSortCol = signal<TableSortColumn>("updated_at");
  tableSortDir = signal<"asc" | "desc">("desc");
  tableDateFrom = signal<string>("");
  tableDateTo   = signal<string>("");
  tableMenuOpen = signal<TableMenuColumn | null>(null);
  tableMenuPosition = signal<{ left: number; top: number; width: number } | null>(null);
  tableRouteSelections = signal<string[] | null>(null);
  tableStatusSelections = signal<string[] | null>(null);
  tableSelectionMode = signal(false);
  tableSelected = signal<Record<string, boolean>>({});
  tableBulkMenuOpen = signal(false);
  tableBulkMenuPosition = signal<{ left: number; top: number; width: number } | null>(null);
  tableBulkActionLoading = signal(false);
  tableBulkProgressVisible = signal(false);
  tableBulkProgressLabel = signal("");
  tableBulkProgressCurrent = signal(0);
  tableBulkProgressTotal = signal(0);
  tableBulkResultVisible = signal(false);
  tableBulkResultText = signal("");
  tableBulkUnit = signal<"pedidos" | "rutas">("pedidos");
  tableBulkCurrentItem = signal("");
  tableBulkOutcomes = signal<TableBulkOutcome[]>([]);
  tableBulkError = signal<string | null>(null);
  tableBulkDetailsOpen = signal(false);
  tableBulkFiles = signal<SalesNoteFile[]>([]);
  tableBulkDownloading = signal(false);
  tableBulkDownloadMessage = signal<string | null>(null);
  private tableBulkZipLabel = "notas-tabla";
  tableBulkSucceeded = computed(() => this.tableBulkOutcomes().filter((item) => item.status === "success").length);
  tableBulkFailed = computed(() => this.tableBulkOutcomes().filter((item) => item.status === "error").length);
  tableBulkSkipped = computed(() => this.tableBulkOutcomes().filter((item) => item.status === "skipped").length);
  tableBulkIssues = computed(() => this.tableBulkOutcomes().filter((item) => item.status !== "success"));
  tableBulkFailedOrderIds = computed(() => [...new Set(this.tableBulkOutcomes()
    .filter((item) => item.status === "error").flatMap((item) => item.orderIds))]);
  tableBulkTone = computed(() => {
    if (this.tableBulkActionLoading()) return "running";
    if (this.tableBulkError() || this.tableBulkFailed()) return this.tableBulkSucceeded() ? "warning" : "error";
    return this.tableBulkSkipped() ? "warning" : "success";
  });
  tableBulkHeading = computed(() => {
    if (this.tableBulkActionLoading()) return this.tableBulkProgressLabel();
    switch (this.tableBulkTone()) {
      case "error": return "No se pudo completar la operación";
      case "warning": return "Finalizado con incidencias";
      default: return "Completado";
    }
  });
  bulkDeliveryConfirmOpen = signal(false);
  bulkAssignRunOpen = signal(false);
  bulkAssignRunDate = signal("");
  bitacoraConfigOpen = signal(false);
  bitacoraIncludeProductCount = signal(true);
  bitacoraIncludeProductDetail = signal(false);
  bitacoraIncludeProductPrices = signal(false);
  bitacoraIncludeCustomerContact = signal(false);
  bitacoraRouteSelections = signal<string[]>([]);
  bitacoraConfigError = signal<string | null>(null);
  bulkShipmentOpen = signal(false);
  bulkShipmentDestination = signal<"durango" | "gdl" | "otro">("durango");
  bulkShipmentCustomDestination = signal("");
  bulkShipmentNotes = signal("");
  bulkShipmentError = signal<string | null>(null);
  tableBulkProgressPercent = computed(() => {
    const total = this.tableBulkProgressTotal();
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((this.tableBulkProgressCurrent() / total) * 100)));
  });
  private visiblePillsByOrder = signal<Record<string, number>>({});
  private pillsResizeObserver: ResizeObserver | null = null;
  private pillMeasureEl: HTMLSpanElement | null = null;
  @ViewChildren("pillsRow", { read: ElementRef }) pillsRows!: QueryList<ElementRef<HTMLElement>>;
  private readonly intentsForCount: IntentFilter[] = [
    "hoy",
    "por_confirmar",
    "en_transito",
    "en_empaque",
    "listos_ruta",
    "en_ruta",
    "con_incidencias",
    "cobranza_pendiente",
    "cerrados",
  ];
  private readonly orderMetaCache = new Map<
    string,
    {
      orderRef: Order;
      visibleCount: number;
      customerName: string;
      routeName: string;
      meta: OrderCardMeta;
    }
  >();

  /**
   * Cachés por pedido para la plantilla y los filtros. Un `Order` no se modifica en
   * sitio: cada cambio de Firestore o actualización optimista crea un objeto nuevo, y
   * R2 conserva el mismo objeto solo si el pedido no cambió. Por eso la identidad del
   * pedido invalida la entrada. Lo que además depende de otras señales (clientas,
   * rutas, embarques) vive en un computed que se recrea cuando esas señales cambian.
   */
  private readonly orderAmountsCache = new WeakMap<Order, { netAmount: number; balanceDue: number }>();
  private readonly updatedDateKeyCache = new WeakMap<Order, string | null>();
  private readonly intentFlagsCache = new WeakMap<Order, { day: string; flags: Record<IntentFilter, boolean> }>();
  private readonly tableDateShortCache = new Map<string, string>();
  private readonly customerNameById = computed(() => {
    const map = new Map<string, string>();
    for (const row of this.customers.customers()) {
      // Primera coincidencia, como CustomersService.getById().
      if (map.has(row.customer_id)) continue;
      map.set(row.customer_id, [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || "Cliente sin nombre");
    }
    return map;
  });
  private readonly routeNameById = computed(() => {
    const map = new Map<string, string>();
    for (const route of this.routes.routes()) {
      if (!map.has(route.route_id)) map.set(route.route_id, route.name);
    }
    return map;
  });
  /** Embarque activo más antiguo de cada pedido (mismo criterio que antes: orden estable por `created_at`). */
  private readonly activeShipmentByOrder = computed(() => {
    const map = new Map<string, Shipment>();
    const sorted = [...this.shipments.activeShipments()].sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const shipment of sorted) {
      for (const item of shipment.items || []) {
        if (item.order_id && !map.has(item.order_id)) map.set(item.order_id, shipment);
      }
    }
    return map;
  });
  private readonly statusPillsCache = computed(() => {
    this.activeShipmentByOrder();
    return new WeakMap<Order, TableStatusPill[]>();
  });
  private readonly searchTextCache = computed(() => {
    this.customerNameById();
    return new WeakMap<Order, { normalized: string; compact: string }>();
  });

  /**
   * R4: virtualización de presentación. Solo cambia qué filas y tarjetas se montan;
   * filtros, contadores, selección, exportaciones y acciones usan las listas completas
   * (`tableRows()`, `filtered()`, `tableSelectedRows()`).
   */
  readonly tableVirtual = new VirtualGridController({ estimate: 72, overscanPx: 960, initialCount: 30 });
  readonly cardsVirtual = new VirtualGridController({ estimate: 280, overscanPx: 1200, initialCount: 12 });
  private readonly tableScrollEl = viewChild<ElementRef<HTMLElement>>("tableScroll");
  private readonly tableBodyEl = viewChild<ElementRef<HTMLElement>>("tableBody");
  private readonly cardsGridEl = viewChild<ElementRef<HTMLElement>>("cardsGrid");
  /** Filtros, búsqueda, orden y negocio: si cambian, la lista vuelve al inicio. Un snapshot no los cambia. */
  private readonly tableListKey = computed(() => JSON.stringify([
    this.search(), this.routeFilter(), this.tableDateFrom(), this.tableDateTo(), this.tableRouteSelections(),
    this.tableStatusSelections(), this.tableSortCol(), this.tableSortDir(), this.businessScope.activeBusinessIds(),
    this.includeClosed(),
  ]));
  private readonly cardsListKey = computed(() => JSON.stringify([
    this.search(), this.intentFilter(), this.routeFilter(), this.businessScope.activeBusinessIds(),
    this.includeClosed(),
  ]));
  private lastTableListKey: string | null = null;
  private lastCardsListKey: string | null = null;
  /** Ancho máximo visto por columna de la tabla y ancho del contenedor en que se midió. */
  private tableColumnWidths: number[] = [];
  private tableColumnsContainerWidth = 0;
  private columnsFrame = 0;

  constructor() {
    // R4: la lista completa alimenta la virtualización solo en la vista activa (los computed siguen perezosos).
    effect(() => {
      if (this.viewMode() !== "table") {
        this.lastTableListKey = null;
        return;
      }
      const ids = this.tableRows().map((order) => order.order_id);
      const key = this.tableListKey();
      const change: VirtualListChange = this.lastTableListKey !== null && this.lastTableListKey !== key ? "reset" : "keep";
      this.lastTableListKey = key;
      untracked(() => this.tableVirtual.setItems(ids, change));
    });
    effect(() => {
      if (this.viewMode() !== "cards") {
        this.lastCardsListKey = null;
        return;
      }
      const ids = this.filtered().map((order) => order.order_id);
      const key = this.cardsListKey();
      const change: VirtualListChange = this.lastCardsListKey !== null && this.lastCardsListKey !== key ? "reset" : "keep";
      this.lastCardsListKey = key;
      untracked(() => this.cardsVirtual.setItems(ids, change));
    });
    effect((onCleanup) => {
      const scroller = this.tableScrollEl()?.nativeElement;
      const body = this.tableBodyEl()?.nativeElement;
      if (!scroller || !body) return;
      // El encabezado es sticky dentro del contenedor: las filas visibles empiezan debajo de él.
      this.tableVirtual.bind(body, scroller, () => scroller.querySelector("thead")?.getBoundingClientRect().height ?? 0);
      onCleanup(() => this.tableVirtual.unbind());
    });
    effect((onCleanup) => {
      const grid = this.cardsGridEl()?.nativeElement;
      if (!grid) return;
      this.cardsVirtual.bind(grid);
      onCleanup(() => this.cardsVirtual.unbind());
    });
    afterEveryRender(() => {
      this.tableVirtual.afterRender();
      this.cardsVirtual.afterRender();
      this.recordListMetrics();
      // En el frame siguiente, junto con la medición de filas: así comparten un solo layout de la tabla.
      if (!this.columnsFrame && typeof requestAnimationFrame !== "undefined") {
        this.columnsFrame = requestAnimationFrame(() => {
          this.columnsFrame = 0;
          this.stabilizeTableColumns();
        });
      }
    });

    effect(() => {
      if (!this.uiStateHydrated()) return;
      this.saveUiStateSnapshot(this.captureUiStateSnapshot());
    });
    effect(() => {
      if (this.viewMode() !== "table" && this.tableSelectionMode()) {
        this.disableTableSelectionMode();
      }
    });
    effect(() => {
      const route = this.routeFilter();
      if (route === "todos") return;
      if (this.tableRouteSelections() !== null) {
        this.tableRouteSelections.set(null);
      }
      if (this.tableMenuOpen() === "route") {
        this.tableMenuOpen.set(null);
        this.tableMenuPosition.set(null);
      }
    });
    effect(
      () => {
        const writeBusiness = this.businessScope.writeBusinessId();
        const scope = this.businessScope.scope();
        const current = this.newBusinessId();
        if (scope !== "both" || !this.businessScope.canAccessBusiness(current)) {
          this.newBusinessId.set(writeBusiness);
        }
      },
      { allowSignalWrites: true },
    );
  }

  list = computed(() => this.orders.list());
  /** Pedidos realmente cerrados del alcance actual (para el aviso del filtro). */
  readonly closedOrdersCount = computed(() => this.list().reduce((count, order) => count + (isTrulyClosed(order) ? 1 : 0), 0));
  /** Base de contadores, tarjetas, tabla, selección y exportaciones: respeta el filtro de cerrados. */
  readonly scopedList = computed(() => {
    const rows = this.list();
    if (this.includeClosed()) return rows;
    return rows.filter((order) => !isTrulyClosed(order));
  });
  intentCounts = computed(() => {
    const term = this.normalizeSearchTerm(this.search());
    const route = this.routeFilter();
    const counts: Record<IntentFilter, number> = {
      hoy: 0,
      por_confirmar: 0,
      en_transito: 0,
      en_empaque: 0,
      listos_ruta: 0,
      en_ruta: 0,
      con_incidencias: 0,
      cobranza_pendiente: 0,
      cerrados: 0,
    };

    const day = this.toDateInputValue(new Date());
    for (const order of this.scopedList()) {
      if (route !== "todos" && order.route_id !== route) continue;
      if (!this.matchesSearchTerm(order, term)) continue;

      const flags = this.orderIntentFlags(order, day);
      for (const intent of this.intentsForCount) {
        if (flags[intent]) counts[intent] += 1;
      }
    }

    return counts;
  });

  filtered = computed(() => {
    const term = this.normalizeSearchTerm(this.search());
    const intent = this.intentFilter();
    const route = this.routeFilter();
    const day = this.toDateInputValue(new Date());

    return this.scopedList()
      .filter((order) => {
        if (!this.matchesIntentForDay(order, intent, day)) return false;
        if (route !== "todos" && order.route_id !== route) return false;
        return this.matchesSearchTerm(order, term);
      })
      .sort((a, b) => (a.updated_at > b.updated_at ? -1 : 1));
  });
  private filteredById = computed(() => {
    const map = new Map<string, Order>();
    for (const order of this.filtered()) {
      map.set(order.order_id, order);
    }
    return map;
  });

  private tableBaseRows = computed(() => {
    const from = this.tableDateFrom();
    const to = this.tableDateTo();
    const term = this.normalizeSearchTerm(this.search());
    const route = this.routeFilter();

    return this.scopedList().filter((order) => {
      if (route !== "todos" && order.route_id !== route) return false;
      if (!this.matchesSearchTerm(order, term)) return false;
      const updatedDate = this.updatedDateKey(order);
      if ((from || to) && !updatedDate) return false;
      if (from && updatedDate && updatedDate < from) return false;
      if (to && updatedDate && updatedDate > to) return false;
      return true;
    });
  });

  tableRouteMenuOptions = computed<TableMenuOption[]>(() => {
    const rows = this.applyStatusColumnFilter(this.tableBaseRows());
    const map = new Map<string, TableMenuOption>();
    for (const order of rows) {
      const value = this.tableRouteFilterKey(order.route_id);
      const found = map.get(value);
      if (found) {
        found.count += 1;
        continue;
      }
      map.set(value, { value, label: this.routeName(order.route_id), count: 1 });
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, "es-MX"));
  });

  tableStatusMenuOptions = computed<TableMenuOption[]>(() => {
    const rows = this.applyRouteColumnFilter(this.tableBaseRows());
    const map = new Map<string, TableMenuOption>();
    for (const order of rows) {
      const value = this.tableStatusFilterKey(order.status);
      const found = map.get(value);
      if (found) {
        found.count += 1;
        continue;
      }
      map.set(value, { value, label: this.tableStatusLabel(order.status), count: 1 });
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, "es-MX"));
  });

  tableRouteColumnFilterDisabled = computed(() => this.routeFilter() !== "todos");
  tableHasRouteFilter = computed(() => !this.tableRouteColumnFilterDisabled() && this.tableRouteSelections() !== null);
  tableHasStatusFilter = computed(() => this.tableStatusSelections() !== null);
  tableHasNonDefaultSort = computed(() => this.tableSortCol() !== "updated_at" || this.tableSortDir() !== "desc");
  tableHasPrimaryFilters = computed(() => {
    const search = this.search().trim();
    const route = this.routeFilter();
    return search.length > 0 || route !== "todos";
  });
  tableHasAnyFilters = computed(() =>
    this.tableHasPrimaryFilters()
    || !!this.tableDateFrom()
    || !!this.tableDateTo()
    || this.tableHasRouteFilter()
    || this.tableHasStatusFilter()
    || this.tableHasNonDefaultSort()
  );

  private tableRowsFiltered = computed(() => {
    let rows = this.tableBaseRows();
    rows = this.applyRouteColumnFilter(rows);
    rows = this.applyStatusColumnFilter(rows);
    return rows;
  });

  /** Filas de la vista tabla: aplica filtros de columna y ordenamiento */
  tableRows = computed(() => {
    const col = this.tableSortCol();
    const dir = this.tableSortDir();
    const rows = [...this.tableRowsFiltered()];

    return rows.sort((a, b) => {
      let va: string | number = "";
      let vb: string | number = "";
      switch (col) {
        case "updated_at":
          va = this.lastItemAddedAt(a) ?? "";
          vb = this.lastItemAddedAt(b) ?? "";
          if (!va || !vb) return Number(!va) - Number(!vb);
          break;
        case "created_at":
          va = a.created_at || "";
          vb = b.created_at || "";
          break;
        case "status":
          va = a.status || "";
          vb = b.status || "";
          break;
        case "customer":
          va = this.customerName(a.customer_id);
          vb = this.customerName(b.customer_id);
          break;
        case "route":
          va = this.routeName(a.route_id);
          vb = this.routeName(b.route_id);
          break;
        case "items":
          va = (a.items || []).length;
          vb = (b.items || []).length;
          break;
        case "total":
          va = this.tableOrderClientTotal(a);
          vb = this.tableOrderClientTotal(b);
          break;
      }
      if (va < vb) return dir === "asc" ? -1 : 1;
      if (va > vb) return dir === "asc" ? 1 : -1;
      return 0;
    });
  });

  /**
   * R4: con `table-layout: auto` el ancho de cada columna depende de las filas montadas,
   * así que al desplazarse podían moverse. Cada columna conserva el mayor ancho visto
   * (solo crece) mientras el contenedor mantenga su ancho; si cambia, se vuelve a medir.
   */
  private stabilizeTableColumns(): void {
    const scroller = this.tableScrollEl()?.nativeElement;
    if (!scroller) return;
    const headers = Array.from(scroller.querySelectorAll<HTMLElement>(".orders-table thead th"));
    const containerWidth = scroller.clientWidth;
    if (Math.abs(containerWidth - this.tableColumnsContainerWidth) > 1) {
      this.tableColumnsContainerWidth = containerWidth;
      this.tableColumnWidths = [];
      for (const header of headers) header.style.minWidth = "";
    }
    headers.forEach((header, index) => {
      const width = Math.ceil(header.getBoundingClientRect().width);
      if (width > (this.tableColumnWidths[index] ?? 0)) {
        this.tableColumnWidths[index] = width;
        header.style.minWidth = `${width}px`;
      }
    });
  }

  /** Filas montadas de la tabla (R4). `tableRows()` sigue siendo la lista completa. */
  tableVisibleRows = computed(() => {
    const range = this.tableVirtual.range();
    return this.tableRows().slice(range.start, range.end);
  });

  /** Tarjetas montadas (R4). `filtered()` sigue siendo la lista completa. */
  cardsVisible = computed(() => {
    const range = this.cardsVirtual.range();
    return this.filtered().slice(range.start, range.end);
  });

  tableRangeCompactSummary = computed(() => {
    const from = this.tableDateFrom();
    const to = this.tableDateTo();
    if (!from && !to) return "";
    if (from && to) return `${this.formatTableDateCompact(from)} -> ${this.formatTableDateCompact(to)}`;
    if (from) return `desde ${this.formatTableDateCompact(from)}`;
    return `hasta ${this.formatTableDateCompact(to)}`;
  });

  tableSelectedRows = computed(() => {
    const selected = this.tableSelected();
    return this.tableRows().filter((order) => !!selected[order.order_id]);
  });

  tableSelectedCount = computed(() => this.tableSelectedRows().length);

  tableAllVisibleSelected = computed(() => {
    const rows = this.tableRows();
    if (rows.length === 0) return false;
    const selected = this.tableSelected();
    return rows.every((order) => !!selected[order.order_id]);
  });

  tableMarkPaidEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => canMarkOrderAsPaidFromTable(order))
  );

  tableMarkDeliveredEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => this.canMarkDeliveredFromBulk(order))
  );

  tableMarkReceivedEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => this.canMarkAsReceivedFromBulk(order))
  );

  tableMarkReadyForRouteEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => this.canMarkAsReadyForRouteFromBulk(order))
  );

  tableAssignRunEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => this.canAssignRunFromBulk(order))
  );

  bulkAssignRunRoutes = computed(() => {
    const map = new Map<string, { routeName: string; count: number }>();
    for (const order of this.tableAssignRunEligibleRows()) {
      const routeId = order.route_id || "";
      const current = map.get(routeId);
      if (current) current.count += 1;
      else map.set(routeId, { routeName: this.routeName(order.route_id), count: 1 });
    }
    return [...map.values()].sort((a, b) => a.routeName.localeCompare(b.routeName, "es-MX"));
  });
  activeShipmentOrderIds = computed(() => {
    const ids = new Set<string>();
    for (const shipment of this.shipments.activeShipments()) {
      for (const item of shipment.items || []) {
        if (item.order_id) ids.add(item.order_id);
      }
    }
    return ids;
  });
  tableShipmentEligibleRows = computed(() =>
    this.tableSelectedRows().filter((order) => this.canCreateShipmentForOrder(order))
  );
  tableShipmentBlockedRows = computed(() =>
    this.tableSelectedRows().filter((order) => !this.canCreateShipmentForOrder(order))
  );
  tableShipmentRouteCount = computed(() => {
    const routes = new Set(this.tableShipmentEligibleRows().map((order) => order.route_id || "sin_ruta"));
    return routes.size;
  });
  tableShipmentSaleTotal = computed(() =>
    this.tableShipmentEligibleRows().reduce((sum, order) => sum + this.orderAmounts(order).netAmount, 0)
  );
  tableShipmentBalanceDue = computed(() =>
    this.tableShipmentEligibleRows().reduce((sum, order) => sum + this.orderAmounts(order).balanceDue, 0)
  );
  bitacoraRouteOptions = computed<TableMenuOption[]>(() => {
    const map = new Map<string, TableMenuOption>();
    for (const order of this.tableRowsFiltered()) {
      const value = this.tableRouteFilterKey(order.route_id);
      const found = map.get(value);
      if (found) {
        found.count += 1;
      } else {
        map.set(value, { value, label: this.routeName(order.route_id), count: 1 });
      }
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, "es-MX"));
  });
  bitacoraSelectionRouteCount = computed(() => {
    const selected = this.tableSelectedRows();
    const routes = new Set(selected.map((order) => this.tableRouteFilterKey(order.route_id)));
    return routes.size;
  });
  bitacoraCanCreate = computed(() => {
    if (this.tableSelectionMode()) return this.tableSelectedCount() > 0;
    const selectedRoutes = new Set(this.bitacoraRouteSelections());
    if (selectedRoutes.size === 0) return false;
    return this.tableRowsFiltered().some((order) => selectedRoutes.has(this.tableRouteFilterKey(order.route_id)));
  });

  toggleTableSort(col: TableSortColumn): void {
    if (this.tableSortCol() === col) {
      this.tableSortDir.update(d => d === "asc" ? "desc" : "asc");
    } else {
      this.tableSortCol.set(col);
      this.tableSortDir.set("desc");
    }
  }

  setTableSortFromMenu(col: TableMenuColumn, dir: "asc" | "desc", event?: Event): void {
    event?.stopPropagation();
    this.tableSortCol.set(col);
    this.tableSortDir.set(dir);
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
  }

  toggleTableColumnMenu(col: TableMenuColumn, event?: Event): void {
    event?.stopPropagation();
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    if (this.tableMenuOpen() === col) {
      this.tableMenuOpen.set(null);
      this.tableMenuPosition.set(null);
      return;
    }
    this.tableMenuOpen.set(col);
    this.tableMenuPosition.set(this.computeTableMenuPosition(event));
  }

  isTableColumnMenuOpen(col: TableMenuColumn): boolean {
    return this.tableMenuOpen() === col;
  }

  isTableRouteOptionChecked(value: string): boolean {
    const selected = this.tableRouteSelections();
    if (selected === null) return true;
    return selected.includes(value);
  }

  isTableStatusOptionChecked(value: string): boolean {
    const selected = this.tableStatusSelections();
    if (selected === null) return true;
    return selected.includes(value);
  }

  toggleTableRouteOption(value: string, checked: boolean): void {
    if (this.tableRouteColumnFilterDisabled()) return;
    const options = this.tableRouteMenuOptions().map((option) => option.value);
    this.tableRouteSelections.update((selected) => this.updateColumnSelection(selected, options, value, checked));
  }

  toggleTableStatusOption(value: string, checked: boolean): void {
    const options = this.tableStatusMenuOptions().map((option) => option.value);
    this.tableStatusSelections.update((selected) => this.updateColumnSelection(selected, options, value, checked));
  }

  clearTableRouteColumnFilter(event?: Event): void {
    event?.stopPropagation();
    if (this.tableRouteColumnFilterDisabled()) return;
    this.tableRouteSelections.set(null);
  }

  clearTableStatusColumnFilter(event?: Event): void {
    event?.stopPropagation();
    this.tableStatusSelections.set(null);
  }

  @HostListener("document:keydown.escape")
  onTableMenuEscape(): void {
    if (this.bulkDeliveryConfirmOpen()) {
      this.closeBulkDeliveryConfirm();
      return;
    }
    if (this.bulkShipmentOpen()) {
      this.closeBulkShipmentConfig();
      return;
    }
    if (this.bitacoraConfigOpen()) {
      this.closeBitacoraConfig();
      return;
    }
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
  }

  @HostListener("document:click", ["$event"])
  onTableMenuOutsideClick(event: MouseEvent): void {
    if (!this.tableMenuOpen() && !this.tableBulkMenuOpen()) return;
    const target = event.target as HTMLElement | null;
    if (!target) {
      this.tableMenuOpen.set(null);
      this.tableMenuPosition.set(null);
      this.tableBulkMenuOpen.set(false);
      this.tableBulkMenuPosition.set(null);
      return;
    }
    if (
      target.closest(".th-menu-trigger")
      || target.closest(".th-menu-dropdown")
      || target.closest(".tfilter-bulk-trigger")
      || target.closest(".table-bulk-menu")
      || target.closest(".th-select-trigger")
    ) {
      return;
    }
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
  }

  @HostListener("window:resize")
  onWindowResizeCloseTableMenu(): void {
    if (!this.tableMenuOpen() && !this.tableBulkMenuOpen()) return;
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
  }

  applyTableRangePreset(preset: TableRangePreset): void {
    const today = new Date();
    const to = this.toDateInputValue(today);
    let from = to;
    if (preset === "last7") {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      from = this.toDateInputValue(start);
    } else if (preset === "last30") {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      from = this.toDateInputValue(start);
    }
    this.tableDateFrom.set(from);
    this.tableDateTo.set(to);
  }

  isTableRangePresetActive(preset: TableRangePreset): boolean {
    const from = this.tableDateFrom();
    const to = this.tableDateTo();
    if (!from || !to) return false;
    const today = new Date();
    const expectedTo = this.toDateInputValue(today);
    let expectedFrom = expectedTo;
    if (preset === "last7") {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      expectedFrom = this.toDateInputValue(start);
    } else if (preset === "last30") {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      expectedFrom = this.toDateInputValue(start);
    }
    return from === expectedFrom && to === expectedTo;
  }

  clearTableRange(): void {
    this.tableDateFrom.set("");
    this.tableDateTo.set("");
  }

  clearTableFilters(): void {
    this.search.set("");
    this.routeFilter.set("todos");
    this.clearTableRange();
    this.tableRouteSelections.set(null);
    this.tableStatusSelections.set(null);
    this.tableSortCol.set("updated_at");
    this.tableSortDir.set("desc");
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    this.disableTableSelectionMode();
  }

  toggleTableSelectionMode(event?: Event): void {
    event?.stopPropagation();
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    if (this.tableSelectionMode()) {
      this.disableTableSelectionMode();
      return;
    }
    this.tableSelectionMode.set(true);
    this.tableSelected.set({});
  }

  disableTableSelectionMode(): void {
    this.tableSelectionMode.set(false);
    this.tableSelected.set({});
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
  }

  onTableRowActivate(order: Order, event?: Event): void {
    if (!this.tableSelectionMode()) {
      this.open(order.order_id);
      return;
    }
    event?.preventDefault();
    event?.stopPropagation();
    const selected = !!this.tableSelected()[order.order_id];
    this.toggleTableRowSelection(order.order_id, !selected);
  }

  onTableSelectionCheckboxClick(event: Event): void {
    event.stopPropagation();
  }

  toggleTableRowSelection(orderId: string, checked: boolean): void {
    this.tableSelected.update((current) => {
      const next = { ...current };
      if (checked) {
        next[orderId] = true;
      } else {
        delete next[orderId];
      }
      return next;
    });
  }

  toggleTableSelectAllVisible(checked: boolean, event?: Event): void {
    event?.stopPropagation();
    const ids = this.visibleTableRowIds();
    this.tableSelected.update((current) => {
      const next = { ...current };
      for (const id of ids) {
        if (checked) next[id] = true;
        else delete next[id];
      }
      return next;
    });
  }

  toggleTableBulkMenu(event?: Event): void {
    event?.stopPropagation();
    this.tableMenuOpen.set(null);
    this.tableMenuPosition.set(null);
    if (this.tableBulkMenuOpen()) {
      this.tableBulkMenuOpen.set(false);
      this.tableBulkMenuPosition.set(null);
      return;
    }
    this.tableBulkMenuOpen.set(true);
    this.tableBulkMenuPosition.set(this.computeTableBulkMenuPosition(event));
  }

  closeTableBulkResult(event?: Event): void {
    event?.stopPropagation();
    if (this.tableBulkActionLoading() || this.tableBulkDownloading()) return;
    this.tableBulkResultVisible.set(false);
    this.tableBulkProgressVisible.set(false);
    this.tableBulkDetailsOpen.set(false);
    this.tableBulkTrigger()?.nativeElement.focus();
  }

  private readonly tableBulkTrigger = viewChild<ElementRef<HTMLButtonElement>>("tableBulkTrigger");

  selectTableBulkFailures(): void {
    if (this.tableBulkActionLoading()) return;
    this.tableSelectionMode.set(true);
    this.tableSelected.set(Object.fromEntries(this.tableBulkFailedOrderIds().map((id) => [id, true])));
  }

  async downloadTableBulkFiles(): Promise<void> {
    if (this.tableBulkActionLoading() || this.tableBulkDownloading() || !this.tableBulkFiles().length) return;
    this.tableBulkDownloading.set(true);
    this.tableBulkDownloadMessage.set("Preparando descarga…");
    try {
      await this.downloadSalesNotesBundle(this.tableBulkFiles(), this.tableBulkZipLabel, (message) => this.tableBulkDownloadMessage.set(message));
      if (this.tableBulkDownloadMessage() === "Preparando descarga…") this.tableBulkDownloadMessage.set("Descarga solicitada. Revisa las descargas del navegador.");
    } catch {
      this.tableBulkDownloadMessage.set("No se pudo preparar la descarga. Los archivos siguen disponibles para reintentar.");
    } finally {
      this.tableBulkDownloading.set(false);
    }
  }

  openBitacoraConfig(event?: Event): void {
    event?.stopPropagation();
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    this.bitacoraConfigError.set(null);

    this.bitacoraIncludeProductCount.set(true);
    this.bitacoraIncludeProductDetail.set(false);
    this.bitacoraIncludeProductPrices.set(false);
    this.bitacoraIncludeCustomerContact.set(false);

    if (!this.tableSelectionMode()) {
      const defaults = this.bitacoraRouteOptions().map((option) => option.value);
      this.bitacoraRouteSelections.set(defaults);
    } else {
      this.bitacoraRouteSelections.set([]);
    }

    this.bitacoraConfigOpen.set(true);
  }

  closeBitacoraConfig(event?: Event): void {
    event?.stopPropagation();
    this.bitacoraConfigOpen.set(false);
    this.bitacoraConfigError.set(null);
  }

  onBitacoraProductCountToggle(checked: boolean): void {
    this.bitacoraIncludeProductCount.set(checked);
    if (!checked) {
      this.bitacoraIncludeProductDetail.set(false);
      this.bitacoraIncludeProductPrices.set(false);
    }
  }

  onBitacoraProductDetailToggle(checked: boolean): void {
    this.bitacoraIncludeProductDetail.set(checked);
    if (checked) {
      this.bitacoraIncludeProductCount.set(true);
      return;
    }
    this.bitacoraIncludeProductPrices.set(false);
  }

  onBitacoraProductPricesToggle(checked: boolean): void {
    this.bitacoraIncludeProductPrices.set(checked);
    if (!checked) return;
    this.bitacoraIncludeProductCount.set(true);
    this.bitacoraIncludeProductDetail.set(true);
  }

  isBitacoraRouteSelected(value: string): boolean {
    return this.bitacoraRouteSelections().includes(value);
  }

  toggleBitacoraRouteSelection(value: string, checked: boolean): void {
    this.bitacoraRouteSelections.update((current) => {
      if (checked) {
        if (current.includes(value)) return current;
        return [...current, value];
      }
      return current.filter((id) => id !== value);
    });
  }

  bitacoraSelectionSummaryText(): string {
    const clients = this.tableSelectedCount();
    const routes = this.bitacoraSelectionRouteCount();
    return `Se creara una bitacora para ${this.tableBulkCountLabel(clients, "clienta", "clientas")} en ${this.tableBulkCountLabel(routes, "ruta", "rutas")}.`;
  }

  async confirmBitacoraConfig(event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.tableBulkActionLoading() || this.tableBulkDownloading()) return;
    this.bitacoraConfigError.set(null);

    const orders = this.resolveBitacoraTargetOrders();
    if (orders.length === 0) {
      this.bitacoraConfigError.set("No hay pedidos para generar bitacora con la configuracion actual.");
      return;
    }

    const config: BitacoraConfig = {
      includeProductCount: this.bitacoraIncludeProductCount(),
      includeProductDetail: this.bitacoraIncludeProductDetail(),
      includeProductPrices: this.bitacoraIncludeProductPrices(),
      includeCustomerContact: this.bitacoraIncludeCustomerContact(),
    };

    this.bitacoraConfigOpen.set(false);
    this.tableBulkActionLoading.set(true);
    this.tableBulkResultVisible.set(false);
    this.tableBulkResultText.set("");

    let generated = 0;
    let failed = 0;
    let routes = 0;

    try {
      const result = await this.generateRouteBitacoraPdfs(orders, config);
      generated = result.generated;
      failed = result.failed;
      routes = result.routes;
    } catch (error: unknown) {
      this.tableBulkError.set(this.tableBulkFailureReason(error, "No se pudieron preparar las bitácoras."));
    } finally {
      this.tableBulkActionLoading.set(false);
      this.finishTableBulkProgress();
      if (generated > 0 && this.tableSelectionMode()) {
        this.tableSelected.set(Object.fromEntries(this.tableBulkFailedOrderIds().map((id) => [id, true])));
      }
    }

    const generatedLabel = `${generated} PDF${generated === 1 ? "" : "s"} creados`;
    const routesLabel = this.tableBulkCountLabel(routes, "ruta", "rutas");
    const errorLabel = failed > 0 ? ` | ${this.tableBulkCountLabel(failed, "ruta con error", "rutas con error")}` : "";
    this.tableBulkResultText.set(`${generatedLabel} para ${routesLabel}${errorLabel}`);
    this.tableBulkResultVisible.set(true);
    this.bulkNotesMessage.set(null);
  }

  private resolveBitacoraTargetOrders(): Order[] {
    if (this.tableSelectionMode()) return this.tableSelectedRows();
    const selectedRoutes = new Set(this.bitacoraRouteSelections());
    if (selectedRoutes.size === 0) return [];
    return this.tableRowsFiltered().filter((order) => selectedRoutes.has(this.tableRouteFilterKey(order.route_id)));
  }

  canApplyTableBulkAction(action: TableBulkAction): boolean {
    if (this.tableBulkActionLoading() || this.tableBulkDownloading()) return false;
    if (action === "create_bitacora") {
      if (this.tableSelectionMode()) return this.tableSelectedCount() > 0;
      return this.bitacoraRouteOptions().length > 0;
    }
    if (!this.tableSelectionMode()) {
      return false;
    }
    if (action === "create_nota") {
      return this.tableSelectedCount() > 0;
    }
    if (action === "create_embarque") {
      return this.tableShipmentEligibleRows().length > 0;
    }
    if (action === "mark_pagado") {
      return this.tableMarkPaidEligibleRows().length > 0;
    }
    if (action === "mark_entregado") {
      return this.tableMarkDeliveredEligibleRows().length > 0;
    }
    if (action === "mark_listo_ruta") {
      return this.tableMarkReadyForRouteEligibleRows().length > 0;
    }
    if (action === "assign_run") {
      return this.tableAssignRunEligibleRows().length > 0;
    }
    return this.tableMarkReceivedEligibleRows().length > 0;
  }

  async applyTableBulkAction(action: TableBulkAction, event?: Event, deliveryConfirmed = false): Promise<void> {
    event?.stopPropagation();
    if (!this.canApplyTableBulkAction(action)) return;
    if (action === "create_bitacora") {
      this.openBitacoraConfig(event);
      return;
    }
    if (action === "create_embarque") {
      this.openBulkShipmentConfig(event);
      return;
    }
    if (action === "mark_entregado" && !deliveryConfirmed) {
      this.openBulkDeliveryConfirm(event);
      return;
    }
    if (action === "assign_run" && !deliveryConfirmed) {
      this.openBulkAssignRun(event);
      return;
    }

    const selectedRows = this.tableSelectedRows();
    if (selectedRows.length === 0) return;

    this.tableBulkActionLoading.set(true);
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    let collectionReminders = 0;
    const generatedNoteFiles: SalesNoteFile[] = [];
    this.startTableBulkProgress(action === "create_nota" ? "Creando notas" : `${this.tableBulkActionLabel(action)}…`, selectedRows.length);

    try {
      if (action === "create_nota") {
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          try {
            const rows = this.salesNoteRows(order);
            if (rows.length === 0) {
              skipped += 1;
              this.recordTableBulkOrder(order, "skipped", "Sin productos para generar una nota.");
              continue;
            }
            const blob = await this.buildSalesNoteImage(order, rows);
            generatedNoteFiles.push({
              fileName: `nota-${order.order_id}-${Date.now()}.png`,
              blob,
            });
            await this.orders.logEvent(
              order.order_id,
              "SALES_NOTE_GENERATED",
              "Nota de venta generada (seleccion de tabla)",
              {
                rows: rows.length,
                total: rows.reduce((sum, row) => sum + row.lineTotal, 0),
                mode: "table_bulk_selection",
              }
            ).catch(() => null);
            if (await this.createCollectionReminderFromNote(order, "table_bulk_selection")) {
              collectionReminders += 1;
            }
            updated += 1;
            this.recordTableBulkOrder(order, "success");
            await this.sleep(120);
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
        this.tableBulkFiles.set(generatedNoteFiles);
        if (generatedNoteFiles.length) this.tableBulkCurrentItem.set(generatedNoteFiles.length > 1 ? `Comprimiendo ${generatedNoteFiles.length} notas…` : "Preparando descarga…");
        await this.downloadSalesNotesBundle(generatedNoteFiles, "notas-tabla", (message) => this.tableBulkDownloadMessage.set(message));
      } else if (action === "mark_entregado") {
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          if (!this.canMarkDeliveredFromBulk(order)) {
            skipped += 1;
            this.recordTableBulkOrder(order, "skipped", "El pedido no cumple los requisitos para marcarlo como entregado.");
            continue;
          }
          try {
            await this.orders.markOrderDelivered(order.order_id);
            updated += 1;
            this.recordTableBulkOrder(order, "success");
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
      } else if (action === "mark_pagado") {
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          if (!canMarkOrderAsPaidFromTable(order)) {
            skipped += 1;
            this.recordTableBulkOrder(order, "skipped", "El pedido no cumple los requisitos para marcarlo como pagado.");
            continue;
          }
          try {
            const total = this.tableOrderClientTotal(order);
            if (total > 0) {
              await this.orders.closeWithPayment(order.order_id, Math.max(0, total - Number(order.totals?.paid_amount || 0)), total);
            } else {
              // Cobro resuelto no es entrega (RC-01): solo se escribe `pagado` si ya se entregó.
              if (isAtOrAfterDelivery(order)) await this.orders.updateStatus(order.order_id, "pagado");
              await this.orders.updateCollectionState(order.order_id, {
                collection_status: "paid",
                collection_reminder_at: null,
                collection_note: "Cobro resuelto al marcar pagado desde tabla.",
              }).catch(() => null);
            }
            await this.followups.completePaymentReminderForOrder(order.order_id).catch(() => null);
            await this.orders.logEvent(
              order.order_id,
              "PAYMENT_REGISTERED",
              "Marcado como pagado desde seleccion de tabla",
              { source: "pedidos_table_selection", total_amount: total }
            ).catch(() => null);
            updated += 1;
            this.recordTableBulkOrder(order, "success");
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
      } else if (action === "mark_recibido") {
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          if (!this.canMarkAsReceivedFromBulk(order)) {
            skipped += 1;
            this.recordTableBulkOrder(order, "skipped", "El estado actual del pedido no permite marcarlo como recibido.");
            continue;
          }
          try {
            await this.orders.updateStatus(order.order_id, "recibido_qa");
            await this.orders.logEvent(
              order.order_id,
              "ORDER_RECEIVED_MARKED",
              "Marcado como recibido desde seleccion de tabla",
              { source: "pedidos_table_selection", previous_status: order.status }
            ).catch(() => null);
            updated += 1;
            this.recordTableBulkOrder(order, "success");
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
      } else if (action === "mark_listo_ruta") {
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          if (!this.canMarkAsReadyForRouteFromBulk(order)) {
            skipped += 1;
            this.recordTableBulkOrder(order, "skipped", "El pedido no cumple los requisitos de empaque para salir a ruta.");
            continue;
          }
          try {
            const packagesCount = this.closedPackagesCount(order);
            await this.orders.markReadyForRoute(order.order_id, packagesCount);
            await this.orders.logEvent(
              order.order_id,
              "DISPATCH_READY",
              "Marcado listo para ruta desde seleccion de tabla",
              {
                source: "pedidos_table_selection",
                previous_status: order.status,
                packages_count: packagesCount,
              }
            ).catch(() => null);
            updated += 1;
            this.recordTableBulkOrder(order, "success");
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
      } else if (action === "assign_run") {
        const actor = this.currentRunActor();
        const scheduledDate = this.parseBulkAssignRunDate();
        // Una salida por ruta: tras crear la primera, el resto de esa ruta se agrega a la misma.
        const runIdByRoute = new Map<string, string>();
        for (const order of selectedRows) {
          this.tableBulkCurrentItem.set(`Procesando ${this.tableBulkOrderLabel(order)}`);
          if (!actor || !this.canAssignRunFromBulk(order)) {
            skipped += 1;
            this.recordTableBulkOrder(order, "skipped", "El pedido no tiene una ruta válida o no está disponible para esta salida.");
            continue;
          }
          const routeId = order.route_id || "";
          try {
            const runId = await this.routeRuns.acceptDispatchRequest({
              order: this.toDispatchOrderRow(order),
              routeName: this.routeName(order.route_id),
              customerName: this.customerName(order.customer_id),
              actor,
              scheduledDate,
              runId: runIdByRoute.get(routeId) || null,
            });
            runIdByRoute.set(routeId, runId);
            updated += 1;
            this.recordTableBulkOrder(order, "success");
          } catch (error: unknown) {
            failed += 1;
            this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "No se pudo completar la acción. Revisa el pedido antes de reintentar."));
          }
        }
      }
    } catch (error: unknown) {
      this.tableBulkError.set(this.tableBulkFailureReason(error, "La operación se interrumpió. Revisa el resultado antes de continuar."));
    } finally {
      this.tableBulkActionLoading.set(false);
      this.finishTableBulkProgress();
      if (updated > 0) {
        this.tableSelected.set(Object.fromEntries(this.tableBulkFailedOrderIds().map((id) => [id, true])));
      }
    }

    const actionLabel = this.tableBulkActionLabel(action);
    if (action === "create_nota") {
      const notesLabel = this.tableBulkCountLabel(updated, "nota creada", "notas creadas");
      const skippedLabel = this.tableBulkCountLabel(skipped, "omitida", "omitidas");
      const failedLabel = failed > 0
        ? `, ${this.tableBulkCountLabel(failed, "con error", "con errores")}`
        : "";
      const remindersLabel = collectionReminders > 0
        ? `, ${this.tableBulkCountLabel(collectionReminders, "recordatorio de cobro", "recordatorios de cobro")}`
        : "";
      this.tableBulkResultText.set(`${notesLabel}, ${skippedLabel}${failedLabel}${remindersLabel}`);
      this.tableBulkResultVisible.set(true);
      this.bulkNotesMessage.set(null);
      return;
    }

    const summary = [
      `${actionLabel}: ${this.tableBulkCountLabel(updated, "aplicado", "aplicados")}`,
      skipped > 0 ? this.tableBulkCountLabel(skipped, "omitido", "omitidos") : "",
      failed > 0 ? this.tableBulkCountLabel(failed, "con error", "con errores") : "",
    ].filter(Boolean).join(" | ");
    this.tableBulkResultText.set(summary);
    this.tableBulkResultVisible.set(true);
  }

  private updateColumnSelection(
    selected: string[] | null,
    options: string[],
    value: string,
    checked: boolean
  ): string[] | null {
    const available = [...new Set(options)];

    if (checked) {
      if (selected === null) return null;
      const next = [...new Set([...selected, value])];
      if (available.length > 0 && available.every((option) => next.includes(option))) return null;
      return next;
    }

    if (selected === null) {
      return available.filter((option) => option !== value);
    }

    return selected.filter((option) => option !== value);
  }

  private tableRouteFilterKey(routeId: string | null): string {
    return routeId || "sin_ruta";
  }

  private tableStatusFilterKey(status: string): string {
    return status || "sin_estado";
  }

  private computeTableMenuPosition(event?: Event): { left: number; top: number; width: number } {
    const margin = 8;
    const maxAllowedWidth = Math.max(180, window.innerWidth - (margin * 2));
    const menuWidth = Math.min(260, maxAllowedWidth);
    const trigger = this.resolveTableMenuTrigger(event);
    if (!trigger) {
      return {
        left: margin,
        top: 140,
        width: menuWidth,
      };
    }
    const rect = trigger.getBoundingClientRect();
    const centerLeft = rect.left + (rect.width / 2) - (menuWidth / 2);
    const left = Math.min(window.innerWidth - margin - menuWidth, Math.max(margin, centerLeft));
    const top = Math.max(76, rect.bottom + 6);
    return { left, top, width: menuWidth };
  }

  private resolveTableMenuTrigger(event?: Event): HTMLElement | null {
    if (!event) return null;
    const currentTarget = event.currentTarget;
    if (currentTarget instanceof HTMLElement) return currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return null;
    return target.closest(".th-menu-trigger");
  }

  private computeTableBulkMenuPosition(event?: Event): { left: number; top: number; width: number } {
    const margin = 8;
    const maxAllowedWidth = Math.max(190, window.innerWidth - (margin * 2));
    const menuWidth = Math.min(280, maxAllowedWidth);
    const trigger = this.resolveTableBulkMenuTrigger(event);
    if (!trigger) {
      return {
        left: Math.max(margin, window.innerWidth - menuWidth - margin),
        top: 140,
        width: menuWidth,
      };
    }
    const rect = trigger.getBoundingClientRect();
    const left = Math.min(window.innerWidth - margin - menuWidth, Math.max(margin, rect.right - menuWidth));
    const top = Math.max(76, rect.bottom + 6);
    return { left, top, width: menuWidth };
  }

  private resolveTableBulkMenuTrigger(event?: Event): HTMLElement | null {
    if (!event) return null;
    const currentTarget = event.currentTarget;
    if (currentTarget instanceof HTMLElement) return currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return null;
    return target.closest(".tfilter-bulk-trigger");
  }

  private visibleTableRowIds(): string[] {
    return this.tableRows().map((order) => order.order_id);
  }

  private canMarkAsReceivedFromBulk(order: Order): boolean {
    return !supplierReceiptBlocked(order) && ["borrador", "en_transito"].includes(order.status);
  }

  private canMarkDeliveredFromBulk(order: Order): boolean {
    if (!this.authz.canCap("cap.delivery.mark_delivered")) return false;
    if (order.delivery_status === "delivered" || order.current_holder_location === "customer") return false;
    return ["ready_for_route", "assigned_to_run", "en_ruta"].includes(order.status);
  }

  /** Listo para ruta, con ruta asignada y aun sin salida: lo mismo que Rutas ofrece como pendiente. */
  private canAssignRunFromBulk(order: Order): boolean {
    if (!this.authz.canCap("cap.dispatch.accept_request") || !this.authz.canCap("cap.runs.add_order")) return false;
    return order.status === "ready_for_route" && !order.route_run_id && Boolean(order.route_id) && order.route_id !== "sin_ruta";
  }

  private toDispatchOrderRow(order: Order): DispatchOrderRow {
    const financials = calculateOrderFinancials(order);
    return {
      order_id: order.order_id,
      business_id: normalizeBusinessId(order.business_id),
      customer_id: order.customer_id,
      route_id: order.route_id,
      status: String(order.status || ""),
      route_run_id: order.route_run_id || null,
      dispatch_request: {
        status: order.dispatch_request?.status || "none",
        requested_at: order.dispatch_request?.requested_at || null,
        requested_by: order.dispatch_request?.requested_by || null,
        note: order.dispatch_request?.note || null,
      },
      packing: {
        status: order.packing?.status || "in_progress",
        packages_count: Number(order.packing?.packages_count || this.closedPackagesCount(order)),
        completed_at: order.packing?.completed_at || null,
      },
      totals: {
        total_amount: Number(order.totals?.total_amount ?? financials.netAmount),
        paid_amount: Number(order.totals?.paid_amount ?? 0),
        balance_due: Number(order.totals?.balance_due ?? financials.balanceDue),
      },
      updated_at: order.updated_at || new Date().toISOString(),
    };
  }

  private currentRunActor(): { uid: string; name: string } | null {
    const user = this.authz.currentUserSig();
    if (!user) return null;
    return { uid: user.uid, name: user.displayName || user.email || "Usuario" };
  }

  private parseBulkAssignRunDate(): Date {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.bulkAssignRunDate());
    if (!match) return new Date();
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  private canMarkAsReadyForRouteFromBulk(order: Order): boolean {
    return this.isBulkDispatchStage(order.status) && this.canFinishPackingFromBulk(order);
  }

  private isBulkDispatchStage(status: string): boolean {
    return ["en_transito", "recibido_qa", "empaque"].includes(status);
  }

  private canFinishPackingFromBulk(order: Order): boolean {
    if (this.closedPackagesCount(order) <= 0) return false;
    if (this.openPackagesCountForBulk(order) > 0) return false;
    if (this.hasEmptyPackagesForBulk(order)) return false;
    if (this.unpackedPiecesForBulk(order) > 0) return false;
    return true;
  }

  private openPackagesCountForBulk(order: Order): number {
    return (order.packages || []).filter((pkg) => this.packageStatusForBulk(pkg) === "open").length;
  }

  private hasEmptyPackagesForBulk(order: Order): boolean {
    return (order.packages || []).some((pkg) => !this.packageHasItemsForBulk(pkg));
  }

  private unpackedPiecesForBulk(order: Order): number {
    const packedByItem = this.packedQtyByItemForBulk(order);
    return (order.items || [])
      .filter((item) => item.confirmation_state === "confirmed")
      .filter((item) => !["cancelado", "devuelto"].includes(item.state))
      .reduce((sum, item) => {
        const confirmed = this.itemConfirmedQty(item);
        const packed = packedByItem.get(item.item_id) || 0;
        return sum + Math.max(0, confirmed - packed);
      }, 0);
  }

  private packedQtyByItemForBulk(order: Order): Map<string, number> {
    const map = new Map<string, number>();
    for (const pkg of order.packages || []) {
      for (const entry of this.packageItemsForBulk(pkg)) {
        map.set(entry.orderItemId, (map.get(entry.orderItemId) || 0) + entry.qty);
      }
    }
    return map;
  }

  private packageHasItemsForBulk(pkg: Order["packages"][number]): boolean {
    return this.packageItemsForBulk(pkg).some((entry) => entry.qty > 0);
  }

  private packageStatusForBulk(pkg: Order["packages"][number]): "open" | "closed" {
    const status = String((pkg as any).status || "").toLowerCase();
    if (status === "open" || status === "closed") return status;
    const state = String((pkg as any).state || "").toLowerCase();
    if (state === "open") return "open";
    if (state === "closed" || state === "en_ruta" || state === "entregado" || state === "armado") return "closed";
    if ((pkg as any).closed_at) return "closed";
    return "closed";
  }

  private packageItemsForBulk(pkg: Order["packages"][number]): Array<{ orderItemId: string; qty: number }> {
    const raw = (pkg as any).items;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw
        .map((entry: any) => ({
          orderItemId: String(entry.orderItemId || entry.order_item_id || ""),
          qty: Math.max(0, Number(entry.qty || 0)),
        }))
        .filter((entry: { orderItemId: string; qty: number }) => entry.orderItemId && entry.qty > 0);
    }
    return Array.isArray(pkg.item_ids)
      ? pkg.item_ids.map((itemId) => ({ orderItemId: String(itemId || ""), qty: 1 }))
      : [];
  }

  private tableBulkActionLabel(action: TableBulkAction): string {
    switch (action) {
      case "create_bitacora":
        return "Crear bitacora";
      case "create_nota":
        return "Crear nota";
      case "create_embarque":
        return "Crear embarque";
      case "mark_pagado":
        return "Marcar como pagados";
      case "mark_entregado":
        return "Marcar como entregados";
      case "mark_recibido":
        return "Marcar como recibidos";
      case "mark_listo_ruta":
        return "Marcar como listos para ruta";
      case "assign_run":
        return "Agregar a salida";
      default:
        return "Accion";
    }
  }

  private tableBulkCountLabel(count: number, singular: string, plural: string): string {
    const safe = Math.max(0, Math.trunc(count));
    return `${safe} ${safe === 1 ? singular : plural}`;
  }

  private applyRouteColumnFilter(rows: Order[]): Order[] {
    if (this.tableRouteColumnFilterDisabled()) return rows;
    const selected = this.tableRouteSelections();
    if (selected === null) return rows;
    if (selected.length === 0) return [];
    const allowed = new Set(selected);
    return rows.filter((order) => allowed.has(this.tableRouteFilterKey(order.route_id)));
  }

  private applyStatusColumnFilter(rows: Order[]): Order[] {
    const selected = this.tableStatusSelections();
    if (selected === null) return rows;
    if (selected.length === 0) return [];
    const allowed = new Set(selected);
    return rows.filter((order) => allowed.has(this.tableStatusFilterKey(order.status)));
  }

  openTableDatePicker(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "date") return;
    this.tryOpenDatePicker(target);
  }

  tableStatusLabel(status: string): string {
    const map: Record<string, string> = {
      borrador: "Capturando pedido",
      confirmando_proveedor: "Confirmando",
      supplier_processing: "En transito",
      en_transito: "En transito",
      en_empaque: "Empaque",
      recibido_qa: "Empaque",
      packing: "Empaque",
      empaque: "Empaque",
      ready_for_route: "Listo ruta",
      assigned_to_run: "Asignado",
      in_transit: "En ruta",
      en_ruta: "En ruta",
      pago_pendiente: "Pago pend.",
      pagado_parcial: "Pago parcial",
      pagado: "Pagado",
      entregado: "Entregado",
      cancelado: "Cancelado",
      devuelto: "Devuelto",
      closed: "Cerrado",
    };
    return map[status] ?? status;
  }

  tableStatusClass(status: string): string {
    const map: Record<string, string> = {
      borrador: "trow-status--draft",
      supplier_processing: "trow-status--transit",
      inbound_in_transit: "trow-status--transit",
      en_transito: "trow-status--transit",
      en_empaque: "trow-status--packing",
      recibido_qa: "trow-status--packing",
      packing: "trow-status--packing",
      empaque: "trow-status--packing",
      pago_pendiente: "trow-status--pay",
      pagado_parcial: "trow-status--partial",
      pagado: "trow-status--paid",
      cancelado: "trow-status--cancel",
      en_ruta: "trow-status--route",
      in_transit: "trow-status--route",
      ready_for_route: "trow-status--ready",
      assigned_to_run: "trow-status--ready",
    };
    return map[status] ?? "trow-status--default";
  }

  openBulkDeliveryConfirm(event?: Event): void {
    event?.stopPropagation();
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    this.bulkDeliveryConfirmOpen.set(true);
  }

  closeBulkDeliveryConfirm(event?: Event): void {
    event?.stopPropagation();
    if (this.tableBulkActionLoading()) return;
    this.bulkDeliveryConfirmOpen.set(false);
  }

  openBulkAssignRun(event?: Event): void {
    event?.stopPropagation();
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    this.bulkAssignRunDate.set(this.toDateInputValue(new Date()));
    this.bulkAssignRunOpen.set(true);
  }

  closeBulkAssignRun(event?: Event): void {
    event?.stopPropagation();
    if (this.tableBulkActionLoading()) return;
    this.bulkAssignRunOpen.set(false);
  }

  async confirmBulkAssignRun(event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.tableBulkActionLoading() || this.tableAssignRunEligibleRows().length === 0) return;
    this.bulkAssignRunOpen.set(false);
    await this.applyTableBulkAction("assign_run", undefined, true);
  }

  async confirmBulkDelivery(event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.tableBulkActionLoading() || this.tableMarkDeliveredEligibleRows().length === 0) return;
    this.bulkDeliveryConfirmOpen.set(false);
    await this.applyTableBulkAction("mark_entregado", undefined, true);
  }

  /** Píldoras de estado de una fila o tarjeta. Se calculan una vez por versión del pedido. */
  tableOrderStatusPills(order: Order): TableStatusPill[] {
    const cache = this.statusPillsCache();
    const cached = cache.get(order);
    if (cached) return cached;
    const pills = this.buildTableOrderStatusPills(order);
    cache.set(order, pills);
    return pills;
  }

  private buildTableOrderStatusPills(order: Order): TableStatusPill[] {
    const pills: TableStatusPill[] = [];
    const activeShipment = this.activeShipmentForOrder(order.order_id);
    const deliveryStatus = order.delivery_status || null;
    const holderLocation = order.current_holder_location || null;
    const paymentStatus = order.customer_payment_status || null;
    const balanceDue = this.orderAmounts(order).balanceDue;

    // Etapa / entrega / cierre: `pagado` describe el cobro, no la entrega (RC-01). Un pedido
    // histórico cobrado sin evidencia de entrega se muestra como tal en vez de "Pagado" + "Cobrado".
    const delivered = deliveryStatus === "delivered" || hasDeliveryEvidence(order) || order.status === "entregado_parcial";
    if (isTrulyClosed(order)) {
      pills.push({ label: "Cerrado", className: "trow-status--paid" });
    } else if (order.status === "closed") {
      pills.push({ label: "Cierre sin entrega", className: "trow-status--partial" });
    } else if (delivered) {
      pills.push({ label: order.status === "entregado_parcial" ? "Entrega parcial" : "Entregado", className: "trow-status--paid" });
    } else if (deliveryStatus === "incident") {
      pills.push({ label: "Incidencia entrega", className: "trow-status--cancel" });
    } else if (deliveryStatus === "not_delivered") {
      pills.push({ label: "No entregado", className: "trow-status--partial" });
    } else if (activeShipment) {
      pills.push(this.shipmentStatusPill(activeShipment));
    } else if (holderLocation === "in_transit") {
      pills.push({ label: "En transito", className: "trow-status--transit" });
    } else if (holderLocation === "durango") {
      pills.push({ label: "En Durango", className: "trow-status--durango" });
    } else if (holderLocation === "delivery_staff") {
      pills.push({ label: "Con entrega", className: "trow-status--route" });
    } else if (["pagado", "pagado_parcial", "pago_pendiente"].includes(order.status)) {
      pills.push({ label: "Entrega sin registrar", className: "trow-status--partial" });
    } else {
      pills.push({
        label: this.tableStatusLabel(order.status),
        className: this.tableStatusClass(order.status),
      });
    }

    // FIX 03B-1.1: entrega guardada con el inventario sin confirmar (estado guardado en el
    // pedido; sin lecturas extra). Va antes del cobro para no perderse por el límite de 3.
    if (deliveryInventoryOpen(order)) {
      pills.push({ label: "Inventario pendiente", className: "trow-status--cancel" });
    }

    if (paymentStatus === "partial") {
      pills.push({ label: "Cobro parcial", className: "trow-status--partial" });
    } else if (balanceDue > 0 && !["cancelado", "devuelto"].includes(order.status) && paymentStatus !== "collected") {
      pills.push({ label: "Por cobrar", className: "trow-status--pay-danger" });
    } else if (paymentStatus === "collected" && !delivered && order.status !== "closed") {
      pills.push({ label: "Cobrado", className: "trow-status--paid" });
    }

    // Postventa: un cerrado con devolución posterior sigue cerrado y muestra ambas condiciones (RC-03).
    if (order.has_returns) {
      pills.push({ label: "Con devolución", className: "trow-status--partial" });
    }

    return pills.slice(0, 3);
  }

  private activeShipmentForOrder(orderId: string): Shipment | null {
    return this.activeShipmentByOrder().get(orderId) ?? null;
  }

  private shipmentStatusPill(shipment: Shipment): TableStatusPill {
    const destination = this.bulkShipmentDestinationLabel(shipment.destination_location);
    switch (shipment.status) {
      case "sent":
        return {
          label: destination === "Durango" ? "Camino a Durango" : `Camino a ${destination}`,
          className: "trow-status--transit",
        };
      case "partial_received":
        return {
          label: destination === "Durango" ? "Durango parcial" : `Recibido parcial`,
          className: "trow-status--partial",
        };
      case "received":
        return {
          label: destination === "Durango" ? "En Durango" : `Recibido ${destination}`,
          className: destination === "Durango" ? "trow-status--durango" : "trow-status--route",
        };
      default:
        return { label: "En proceso embarque", className: "trow-status--shipment-draft" };
    }
  }

  formatTableDateShort(input: string): string {
    const cached = this.tableDateShortCache.get(input);
    if (cached !== undefined) return cached;
    const value = new Date(input);
    let result = "--";
    if (!Number.isNaN(value.getTime())) {
      const day = String(value.getDate()).padStart(2, "0");
      const monthAbbr = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"][value.getMonth()];
      result = `${day}-${monthAbbr}`;
    }
    // Una entrada por fecha distinta; el límite solo evita crecer sin fin en sesiones muy largas.
    if (this.tableDateShortCache.size >= 5000) this.tableDateShortCache.clear();
    this.tableDateShortCache.set(input, result);
    return result;
  }

  tableOrderClientTotal(order: Order): number {
    return this.orderAmounts(order).netAmount;
  }

  /** Importes de `calculateOrderFinancials` que usa la pantalla, una vez por versión del pedido. */
  private orderAmounts(order: Order): { netAmount: number; balanceDue: number } {
    let amounts = this.orderAmountsCache.get(order);
    if (!amounts) {
      const financials = calculateOrderFinancials(order);
      amounts = { netAmount: financials.netAmount, balanceDue: financials.balanceDue };
      this.orderAmountsCache.set(order, amounts);
    }
    return amounts;
  }

  isTableOrderPaid(order: Order): boolean {
    const total = this.tableOrderClientTotal(order);
    if (total <= 0) return false;

    const paid = Number(order.totals?.paid_amount ?? 0);
    const hasPaidInTotals = Number.isFinite(paid) && paid >= total - 0.01;
    if (hasPaidInTotals) return true;

    return ["pagado", "closed"].includes(order.status);
  }

  canBulkCreateNotes = computed(() => this.intentFilter() === "listos_ruta");
  bulkReadyOrders = computed(() => this.filtered().filter((order) => this.isReadyForRoute(order)));
  bulkSelectedCount = computed(() => this.bulkReadyOrders().filter((order) => this.bulkSelected()[order.order_id]).length);

  routeOptions = computed(() => [{ id: "todos", name: "Todas las rutas" }, ...this.routes.routes().map((r) => ({ id: r.route_id, name: r.name }))]);
  orderBusinessOptions = computed(() =>
    this.businessScope.availableBusinessIds().map((id) => ({
      id,
      label: this.businessScope.businessShortLabel(id),
    })),
  );
  showOrderBusinessPicker = computed(() => this.businessScope.scope() === "both" && this.orderBusinessOptions().length > 1);
  customerOptions = computed(() => this.customers.getActive());
  customerSuggestions = computed(() => {
    const term = this.normalizeSearchTerm(this.customerQuery());
    if (term.length < 2) return [];
    return this.customerOptions()
      .filter((c) => {
        const blob = this.normalizeSearchTerm(`${c.first_name} ${c.last_name} ${c.whatsapp}`);
        return blob.includes(term);
      })
      .slice(0, 6);
  });
  /**
   * Estado del buscador. "Sin coincidencias" solo se afirma con datos publicados;
   * mientras no los hay se distingue la carga del error.
   */
  customerSearchState = computed<"idle" | "loading" | "error" | "results" | "no-results">(() => {
    if (this.normalizeSearchTerm(this.customerQuery()).length < 2) return "idle";
    if (this.customerSuggestions().length > 0) return "results";
    if (this.customers.customersLoaded()) return "no-results";
    return this.customers.customersStatus() === "error" ? "error" : "loading";
  });
  /** Opciones que muestra el buscador de clientas (mismo texto que antes: nombre y WhatsApp). */
  customerPickerOptions = computed<CustomerPickerOption[]>(() =>
    this.customerSuggestions().map((c) => ({
      id: c.customer_id,
      name: [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || "Cliente sin nombre",
      detail: c.whatsapp || "",
    })),
  );
  allRoutes = computed(() => this.routes.routes());
  selectedCustomer = computed(() => this.customers.getById(this.newCustomerId() || ""));
  selectedCustomerName = computed(() => {
    const customer = this.selectedCustomer();
    return customer ? this.customerName(customer.customer_id) : null;
  });
  canCreateOrder = computed(() => !!this.selectedCustomer());
  inferredRouteId = computed(() => this.selectedCustomer()?.route_id || "sin_ruta");
  inferredRouteName = computed(() => {
    const id = this.inferredRouteId();
    if (!id || id === "sin_ruta") return "Sin ruta asignada";
    return this.routes.getById(id)?.name || "Ruta sin nombre";
  });

  private captureUiStateSnapshot(): PedidosUiStateSnapshot {
    return {
      viewMode: this.viewMode(),
      search: this.search(),
      intentFilter: this.intentFilter(),
      routeFilter: this.routeFilter(),
      tableSortCol: this.tableSortCol(),
      tableSortDir: this.tableSortDir(),
      tableDateFrom: this.tableDateFrom(),
      tableDateTo: this.tableDateTo(),
      tableRouteSelections: this.tableRouteSelections(),
      tableStatusSelections: this.tableStatusSelections(),
    };
  }

  private saveUiStateSnapshot(snapshot: PedidosUiStateSnapshot): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(this.uiStateStorageKey, JSON.stringify(snapshot));
    } catch {
      // Ignore storage errors (private mode, quota, blocked storage).
    }
  }

  private restoreUiStateSnapshot(): void {
    if (typeof window === "undefined") {
      this.uiStateHydrated.set(true);
      return;
    }

    let parsed: Partial<PedidosUiStateSnapshot> | null = null;
    try {
      const raw = window.localStorage.getItem(this.uiStateStorageKey);
      if (raw) parsed = JSON.parse(raw) as Partial<PedidosUiStateSnapshot>;
    } catch {
      parsed = null;
    }

    const shouldRestorePrimaryFilters = this.shouldRestorePrimaryFilters();

    if (parsed) {
      if (parsed.viewMode === "cards" || parsed.viewMode === "table") {
        this.viewMode.set(parsed.viewMode);
      }
      if (shouldRestorePrimaryFilters && typeof parsed.search === "string") {
        this.search.set(parsed.search);
      }
      if (this.isIntentFilterValue(parsed.intentFilter)) {
        this.intentFilter.set(parsed.intentFilter);
      }
      if (shouldRestorePrimaryFilters && typeof parsed.routeFilter === "string") {
        this.routeFilter.set(parsed.routeFilter);
      }
      if (this.isTableSortColumnValue(parsed.tableSortCol)) {
        this.tableSortCol.set(parsed.tableSortCol);
      }
      if (parsed.tableSortDir === "asc" || parsed.tableSortDir === "desc") {
        this.tableSortDir.set(parsed.tableSortDir);
      }
      if (this.isDateInputValue(parsed.tableDateFrom)) {
        this.tableDateFrom.set(parsed.tableDateFrom);
      }
      if (this.isDateInputValue(parsed.tableDateTo)) {
        this.tableDateTo.set(parsed.tableDateTo);
      }
      const routeSelections = this.parseSelectionList(parsed.tableRouteSelections);
      if (routeSelections !== undefined) {
        this.tableRouteSelections.set(routeSelections);
      }
      const statusSelections = this.parseSelectionList(parsed.tableStatusSelections);
      if (statusSelections !== undefined) {
        this.tableStatusSelections.set(statusSelections);
      }
    }

    this.uiStateHydrated.set(true);
  }

  private shouldRestorePrimaryFilters(): boolean {
    const historyState = (typeof window !== "undefined" ? window.history.state : null) as Record<string, unknown> | null;
    if (historyState?.["preservePrimaryFilters"] === true) return true;

    const nav = this.router.getCurrentNavigation();
    const preserveByState = nav?.extras?.state?.["preservePrimaryFilters"] === true;
    if (preserveByState) return true;
    const prevUrl = nav?.previousNavigation?.finalUrl?.toString()
      || nav?.previousNavigation?.extractedUrl?.toString()
      || "";
    return prevUrl.startsWith("/main/pedidos");
  }

  private isIntentFilterValue(value: unknown): value is IntentFilter {
    return typeof value === "string" && this.intentsForCount.includes(value as IntentFilter);
  }

  private isTableSortColumnValue(value: unknown): value is TableSortColumn {
    return typeof value === "string"
      && (["updated_at", "created_at", "status", "customer", "route", "items", "total"] as TableSortColumn[]).includes(value as TableSortColumn);
  }

  private isDateInputValue(value: unknown): value is string {
    return typeof value === "string" && (value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value));
  }

  private parseSelectionList(value: unknown): string[] | null | undefined {
    if (value === null) return null;
    if (!Array.isArray(value)) return undefined;
    return [...new Set(value.filter((item): item is string => typeof item === "string"))];
  }

  private cancelDetailWarmup?: () => void;
  async ngOnInit() {
    const pageStartedAt = this.perf.now();
    this.restoreUiStateSnapshot();
    try {
      await Promise.all([
        this.orders.loadFromFirestore(),
        // Pedidos solo necesita clientas básicas: el historial de saldo a favor no
        // participa en nombres, buscador ni ruta, así que no se espera aquí.
        this.startCustomerSearch(pageStartedAt),
        this.routes.loadFromFirestore({ reuseRecent: true }).catch(() => null),
        // Pedidos no lee la lista de seguimientos: solo crea o completa recordatorios
        // de cobro, que hacen sus propias lecturas. Clientas y la ficha la cargan al entrar.
      ]);
      // Si ya se salió de la pantalla no se abre un listener nuevo sin dueño.
      if (this.destroyed) return;
      this.shipments.watch(this.destroyRef);
      this.cancelDetailWarmup = scheduleDetailWarmup();
    } catch (error: any) {
      this.error.set(error?.message || "No se pudieron cargar pedidos");
    }
  }

  /**
   * R5: primera lista (pedidos reales en pantalla) y lista útil (además, nombres de clientas y
   * buscador). Se miden desde el NavigationStart que trajo a Pedidos, una sola vez por visita.
   */
  private readonly listMetricsStartedAt = this.perf.currentNavigationStartedAt() ?? this.perf.now();
  private listMetricsDone = { first: false, useful: false };

  private recordListMetrics(): void {
    if (this.listMetricsDone.useful || !this.perf.isEnabled()) return;
    const mounted = this.viewMode() === "table" ? this.tableVisibleRows().length : this.cardsVisible().length;
    if (mounted === 0) return;
    const source = this.orders.syncState() === "server" ? "server" : "cache";
    if (!this.listMetricsDone.first) {
      this.listMetricsDone.first = true;
      this.perf.record("pedidos_first_list_ms", this.listMetricsStartedAt, { result: "success", source, docs: this.orders.list().length });
    }
    if (this.customers.customersLoaded()) {
      this.listMetricsDone.useful = true;
      this.perf.record("pedidos_useful_ms", this.listMetricsStartedAt, { result: "success", source, docs: this.orders.list().length });
    }
  }

  readonly customerSearchDelayed = signal(false);
  private readonly customerZone = inject(NgZone);
  private customerWait?: ReturnType<typeof setTimeout>;

  // Dejar que una consulta lenta termine sin bloquear el resto de la vista.
  // Solo un reintento explícito inicia otra lectura si la anterior no respondió.
  private startCustomerSearch(pageStartedAt: number, force = false): Promise<void> {
    this.customerSearchDelayed.set(false);
    const delay = new Promise<void>(resolve => {
      this.customerWait = this.customerZone.runOutsideAngular(() => setTimeout(() => {
        this.customerWait = undefined;
        if (!this.destroyed && !this.customers.customersLoaded()) this.customerSearchDelayed.set(true);
        resolve();
      }, 8000));
    });
    const timer = this.customerWait;
    const request = this.loadCustomersForSearch(pageStartedAt, force).finally(() => {
      if (timer !== this.customerWait) return;
      clearTimeout(timer);
      this.customerWait = undefined;
    });
    return Promise.race([request, delay]);
  }

  private async loadCustomersForSearch(pageStartedAt: number, force: boolean): Promise<void> {
    const hadData = this.customers.customersLoaded();
    if (hadData) {
      // Datos de una visita anterior: el buscador ya es utilizable mientras se refrescan.
      this.perf.record("customer_search_ready_ms", pageStartedAt, {
        result: "success", source: "memory", docs: this.customers.customers().length,
      });
    }
    try {
      await this.customers.loadCustomers(force ? { force: true } : { reuseRecent: true });
      if (!hadData) {
        this.perf.record("customer_search_ready_ms", pageStartedAt, {
          result: "success",
          source: this.customers.customersSource() ?? undefined,
          docs: this.customers.customers().length,
        });
      }
    } catch {
      if (!hadData) this.perf.record("customer_search_ready_ms", pageStartedAt, { result: "error" });
    }
    if (this.destroyed || !this.customers.customersLoaded()) return;
    this.applyQueryPreselection();
  }

  private applyQueryPreselection(): void {
    if (this.newCustomerId()) return;
    const queryCustomerId = this.activatedRoute.snapshot.queryParamMap.get("customer_id");
    const queryBusinessId = this.activatedRoute.snapshot.queryParamMap.get("business_id");
    if (queryBusinessId) {
      const normalized = normalizeBusinessId(queryBusinessId);
      if (this.businessScope.canAccessBusiness(normalized)) this.newBusinessId.set(normalized);
    }
    if (queryCustomerId && this.customers.getById(queryCustomerId)) {
      this.pickCustomer(queryCustomerId);
    }
  }

  retryCustomers(): void {
    if (this.destroyed || this.customerWait !== undefined) return;
    const force = this.customerSearchDelayed() && this.customers.customersStatus() === "loading";
    void this.startCustomerSearch(this.perf.now(), force);
  }

  /** Reabre el listener de pedidos solo si se cerró; nunca duplica uno activo. */
  retryOrders(): void {
    void this.orders.loadFromFirestore();
  }

  ngAfterViewInit(): void {
    this.pillsResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const orderId = row.dataset["orderId"];
        if (!orderId) continue;
        this.recomputePillsForRow(row, orderId);
      }
    });

    this.pillsRows.changes
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.observePillRows());
    this.observePillRows();

    queueMicrotask(() => this.recomputeAllPills());
  }

  ngOnDestroy(): void {
    this.cancelDetailWarmup?.();
    this.destroyed = true;
    clearTimeout(this.customerWait);
    if (this.columnsFrame) cancelAnimationFrame(this.columnsFrame);
    this.pillsResizeObserver?.disconnect();
    this.pillsResizeObserver = null;
    if (this.pillMeasureEl) {
      this.pillMeasureEl.remove();
      this.pillMeasureEl = null;
    }
  }

  pickCustomer(id: string) {
    this.newCustomerId.set(id);
    this.customerQuery.set(this.customerName(id));
  }

  private orderCreator() {
    const user = this.authz.currentUserSig();
    return user ? { uid: user.uid, name: user.displayName || user.username || "Usuario", gender: user.gender ?? null } : null;
  }

  async createOrder() {
    const customer = this.selectedCustomer();
    if (!customer) {
      this.error.set("Selecciona una clienta existente para el pedido");
      return;
    }

    this.creating.set(true);
    try {
      const orderId = await this.orders.createDraft(
        customer.customer_id,
        this.inferredRouteId() || null,
        this.newNotes(),
        this.newBusinessId(),
        this.orderCreator(),
      );
      this.search.set("");
      this.intentFilter.set("por_confirmar");
      this.routeFilter.set("todos");
      this.newNotes.set("");
      this.customerQuery.set("");
      this.newCustomerId.set("");
      this.router.navigate(["/main/pedidos", orderId]);
    } finally {
      this.creating.set(false);
    }
  }

  openBulkShipmentConfig(event?: Event): void {
    event?.stopPropagation();
    this.tableBulkMenuOpen.set(false);
    this.tableBulkMenuPosition.set(null);
    this.bulkShipmentDestination.set("durango");
    this.bulkShipmentCustomDestination.set("");
    this.bulkShipmentNotes.set("");
    this.bulkShipmentError.set(null);
    this.bulkShipmentOpen.set(true);
  }

  closeBulkShipmentConfig(event?: Event): void {
    event?.stopPropagation();
    if (this.tableBulkActionLoading()) return;
    this.bulkShipmentOpen.set(false);
    this.bulkShipmentError.set(null);
  }

  async confirmBulkShipment(event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.tableBulkActionLoading() || this.tableBulkDownloading()) return;
    this.bulkShipmentError.set(null);

    const selectedRows = this.tableShipmentEligibleRows();
    if (selectedRows.length === 0) {
      this.bulkShipmentError.set("No hay pedidos seleccionados que se puedan embarcar.");
      return;
    }

    const blockedByExistingShipment = selectedRows.filter((order) => this.activeShipmentOrderIds().has(order.order_id));
    if (blockedByExistingShipment.length > 0) {
      this.bulkShipmentError.set("Actualiza la lista: uno o mas pedidos ya estan en un embarque activo.");
      return;
    }

    const destination = this.bulkShipmentDestinationValue();
    if (!destination) {
      this.bulkShipmentError.set("Indica el destino del embarque.");
      return;
    }

    this.bulkShipmentOpen.set(false);
    this.tableBulkActionLoading.set(true);
    this.tableBulkResultVisible.set(false);
    this.tableBulkResultText.set("");
    this.startTableBulkProgress("Creando embarque", selectedRows.length);
    this.tableBulkCurrentItem.set("Preparando el embarque…");

    let shipmentId = "";
    let updated = 0;
    let failed = 0;

    try {
      const items = selectedRows.flatMap((order) => this.shipmentItemsForOrder(order));
      if (items.length === 0) {
        this.bulkShipmentError.set("No se encontraron paquetes o productos para embarcar.");
        this.tableBulkError.set("No se encontraron paquetes o productos para embarcar.");
        return;
      }
      shipmentId = await this.shipments.createShipment({
        title: this.bulkShipmentTitle(destination),
        notes: this.bulkShipmentNotes().trim() || null,
        destination_location: destination,
        items,
        business_summaries: this.shipmentBusinessSummariesFor(selectedRows),
      });
      for (const order of selectedRows) {
        this.tableBulkCurrentItem.set(`Agregando ${this.tableBulkOrderLabel(order)}`);
        try {
          await this.orders.updateOperationalState(
            order.order_id,
            { shipment_id: shipmentId },
            "Pedido agregado a embarque masivo",
          );
          updated += 1;
          this.recordTableBulkOrder(order, "success");
        } catch (error: unknown) {
          failed += 1;
          this.recordTableBulkOrder(order, "error", this.tableBulkFailureReason(error, "El embarque se creó, pero no se pudo actualizar su vínculo en este pedido. Revisa el embarque antes de repetir la acción."));
        }
      }
    } catch (error: unknown) {
      this.tableBulkError.set(this.tableBulkFailureReason(error, "No se pudo crear el embarque. Revisa la lista de embarques antes de reintentar."));
      this.bulkShipmentError.set(this.tableBulkError());
      this.tableBulkResultText.set("No se pudo crear el embarque.");
      this.tableBulkResultVisible.set(true);
      return;
    } finally {
      this.tableBulkActionLoading.set(false);
      this.finishTableBulkProgress();
    }

    if (updated > 0) {
      this.tableSelected.set(Object.fromEntries(this.tableBulkFailedOrderIds().map((id) => [id, true])));
    }
    const destinationLabel = this.bulkShipmentDestinationLabel(destination);
    const failedLabel = failed > 0 ? ` | ${this.tableBulkCountLabel(failed, "pedido con error", "pedidos con error")}` : "";
    this.tableBulkResultText.set(
      `Embarque a ${destinationLabel}: ${this.tableBulkCountLabel(updated, "pedido agregado", "pedidos agregados")}${failedLabel}`,
    );
    this.tableBulkResultVisible.set(true);
    this.bulkNotesMessage.set(null);
  }

  private bulkShipmentDestinationValue(): string {
    const destination = this.bulkShipmentDestination();
    if (destination === "otro") return this.bulkShipmentCustomDestination().trim();
    return destination;
  }

  bulkShipmentDestinationLabel(destination = this.bulkShipmentDestinationValue()): string {
    const clean = String(destination || "").trim();
    if (!clean) return "destino pendiente";
    if (clean === "durango") return "Durango";
    if (clean === "gdl") return "GDL";
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  private bulkShipmentTitle(destination: string): string {
    const date = new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short" }).format(new Date());
    return `Embarque ${this.bulkShipmentDestinationLabel(destination)} ${date}`;
  }

  private canCreateShipmentForOrder(order: Order): boolean {
    if (this.activeShipmentOrderIds().has(order.order_id)) return false;
    if (["cancelado", "devuelto", "closed"].includes(order.status)) return false;
    if (order.delivery_status === "delivered" || order.current_holder_location === "customer") return false;
    if ((order.packages || []).length > 0) return this.closedPackagesCount(order) > 0;
    if (order.packing?.status === "done") return true;
    if (["ready_for_route", "assigned_to_run"].includes(order.status)) return true;
    if (order.status === "empaque") return this.closedPackagesCount(order) > 0;
    return false;
  }

  private shipmentItemsForOrder(order: Order): ShipmentItem[] {
    const customerName = this.customerName(order.customer_id);
    const closedPackages = (order.packages || []).filter((pkg) => this.packageStatusForBulk(pkg) === "closed");
    if (!closedPackages.length && (order.packages || []).length > 0) return [];
    const sourcePackages = closedPackages;
    if (!sourcePackages.length) {
      return [
        {
          item_id: `pkg-${order.order_id}-full`,
          type: "package",
          status: "pending",
          order_id: order.order_id,
          business_id: normalizeBusinessId(order.business_id),
          customer_id: order.customer_id,
          customer_name: customerName,
          package_id: null,
          package_label: "Pedido completo",
          title: "Pedido completo",
          quantity: 1,
          contents: (order.items || []).map((item) => ({
            title: item.title || "Producto",
            quantity: Number(item.quantity || 1),
            variant: item.variant || null,
            color: item.color || null,
          })),
        },
      ];
    }

    return sourcePackages.map((pkg) => ({
      item_id: `pkg-${order.order_id}-${pkg.package_id}`,
      type: "package",
      status: "pending",
      order_id: order.order_id,
      business_id: normalizeBusinessId(order.business_id),
      customer_id: order.customer_id,
      customer_name: customerName,
      package_id: pkg.package_id,
      package_label: pkg.label,
      title: pkg.label || "Paquete",
      quantity: 1,
      contents: (pkg.items || []).map((item) => ({
        title: item.name || "Producto",
        quantity: Number(item.qty || 1),
        variant: item.size || item.variant || null,
        color: item.color || null,
      })),
    }));
  }

  private shipmentBusinessSummariesFor(orders: Order[]): ShipmentBusinessSummary[] {
    const byBusiness = new Map<BusinessId, ShipmentBusinessSummary>();
    for (const businessId of ["bm", "catalogo"] as BusinessId[]) {
      byBusiness.set(businessId, {
        business_id: businessId,
        orders_total: 0,
        packages_total: 0,
        loose_items_total: 0,
        sale_total: 0,
        balance_due: 0,
      });
    }

    for (const order of orders) {
      const businessId = normalizeBusinessId(order.business_id);
      const summary = byBusiness.get(businessId)!;
      const financials = calculateOrderFinancials(order);
      summary.orders_total += 1;
      summary.packages_total += Math.max(1, this.shipmentItemsForOrder(order).filter((item) => item.type === "package").length);
      summary.sale_total += financials.netAmount;
      summary.balance_due += financials.balanceDue;
    }

    return Array.from(byBusiness.values())
      .map((row) => ({
        ...row,
        sale_total: Number(row.sale_total.toFixed(2)),
        balance_due: Number(row.balance_due.toFixed(2)),
      }))
      .filter((row) => row.orders_total || row.packages_total || row.loose_items_total || row.sale_total || row.balance_due);
  }

  orderBusinessLabel(order: Order): string {
    return this.businessScope.businessShortLabel(order.business_id || "bm");
  }

  orderBusinessClass(order: Order): string {
    return this.businessScope.businessClass(order.business_id);
  }

  intentOptions = [
    { id: "por_confirmar" as const, label: "Por confirmar" },
    { id: "en_transito" as const, label: "En transito" },
    { id: "en_empaque" as const, label: "En empaque" },
    { id: "listos_ruta" as const, label: "Listos para ruta" },
    { id: "en_ruta" as const, label: "En ruta" },
    { id: "con_incidencias" as const, label: "Con incidencias" },
    { id: "cobranza_pendiente" as const, label: "Cobranza pendiente" },
    { id: "cerrados" as const, label: "Cerrados" },
  ];

  setIntentFilter(id: IntentFilter) {
    this.intentFilter.set(id);
    this.bulkNotesMessage.set(null);
    if (id !== "listos_ruta") {
      this.cancelBulkNoteMode();
    }
  }

  orderMeta(order: Order): OrderCardMeta {
    const orderId = order.order_id;
    const visibleRaw = this.visiblePillsByOrder()[orderId];
    const visibleCount = typeof visibleRaw === "number" ? visibleRaw : Math.min(3, order.items.length);
    const customerName = this.customerDisplayName(order.customer_id);
    const routeName = this.routeName(order.route_id);
    const cached = this.orderMetaCache.get(orderId);
    if (
      cached
      && cached.orderRef === order
      && cached.visibleCount === visibleCount
      && cached.customerName === customerName
      && cached.routeName === routeName
    ) {
      return cached.meta;
    }

    const alerts = this.orderAlerts(order);
    const visibleItems = order.items.slice(0, Math.max(0, visibleCount));
    const meta: OrderCardMeta = {
      customerName,
      routeName,
      primaryAlert: alerts[0] ?? null,
      hiddenAlertsCount: Math.max(0, alerts.length - 1),
      packagesMetaLabel: this.packagesMetaLabel(order),
      updatedAtRelative: this.updatedAtRelative(order.updated_at),
      visibleItems,
      hiddenItemsCount: Math.max(0, order.items.length - visibleItems.length),
      ariaLabel: `Abrir pedido ${order.order_id} de ${customerName}`,
    };

    this.orderMetaCache.set(orderId, {
      orderRef: order,
      visibleCount,
      customerName,
      routeName,
      meta,
    });
    return meta;
  }

  isToday(dateInput: string): boolean {
    const value = new Date(dateInput);
    if (Number.isNaN(value.getTime())) return false;
    const today = new Date();
    return value.getFullYear() === today.getFullYear()
      && value.getMonth() === today.getMonth()
      && value.getDate() === today.getDate();
  }

  /**
   * Resultado de `matchesIntent` para las intenciones del contador, una vez por versión
   * del pedido y por día local (la intención "hoy" depende de la fecha actual).
   */
  private orderIntentFlags(order: Order, day: string): Record<IntentFilter, boolean> {
    const cached = this.intentFlagsCache.get(order);
    if (cached && cached.day === day) return cached.flags;
    const flags = {} as Record<IntentFilter, boolean>;
    for (const intent of this.intentsForCount) flags[intent] = this.matchesIntent(order, intent);
    this.intentFlagsCache.set(order, { day, flags });
    return flags;
  }

  private matchesIntentForDay(order: Order, intent: IntentFilter, day: string): boolean {
    if (this.intentsForCount.includes(intent)) return this.orderIntentFlags(order, day)[intent];
    return this.matchesIntent(order, intent);
  }

  matchesIntent(order: Order, intent: IntentFilter): boolean {
    switch (intent) {
      case "hoy":
        return this.isToday(order.updated_at);
      case "por_confirmar":
        return ["borrador", "confirmando_proveedor", "reservado_inventario", "solicitado_proveedor"].includes(order.status);
      case "en_transito":
        return ["supplier_processing", "en_transito"].includes(order.status);
      case "en_empaque":
        return this.isPackingStage(order);
      case "listos_ruta":
        return this.isReadyForRoute(order);
      case "en_ruta":
        return order.status === "en_ruta";
      case "con_incidencias":
        return this.hasIncidents(order);
      case "cobranza_pendiente":
        return order.status === "pago_pendiente";
      case "cerrados":
        return ["pagado", "entregado", "cancelado", "devuelto"].includes(order.status);
      default:
        return true;
    }
  }

  plannedPackagesCount(order: Order): number | null {
    const planned = order.planned_packages;
    if (planned === null || planned === undefined) return null;
    return Math.max(1, Number(planned));
  }

  closedPackagesCount(order: Order): number {
    return (order.packages || []).filter((pkg) => this.isClosedPackage(pkg)).length;
  }

  deliveredPackagesCount(order: Order): number {
    return (order.packages || []).filter((pkg) => pkg.state === "entregado").length;
  }

  packagesSummary(order: Order): string {
    const planned = this.plannedPackagesCount(order);
    const closed = this.closedPackagesCount(order);
    return planned === null ? `${closed}/-` : `${closed}/${planned}`;
  }

  packagesSummarySafe(order: Order | null): string {
    if (!order) return "0/-";
    return this.packagesSummary(order);
  }

  packagesMetaLabel(order: Order): string {
    const summary = this.packagesSummary(order);
    if (summary === "0/-") return "Sin paquetes";
    if (summary.endsWith("/-")) return summary.replace("/-", "");
    return summary;
  }

  hasIncompletePackages(order: Order): boolean {
    const planned = this.plannedPackagesCount(order);
    if (planned === null) return false;
    if (["cancelado", "devuelto"].includes(order.status)) return false;
    const isReady = this.statusRank(order.status) >= this.statusRank("recibido_qa");
    return isReady && this.closedPackagesCount(order) < planned;
  }

  hasPaymentPending(order: Order): boolean {
    return order.status === "pago_pendiente";
  }

  hasIncidents(order: Order): boolean {
    return (order.open_incidents_count ?? 0) > 0;
  }

  private isClosedPackage(pkg: Order["packages"][number]): boolean {
    const status = String((pkg as any).status || "").toLowerCase();
    const state = String(pkg.state || "").toLowerCase();
    if (status === "closed") return true;
    if ((pkg as any).closed_at) return true;
    return ["armado", "closed", "en_ruta", "entregado"].includes(state);
  }

  private isReadyForRoute(order: Order): boolean {
    if (order.status === "ready_for_route") return true;
    if (order.status === "assigned_to_run") return false;
    if (order.status !== "empaque") return false;
    const planned = this.plannedPackagesCount(order);
    if (planned === null) return false;
    if (this.closedPackagesCount(order) < planned) return false;
    return this.unassignedConfirmedItems(order) === 0;
  }

  private isPackingStage(order: Order): boolean {
    if (order.status === "recibido_qa") return true;
    if (order.status !== "empaque") return false;
    return !this.isReadyForRoute(order);
  }

  incidentsLabel(order: Order): string {
    const count = order.open_incidents_count ?? 0;
    return count === 1 ? "1 incidencia" : `${count} incidencias`;
  }

  private normalizeSearchTerm(value: string): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  private compactSearchValue(value: string): string {
    return this.normalizeSearchTerm(value).replace(/[^a-z0-9]/g, "");
  }

  private matchesSearchTerm(order: Order, term: string): boolean {
    if (!term) return true;
    const cache = this.searchTextCache();
    let text = cache.get(order);
    if (!text) {
      const searchable = [
        order.order_id,
        this.customerName(order.customer_id),
        order.route_id || "",
        order.items.map((i) => i.title).join(" "),
      ].join(" ");
      text = { normalized: this.normalizeSearchTerm(searchable), compact: this.compactSearchValue(searchable) };
      cache.set(order, text);
    }
    if (text.normalized.includes(term)) return true;

    // Also match IDs even when users type without separators (e.g. P2401 vs P-2401).
    const compactTerm = this.compactSearchValue(term);
    if (!compactTerm) return false;
    return text.compact.includes(compactTerm);
  }

  private readonly lastItemCache = new WeakMap<Order, string | null>();

  // El alta de un renglón genera item-${Date.now()} en PedidoDetalle y OrdersService.
  // El identificador se conserva al editar, cobrar o imprimir. Nunca inferir el alta
  // desde updated_at o created_at del pedido, que puede haber empezado vacío.
  lastItemAddedAt(order: Order): string | null {
    if (this.lastItemCache.has(order)) return this.lastItemCache.get(order) ?? null;
    let latest = 0;
    for (const item of order.items ?? []) {
      const id = /^item-(\d{13})$/.exec(item?.item_id ?? "");
      const late = Date.parse(item?.late_addition_added_at ?? "");
      const stamp = Number.isFinite(late) ? late : Number(id?.[1] ?? 0);
      if (stamp > latest) latest = stamp;
    }
    const value = latest ? new Date(latest).toISOString() : null;
    this.lastItemCache.set(order, value);
    return value;
  }

  private updatedDateKey(order: Order): string | null {
    if (this.updatedDateKeyCache.has(order)) return this.updatedDateKeyCache.get(order) ?? null;
    const key = this.toLocalDateInputValueFromString(this.lastItemAddedAt(order));
    this.updatedDateKeyCache.set(order, key);
    return key;
  }

  updatedAtRelative(dateInput: string): string {
    const value = new Date(dateInput);
    if (Number.isNaN(value.getTime())) return "sin fecha";
    const diffMs = Date.now() - value.getTime();
    const diffMin = Math.max(0, Math.floor(diffMs / 60000));
    if (diffMin < 1) return "hace menos de 1 min";
    if (diffMin < 60) return `hace ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `hace ${diffHours} h`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `hace ${diffDays} d`;
    return value.toLocaleDateString("es-MX");
  }

  private toDateInputValue(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  private toLocalDateInputValueFromString(dateInput: string | null | undefined): string | null {
    if (!dateInput) return null;
    const parsed = new Date(dateInput);
    if (Number.isNaN(parsed.getTime())) return null;
    return this.toDateInputValue(parsed);
  }

  private formatTableDateCompact(input: string): string {
    const parts = input.split("-");
    if (parts.length !== 3) return input;
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return input;
    const value = new Date(year, month - 1, day);
    if (
      Number.isNaN(value.getTime())
      || value.getFullYear() !== year
      || value.getMonth() !== month - 1
      || value.getDate() !== day
    ) {
      return input;
    }
    return value.toLocaleDateString("es-MX", {
      day: "2-digit",
      month: "short",
    });
  }

  private tryOpenDatePicker(input: HTMLInputElement): void {
    const dateInput = input as HTMLInputElement & { showPicker?: () => void };
    if (typeof dateInput.showPicker === "function") {
      try {
        dateInput.showPicker();
        return;
      } catch {
        // Fallback to native focus behavior in browsers without showPicker support.
      }
    }
    input.focus();
  }

  statusRank(status: OrderStatus): number {
    const flow: OrderStatus[] = [
      "borrador",
      "confirmando_proveedor",
      "reservado_inventario",
      "solicitado_proveedor",
      "supplier_processing",
      
      "en_transito",
      "recibido_qa",
      "empaque",
      "en_ruta",
      "entregado",
      "pago_pendiente",
      "pagado",
      "cancelado",
      "devuelto",
    ];
    const idx = flow.indexOf(status);
    return idx === -1 ? 0 : idx;
  }

  needsPlannedPackages(order: Order): boolean {
    const planned = this.plannedPackagesCount(order);
    return planned === null && (order.status === "recibido_qa" || order.status === "empaque");
  }

  openPlannedPackages(order: Order) {
    this.plannedOrder.set(order);
    this.plannedPackagesInput.set(1);
    this.plannedModalOpen.set(true);
  }

  savePlannedPackages() {
    const order = this.plannedOrder();
    if (!order) return;
    const planned = Math.max(1, Number(this.plannedPackagesInput() || 1));
    this.orders.updatePlannedPackages(order.order_id, planned);
    this.plannedModalOpen.set(false);
    this.openActionSheet(order);
  }

  closePlannedPackages() {
    this.plannedModalOpen.set(false);
  }

  isPartialDelivery(order: Order | null): boolean {
    if (!order) return false;
    const planned = this.plannedPackagesCount(order);
    if (planned === null) return false;
    return this.deliveredPackagesCount(order) < planned;
  }

  openActionSheet(order: Order) {
    const action = getPrimaryAction(order);
    if (action.disabled) return;
    if (this.needsPlannedPackages(order)) {
      this.openPlannedPackages(order);
      return;
    }
    this.sheetOrder.set(order);
    this.sheetAction.set(action);
    this.sheetChecklist.set(getActionChecklist(order, action.actionId));
    this.resolveFocus.set(this.focusForAction(order, action.actionId));
    this.partialReason.set("");
    this.partialReasonError.set(null);
    this.actionSheetOpen.set(true);
  }

  closeActionSheet() {
    this.actionSheetOpen.set(false);
  }

  async continuePrimary() {
    const action = this.sheetAction();
    const checklist = this.sheetChecklist();
    const order = this.sheetOrder();
    if (!action || !checklist || !order) return;
    const allowPartial = action.actionId === "register_delivery_payment" && this.isPartialDelivery(order);
    if (checklist.blocking && !allowPartial) return;
    if (action.actionId === "register_delivery_payment" && this.isPartialDelivery(order)) {
      const reason = this.partialReason().trim();
      if (!reason) {
        this.partialReasonError.set("Explica el motivo de la entrega parcial.");
        return;
      }
    }
    this.actionSheetOpen.set(false);
    if (action.actionId === "register_delivery_payment" && this.isPartialDelivery(order)) {
      await this.orders.createIncident(order.order_id, {
        orderId: order.order_id,
        packageId: null,
        itemId: null,
        type: "PARTIAL_DELIVERY",
        title: "Entrega parcial",
        severity: "high",
        reason: this.partialReason().trim(),
        evidenceUrls: [],
        createdBy: "admin",
      });
      const url = this.router.createUrlTree([action.route], {
        queryParams: { partialDeliveryReason: this.partialReason().trim() },
      });
      this.router.navigateByUrl(url);
      return;
    }
    this.router.navigateByUrl(action.route);
  }

  resolveNow() {
    const order = this.sheetOrder();
    const action = this.sheetAction();
    if (!order || !action) return;
    this.actionSheetOpen.set(false);
    this.router.navigate(["/main/pedidos", order.order_id], {
      queryParams: { focus: this.resolveFocus() },
    });
  }

  private missingChecklistReasons(): string[] {
    const checklist = this.sheetChecklist();
    if (!checklist) return [];
    return checklist.items.filter((row) => !row.ok).map((row) => row.text);
  }

  private incidentSeverityForAction(actionId: string, blocking: boolean): IncidentSeverity {
    if (actionId === "register_delivery_payment") return blocking ? "high" : "medium";
    if (actionId === "prepare_dispatch") return blocking ? "medium" : "low";
    return blocking ? "medium" : "low";
  }

  private incidentTypeFromOrder(order: Order, actionId: string): string {
    const planned = this.plannedPackagesCount(order);
    const closed = this.closedPackagesCount(order);
    const delivered = this.deliveredPackagesCount(order);
    const unassigned = this.unassignedConfirmedItems(order);
    if (actionId === "register_delivery_payment" && planned !== null && delivered < planned) {
      return "PARTIAL_DELIVERY";
    }
    if (planned === null || closed < (planned ?? 0)) {
      return "PACKAGE_INCOMPLETE";
    }
    if (unassigned > 0) {
      return "MISSING_ITEMS";
    }
    return "CHECKLIST_BLOCKED";
  }

  private incidentTitleFromType(type: string): string {
    switch (type) {
      case "PARTIAL_DELIVERY":
        return "Entrega parcial";
      case "PACKAGE_INCOMPLETE":
        return "Paquetes incompletos";
      case "MISSING_ITEMS":
        return "Items sin asignar";
      default:
        return "Incidencia por bloqueo";
    }
  }

  private focusForAction(order: Order, actionId: string): "incidents" | "packages" {
    const planned = this.plannedPackagesCount(order);
    const closed = this.closedPackagesCount(order);
    const unassigned = this.unassignedConfirmedItems(order);
    if (actionId === "register_delivery_payment" && this.isPartialDelivery(order)) return "incidents";
    if (actionId === "prepare_dispatch" && (planned === null || closed < (planned ?? 0))) return "packages";
    if (unassigned > 0) return "incidents";
    return "packages";
  }

  private unassignedConfirmedItems(order: Order): number {
    const assigned = new Set<string>();
    for (const pkg of order.packages || []) {
      for (const id of pkg.item_ids || []) assigned.add(id);
    }
    return (order.items || []).filter((item) => {
      const isConfirmed = !["entregado", "pagado", "cancelado", "devuelto"].includes(item.state);
      return isConfirmed && !assigned.has(item.item_id);
    }).length;
  }

  async createIncidentFromSheet() {
    const order = this.sheetOrder();
    const action = this.sheetAction();
    const checklist = this.sheetChecklist();
    if (!order || !action || !checklist) return;
    const missing = this.missingChecklistReasons();
    const reason = action.actionId === "register_delivery_payment" && this.partialReason().trim()
      ? this.partialReason().trim()
      : (missing.length > 0 ? missing.join(" \u00b7 ") : action.label);
    const type = this.incidentTypeFromOrder(order, action.actionId);
    const severity = this.incidentSeverityForAction(action.actionId, checklist.blocking);
    await this.orders.createIncident(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: null,
      type,
      title: this.incidentTitleFromType(type),
      severity,
      reason,
      evidenceUrls: [],
      createdBy: "admin",
    });
    this.actionSheetOpen.set(false);
  }

  statusLabel(status: OrderStatus): string {
    const map: Record<OrderStatus, string> = {
      borrador: "Capturando pedido",
      confirmando_proveedor: "Confirmando",
      reservado_inventario: "Reservado",
      solicitado_proveedor: "Solicitado",
      supplier_processing: "En transito",
      en_transito: "En transito",
      recibido_qa: "Empaque",
      empaque: "Empaque",
      ready_for_route: "Listo para ruta",
      assigned_to_run: "Asignado a salida",
      en_ruta: "En ruta",
      entregado: "Entregado",
      entregado_parcial: "Entrega parcial",
      closed: "Cerrado",
      pago_pendiente: "Pago pendiente",
      pagado_parcial: "Pago parcial",
      pagado: "Pagado",
      cancelado: "Cancelado",
      devuelto: "Devuelto",
    };
    return map[status];
  }

  statusClass(status: OrderStatus): string {
    switch (status) {
      case "borrador":
        return "chip neutral";
      case "reservado_inventario":
      case "confirmando_proveedor":
        return "chip info";
      case "empaque":
      case "ready_for_route":
      case "assigned_to_run":
      case "en_transito":
      case "en_ruta":
        return "chip accent";
      case "closed":
      case "entregado":
      case "pagado":
        return "chip success";
      case "pago_pendiente":
        return "chip warning";
      default:
        return "chip danger";
    }
  }

  customerName(customerId: string): string {
    return this.customerNameById().get(customerId) ?? "Cliente sin nombre";
  }

  /**
   * Nombre para mostrar. A diferencia de customerName(), que se usa en búsqueda,
   * orden y datos guardados, distingue clienta aún no cargada de clienta inexistente.
   */
  customerDisplayName(customerId: string): string {
    if (this.customerNameById().has(customerId) || this.customers.customersLoaded()) return this.customerName(customerId);
    return this.customers.customersStatus() === "error" ? "Clienta no disponible" : "Cargando clienta…";
  }

  routeName(routeId: string | null): string {
    if (!routeId || routeId === "sin_ruta") return "Sin ruta";
    return this.routeNameById().get(routeId) || routeId;
  }

  startBulkNoteMode() {
    if (!this.canBulkCreateNotes()) {
      this.bulkNotesMessage.set("Disponible solo en la vista Listos para ruta.");
      return;
    }
    if (this.bulkReadyOrders().length === 0) {
      this.bulkNotesMessage.set("No hay pedidos listos para ruta para generar nota.");
      return;
    }
    this.bulkSelected.set({});
    this.bulkNoteMode.set(true);
    this.bulkNotesMessage.set("Selecciona los pedidos para generar notas.");
  }

  cancelBulkNoteMode() {
    this.bulkNoteMode.set(false);
    this.bulkSelected.set({});
  }

  onOrderCardActivate(order: Order, event?: Event) {
    if (event instanceof KeyboardEvent && (event.key === " " || event.key === "Spacebar" || event.key === "Enter")) {
      event.preventDefault();
    }
    if (this.bulkNoteMode()) {
      event?.preventDefault();
      event?.stopPropagation();
      if (!this.canSelectForBulkNote(order)) return;
      this.toggleOrderForBulkNote(order.order_id, !this.isSelectedForBulkNote(order.order_id));
      return;
    }
    this.open(order.order_id);
  }

  toggleOrderForBulkNote(orderId: string, checked: boolean) {
    this.bulkSelected.update((current) => ({
      ...current,
      [orderId]: checked,
    }));
  }

  isSelectedForBulkNote(orderId: string): boolean {
    return !!this.bulkSelected()[orderId];
  }

  canSelectForBulkNote(order: Order): boolean {
    return this.canBulkCreateNotes() && this.isReadyForRoute(order);
  }

  async generateBulkNotes() {
    if (!this.canBulkCreateNotes()) {
      this.bulkNotesMessage.set("Filtra primero en Listos para ruta.");
      return;
    }
    const selectedOrders = this.bulkReadyOrders().filter((order) => this.bulkSelected()[order.order_id]);
    if (selectedOrders.length === 0) {
      this.bulkNotesMessage.set("Selecciona al menos un pedido.");
      return;
    }
    if (this.bulkNotesLoading()) return;

    this.bulkNotesLoading.set(true);
    this.bulkNotesMessage.set(null);
    let generated = 0;
    let failed = 0;
    let collectionReminders = 0;
    const generatedNoteFiles: SalesNoteFile[] = [];

    for (const order of selectedOrders) {
      try {
        const rows = this.salesNoteRows(order);
        if (rows.length === 0) {
          failed += 1;
          continue;
        }
        const blob = await this.buildSalesNoteImage(order, rows);
        generatedNoteFiles.push({
          fileName: `nota-${order.order_id}-${Date.now()}.png`,
          blob,
        });
        generated += 1;
        await this.orders.logEvent(order.order_id, "SALES_NOTE_GENERATED", "Nota de venta generada (lote)", {
          rows: rows.length,
          total: rows.reduce((sum, row) => sum + row.lineTotal, 0),
          mode: "bulk",
        }).catch(() => null);
        if (await this.createCollectionReminderFromNote(order, "bulk")) {
          collectionReminders += 1;
        }
        await this.sleep(120);
      } catch (error) {
        failed += 1;
        console.warn("[pedidos] No se pudo generar nota en lote", { orderId: order.order_id, error });
      }
    }

    await this.downloadSalesNotesBundle(generatedNoteFiles, "notas-lote");

    this.bulkNotesLoading.set(false);
    this.cancelBulkNoteMode();
    const reminderCopy = collectionReminders > 0
      ? ` Se crearon ${this.tableBulkCountLabel(collectionReminders, "recordatorio de cobro", "recordatorios de cobro")}.`
      : "";
    if (failed === 0) {
      this.bulkNotesMessage.set(`Se generaron ${this.tableBulkCountLabel(generated, "nota", "notas")}.${reminderCopy}`);
    } else if (generated > 0) {
      this.bulkNotesMessage.set(
        `Se generaron ${this.tableBulkCountLabel(generated, "nota", "notas")}. `
        + `${this.tableBulkCountLabel(failed, "pedido no se pudo procesar", "pedidos no se pudieron procesar")}.${reminderCopy}`
      );
    } else {
      this.bulkNotesMessage.set("No se pudo generar ninguna nota con la selecciÃ³n actual.");
    }
  }

  private async createCollectionReminderFromNote(order: Order, source: string): Promise<boolean> {
    await this.orders.markSalesNoteGenerated(order.order_id).catch(() => null);
    const financials = calculateOrderFinancials(order);
    const amountDue = financials.balanceDue;
    if (!order.customer_id || amountDue <= 0) return false;
    const dueAt = new Date().toISOString().slice(0, 10);
    await this.orders.updateCollectionState(order.order_id, {
      collection_status: "pending",
      collection_reminder_at: dueAt,
      collection_note: "Recordatorio creado al generar nota de venta.",
    }).catch(() => null);
    await this.followups.createPaymentReminder({
      businessId: order.business_id,
      customerId: order.customer_id,
      orderId: order.order_id,
      amountDue,
      dueAt,
      note: "Recordatorio creado al generar nota de venta.",
      source,
    }).catch(() => null);
    return true;
  }

  open(orderId: string) {
    this.router.navigate(["/main/pedidos", orderId]);
  }

  primaryAction(order: Order): PrimaryAction {
    return getPrimaryAction(order);
  }

  private orderAlerts(order: Order): Array<{ label: string; tone: "danger" | "warning" }> {
    const alerts: Array<{ label: string; tone: "danger" | "warning" }> = [];
    if (this.hasPaymentPending(order)) alerts.push({ label: "$ pendiente", tone: "warning" });

    const incidents = order.open_incidents_count ?? 0;
    if (incidents > 0) {
      alerts.push({ label: this.incidentsLabel(order), tone: "warning" });
    }
    return alerts;
  }

  newDraft() {
    this.createOrder();
  }

  private itemConfirmedQty(item: Order["items"][number]): number {
    if (item.confirmation_state !== "confirmed") return 0;
    const fallback = Math.max(0, Number(item.quantity || 0));
    const raw = Number(item.confirmed_qty);
    if (!Number.isFinite(raw)) return fallback;
    return Math.max(0, Math.min(fallback, Math.trunc(raw)));
  }

  private salesNoteRows(order: Order): SalesNoteRow[] {
    return (order.items || [])
      .filter((item) => item.state !== "cancelado" && netItemQty(item) > 0)
      .map((item) => {
        const qty = netItemQty(item);
        const legacyUnitPrice = (item as any)?.unit_price_clienta ?? (item as any)?.unit_price ?? (item as any)?.unitPrice;
        const unitRaw = item.price_clienta ?? item.price_public ?? legacyUnitPrice ?? 0;
        const unitParsed = Number(typeof unitRaw === "string" ? unitRaw.replace(/,/g, "").trim() : unitRaw);
        const unitPrice = Number.isFinite(unitParsed) && unitParsed > 0 ? Number(unitParsed.toFixed(2)) : 0;
        const finalPrice = this.toSalesNotePositiveNumber(item.price_public);
        return {
          item,
          rowId: item.item_id || `${order.order_id}-${item.title || "item"}`,
          title: item.title || "Producto",
          variant: item.variant || null,
          color: item.color || null,
          qty,
          unitPrice,
          finalUnitPrice: finalPrice,
          discountPct: this.salesNoteDiscountPct(item.discount_pct, finalPrice, unitPrice),
          lineTotal: unitPrice * qty,
          imageUrl: this.itemImage(item),
        };
      })
      .filter((row) => row.qty > 0);
  }

  private startTableBulkProgress(label: string, total: number, unit: "pedidos" | "rutas" = "pedidos"): void {
    this.tableBulkProgressLabel.set(label);
    this.tableBulkProgressTotal.set(Math.max(0, Math.trunc(total)));
    this.tableBulkProgressCurrent.set(0);
    this.tableBulkProgressVisible.set(true);
    this.tableBulkResultVisible.set(false);
    this.tableBulkResultText.set("");
    this.tableBulkUnit.set(unit);
    this.tableBulkOutcomes.set([]);
    this.tableBulkError.set(null);
    this.tableBulkDetailsOpen.set(false);
    this.tableBulkCurrentItem.set("");
    this.tableBulkFiles.set([]);
    this.tableBulkDownloadMessage.set(null);
    this.tableBulkZipLabel = unit === "rutas" ? "bitacoras" : "notas-tabla";
    this.bulkNotesMessage.set(null);
  }

  private tableBulkOrderLabel(order: Order): string {
    return `${order.order_id} · ${this.customerName(order.customer_id)}`;
  }

  private recordTableBulkOrder(order: Order, status: TableBulkOutcome["status"], reason = ""): void {
    this.recordTableBulkOutcome({ label: this.tableBulkOrderLabel(order), orderIds: [order.order_id], status, reason });
  }

  private recordTableBulkOutcome(outcome: TableBulkOutcome): void {
    this.tableBulkOutcomes.update((items) => [...items, outcome]);
    this.updateTableBulkProgress(this.tableBulkOutcomes().length);
  }

  private tableBulkFailureReason(error: unknown, fallback: string): string {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    if (code.includes("permission-denied")) return "No tienes permiso para completar esta acción.";
    if (code.includes("unavailable") || code.includes("network")) return "No se pudo conectar. Revisa tu conexión antes de reintentar.";
    return fallback;
  }

  private updateTableBulkProgress(current: number): void {
    const total = this.tableBulkProgressTotal();
    if (total <= 0) return;
    this.tableBulkProgressCurrent.set(Math.max(0, Math.min(total, Math.trunc(current))));
  }

  private finishTableBulkProgress(): void {
    // El resultado permanece hasta cerrarlo; un fallo general no fuerza un 100 % ficticio.
    this.tableBulkProgressVisible.set(false);
    this.tableBulkResultVisible.set(true);
    this.tableBulkCurrentItem.set("");
  }

  private async generateRouteBitacoraPdfs(
    orders: Order[],
    config: BitacoraConfig,
  ): Promise<{ generated: number; failed: number; routes: number }> {
    const grouped = new Map<string, { routeName: string; orders: Order[] }>();
    for (const order of orders) {
      const routeKey = order.route_id || "sin_ruta";
      const routeName = this.routeName(order.route_id);
      const current = grouped.get(routeKey);
      if (current) {
        current.orders.push(order);
        continue;
      }
      grouped.set(routeKey, { routeName, orders: [order] });
    }

    const groups = [...grouped.values()].sort((a, b) => a.routeName.localeCompare(b.routeName, "es-MX"));
    const dateStamp = new Date().toISOString().slice(0, 10);
    let generated = 0;
    let failed = 0;
    this.startTableBulkProgress("Creando bitácoras", groups.length, "rutas");

    try {
      for (let idx = 0; idx < groups.length; idx += 1) {
        const group = groups[idx];
        this.tableBulkCurrentItem.set(`Generando PDF · ${group.routeName} · ${group.orders.length} pedidos`);
        try {
          const blob = await this.buildRouteBitacoraPdf(group.routeName, group.orders, config);
          const fileName = `bitacora-${this.slugifyForFileName(group.routeName)}-${dateStamp}.pdf`;
          this.tableBulkFiles.update((files) => [...files, { fileName, blob }]);
          this.downloadBlob(blob, fileName);
          generated += 1;
          this.recordTableBulkOutcome({ label: group.routeName, orderIds: group.orders.map((order) => order.order_id), status: "success", reason: "" });
        } catch (error: unknown) {
          failed += 1;
          this.recordTableBulkOutcome({ label: group.routeName, orderIds: group.orders.map((order) => order.order_id), status: "error", reason: this.tableBulkFailureReason(error, "No se pudo generar o iniciar la descarga de la bitácora de esta ruta.") });
        }
      }
    } finally {
      this.finishTableBulkProgress();
    }

    return { generated, failed, routes: groups.length };
  }

  private async buildRouteBitacoraPdf(routeName: string, orders: Order[], config: BitacoraConfig): Promise<Blob> {
    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const pageWidth = 612;
    const pageHeight = 792;
    const marginX = 36;
    const marginTop = 42;
    const marginBottom = 40;
    const checkboxSize = 10;
    const checkboxX = marginX;
    const indexX = marginX + 18;
    const customerX = marginX + 36;
    const totalColWidth = 96;
    const totalLeftX = (pageWidth - marginX) - totalColWidth;
    const productsColRight = totalLeftX - 10;
    const detailMaxWidth = Math.max(84, productsColRight - customerX - 8);

    let page = pdfDoc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - marginTop;
    let pageNumber = 1;
    let routeGrandTotal = 0;

    const drawRightAlignedText = (value: string, yPos: number, size: number, font: PDFFont, color = rgb(0.11, 0.42, 0.24)): void => {
      const width = font.widthOfTextAtSize(value, size);
      const x = Math.max(marginX, (pageWidth - marginX) - width);
      page.drawText(value, {
        x,
        y: yPos,
        size,
        font,
        color,
      });
    };

    const drawListHeader = (): void => {
      page.drawText("Ent.", {
        x: checkboxX,
        y,
        size: 8.2,
        font: fontRegular,
        color: rgb(0.47, 0.56, 0.67),
      });
      page.drawText("#", {
        x: indexX,
        y,
        size: 8.2,
        font: fontRegular,
        color: rgb(0.47, 0.56, 0.67),
      });
      page.drawText("Clienta", {
        x: customerX,
        y,
        size: 8.8,
        font: fontBold,
        color: rgb(0.34, 0.42, 0.52),
      });
      if (config.includeProductCount) {
        const productsHead = "Productos";
        const productsHeadWidth = fontRegular.widthOfTextAtSize(productsHead, 8.2);
        page.drawText(productsHead, {
          x: productsColRight - productsHeadWidth,
          y,
          size: 8.2,
          font: fontRegular,
          color: rgb(0.47, 0.56, 0.67),
        });
      }
      drawRightAlignedText("Total", y, 8.8, fontBold, rgb(0.34, 0.42, 0.52));
      y -= 8;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: pageWidth - marginX, y },
        thickness: 0.7,
        color: rgb(0.85, 0.89, 0.94),
      });
      y -= 8;
    };

    const drawHeader = (continuation: boolean): void => {
      const title = continuation ? "Bitacora de ruta (continuacion)" : "Bitacora de ruta";
      const dateText = new Date().toLocaleDateString("es-MX", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      page.drawText(title, {
        x: marginX,
        y,
        size: 16,
        font: fontBold,
        color: rgb(0.09, 0.18, 0.32),
      });
      y -= 20;
      page.drawText(`Ruta: ${routeName}`, {
        x: marginX,
        y,
        size: 11,
        font: fontBold,
        color: rgb(0.15, 0.28, 0.45),
      });
      y -= 14;
      page.drawText(`Fecha: ${dateText} | Pedidos: ${orders.length} | Pagina: ${pageNumber}`, {
        x: marginX,
        y,
        size: 9.5,
        font: fontRegular,
        color: rgb(0.35, 0.42, 0.52),
      });
      y -= 10;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: pageWidth - marginX, y },
        thickness: 0.8,
        color: rgb(0.82, 0.86, 0.92),
      });
      y -= 12;
      drawListHeader();
    };

    const ensureSpace = (needed: number): void => {
      if (y - needed >= marginBottom) return;
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      pageNumber += 1;
      y = pageHeight - marginTop;
      drawHeader(true);
    };

    drawHeader(false);
    const sortedOrders = [...orders].sort((a, b) =>
      this.customerName(a.customer_id).localeCompare(this.customerName(b.customer_id), "es-MX")
    );

    for (let index = 0; index < sortedOrders.length; index += 1) {
      const order = sortedOrders[index];
      const customer = this.customerName(order.customer_id);
      const customerCompact = this.truncatePdfText(customer, fontBold, 10.2, Math.max(72, productsColRight - customerX - 8));
      const itemsCount = this.routeBitacoraItemsCount(order);
      const productsText = `${itemsCount} producto${itemsCount === 1 ? "" : "s"}`;
      const orderTotal = this.tableOrderClientTotal(order);
      const detailLines: string[] = [];

      if (config.includeCustomerContact) {
        detailLines.push(`WhatsApp: ${this.customerWhatsApp(order.customer_id)}`);
      }
      if (config.includeProductDetail) {
        const detailEntries = this.buildRouteBitacoraDetailEntries(order, config.includeProductPrices);
        if (detailEntries.length > 0) {
          detailLines.push(...this.wrapPdfEntries(detailEntries, fontRegular, 7.6, detailMaxWidth));
        }
      }

      const detailBlockHeight = detailLines.length > 0 ? (detailLines.length * 9) + 3 : 0;
      const rowHeight = 24 + detailBlockHeight;
      routeGrandTotal += orderTotal;

      ensureSpace(rowHeight + 2);
      const rowTop = y;
      const rowBottom = rowTop - rowHeight;
      const textY = rowTop - 16;
      const checkboxY = rowTop - ((24 + checkboxSize) / 2);

      page.drawRectangle({
        x: checkboxX,
        y: checkboxY,
        width: checkboxSize,
        height: checkboxSize,
        borderWidth: 0.8,
        borderColor: rgb(0.72, 0.78, 0.86),
        color: rgb(1, 1, 1),
      });
      page.drawText(String(index + 1), {
        x: indexX,
        y: textY,
        size: 8.6,
        font: fontRegular,
        color: rgb(0.47, 0.56, 0.67),
      });
      page.drawText(customerCompact, {
        x: customerX,
        y: textY,
        size: 10.2,
        font: fontBold,
        color: rgb(0.1, 0.17, 0.27),
      });
      if (config.includeProductCount) {
        const productsWidth = fontRegular.widthOfTextAtSize(productsText, 8.2);
        page.drawText(productsText, {
          x: productsColRight - productsWidth,
          y: textY + 0.6,
          size: 8.2,
          font: fontRegular,
          color: rgb(0.52, 0.59, 0.69),
        });
      }
      drawRightAlignedText(this.formatCurrency(orderTotal), textY, 10, fontBold);

      if (detailLines.length > 0) {
        let detailY = textY - 9;
        for (const line of detailLines) {
          page.drawText(this.truncatePdfText(line, fontRegular, 7.6, detailMaxWidth), {
            x: customerX + 2,
            y: detailY,
            size: 7.6,
            font: fontRegular,
            color: rgb(0.46, 0.54, 0.64),
          });
          detailY -= 9;
        }
      }

      page.drawLine({
        start: { x: marginX, y: rowBottom },
        end: { x: pageWidth - marginX, y: rowBottom },
        thickness: 0.6,
        color: rgb(0.9, 0.92, 0.95),
      });
      y = rowBottom;
    }

    ensureSpace(34);
    page.drawLine({
      start: { x: marginX, y },
      end: { x: pageWidth - marginX, y },
      thickness: 0.9,
      color: rgb(0.78, 0.83, 0.9),
    });
    y -= 18;
    drawRightAlignedText(`Total: ${this.formatCurrency(routeGrandTotal)}`, y, 13, fontBold, rgb(0.08, 0.35, 0.2));

    const bytes = await pdfDoc.save();
    const safeBytes = new Uint8Array(bytes);
    return new Blob([safeBytes], { type: "application/pdf" });
  }

  private customerWhatsApp(customerId: string): string {
    const value = (this.customers.getById(customerId)?.whatsapp || "").trim();
    return value || "sin dato";
  }

  private buildRouteBitacoraDetailEntries(order: Order, includePrices: boolean): string[] {
    const chunks: string[] = [];
    for (const item of order.items || []) {
      if (["cancelado", "devuelto"].includes(item.state)) continue;
      const qtyRaw = Number(item.quantity ?? 0);
      const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.max(1, Math.trunc(qtyRaw)) : 1;
      const title = (item.title || "Producto sin nombre").trim();
      const base = `${qty}x ${title}`;
      if (includePrices) {
        const unitRaw = Number(item.price_clienta ?? item.price_public ?? 0);
        const unit = Number.isFinite(unitRaw) && unitRaw > 0 ? unitRaw : 0;
        chunks.push(unit > 0 ? `${base} (${this.formatCurrency(unit)} c/u)` : base);
      } else {
        chunks.push(base);
      }
    }
    return chunks;
  }

  private wrapPdfEntries(entries: string[], font: PDFFont, size: number, maxWidth: number): string[] {
    const normalizedEntries = entries.map((entry) => entry.trim()).filter(Boolean);
    if (normalizedEntries.length === 0) return [];
    const lines: string[] = [];
    let current = "";
    for (const entry of normalizedEntries) {
      const candidate = current ? `${current}, ${entry}` : entry;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }

      if (!current) {
        lines.push(this.truncatePdfText(entry, font, size, maxWidth));
      } else {
        lines.push(current);
        if (font.widthOfTextAtSize(entry, size) <= maxWidth) {
          current = entry;
        } else {
          lines.push(this.truncatePdfText(entry, font, size, maxWidth));
          current = "";
        }
      }
    }

    if (current) {
      lines.push(current);
    }
    return lines;
  }

  private routeBitacoraItemsCount(order: Order): number {
    let total = 0;
    for (const item of order.items || []) {
      if (["cancelado", "devuelto"].includes(item.state)) continue;
      const qtyRaw = Number(item.quantity ?? 0);
      const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.max(1, Math.trunc(qtyRaw)) : 1;
      total += qty;
    }
    return total;
  }

  private truncatePdfText(value: string, font: PDFFont, size: number, maxWidth: number): string {
    const normalized = (value || "").trim();
    if (!normalized) return "";
    if (font.widthOfTextAtSize(normalized, size) <= maxWidth) return normalized;
    let current = normalized;
    while (current.length > 0 && font.widthOfTextAtSize(`${current}...`, size) > maxWidth) {
      current = current.slice(0, -1);
    }
    return current ? `${current}...` : "...";
  }

  private slugifyForFileName(value: string): string {
    const base = String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return base || "sin-ruta";
  }

  private async buildSalesNoteImage(order: Order, rows: SalesNoteRow[]): Promise<Blob> {
    await this.ensureSalesNoteImageSourcesReady(rows);
    const imageResults = await Promise.all(rows.map((row) => this.loadSalesNoteRowImage(row)));
    const imageByRowId = new Map<string, HTMLImageElement | null>();
    for (const result of imageResults) {
      imageByRowId.set(result.rowId, result.image);
    }

    const subtotal = rows.reduce((sum, row) => sum + row.lineTotal, 0);
    const discount = Math.min(subtotal, this.orderDiscountAmount(order));
    const shippingFee = this.orderShippingFee(order);
    const totalAmount = Math.max(0, subtotal - discount + shippingFee);
    const balanceDue = this.salesNoteBalanceDue(order, totalAmount);
    return this.salesNoteRender.buildSalesNoteImage({
      orderDate: salesNoteOrderDate(order),
      orderId: order.order_id,
      businessId: normalizeBusinessId(order.business_id),
      customerName: this.customerName(order.customer_id),
      rows: rows.map((row) => ({
        rowId: row.rowId,
        title: row.title,
        variant: row.variant || null,
        color: row.color || null,
        qty: row.qty,
        unitPrice: row.unitPrice,
        finalUnitPrice: row.finalUnitPrice,
        discountPct: row.discountPct,
        lineTotal: row.lineTotal,
        imageUrl: row.imageUrl || null,
      })),
      discountAmount: discount,
      shippingFee,
      balanceDue,
      resolveRowImage: async (row) => imageByRowId.get(row.rowId) ?? null,
    });
  }

  private salesNoteDiscountPct(rawPct: unknown, finalPrice: number | null, clientaPrice: number): number | null {
    return resolveSalesNoteDiscountPct(rawPct, finalPrice, clientaPrice);
  }

  private toSalesNotePositiveNumber(value: unknown): number | null {
    const n = Number(typeof value === "string" ? value.replace(/,/g, "").trim() : value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Number(n.toFixed(2));
  }

  private itemImage(item: OrderItem): string | null {
    return this.resolveItemImage(item);
  }

  private resolveItemImage(item: OrderItem): string | null {
    if (item.image_url) return item.image_url;

    if (item.source === "inventario" && item.inventory_id) {
      return this.inventoryById().get(item.inventory_id)?.image_urls?.[0] || null;
    }

    if (item.source === "catalogo" && item.product_id) {
      const doc = this.catalogById().get(item.product_id) || null;
      if (!doc) return null;
      const listing: any = doc.listing || { items: [] };
      const variant = (listing.items || []).find((entry: any) => (entry.variant_name || "") === (item.variant || "")) || null;
      const colorImage = this.resolveColorImage(doc, item.color);
      return colorImage || variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
    }

    return null;
  }

  private async ensureSalesNoteImageSourcesReady(rows: SalesNoteRow[]): Promise<void> {
    const tasks: Promise<void>[] = [];

    if (!this.inventoryLoaded() || this.inventory.items().length === 0) {
      tasks.push(
        this.inventory
          .loadFromFirestore()
          .catch(() => undefined)
          .then(() => {
            this.inventoryLoaded.set(true);
          }),
      );
    }

    const normalizedProductIds = rows
      .map((row) => row.item.product_id || "")
      .map((value) => value.trim())
      .filter(Boolean)
      .filter((productId) => !productId.startsWith("catalogo_"));

    if (!this.catalogLoaded() || normalizedProductIds.some((productId) => !this.catalogById().has(productId))) {
      tasks.push(this.loadSalesNoteCatalogDocs(normalizedProductIds));
    }

    if (tasks.length > 0) await Promise.all(tasks);
  }

  private async loadSalesNoteCatalogDocs(productIds: string[]): Promise<void> {
    const current = new Map(this.catalogById());
    try {
      if (!this.catalogLoaded()) {
        const docs = await this.catalog.loadAllValidated("bm");
        for (const doc of docs) current.set(doc.normalized_id, doc as NormalizedListingDoc);
        this.catalogLoaded.set(true);
      }

      const uniqueIds = [...new Set(productIds)].filter((productId) => !current.has(productId));
      await Promise.all(
        uniqueIds.map(async (productId) => {
          try {
            const doc = await this.catalog.getById(productId);
            current.set(doc.normalized_id, doc as NormalizedListingDoc);
          } catch {
            // Some order items point to catalog_products, not normalized_listings.
          }
        }),
      );
    } catch {
      this.catalogLoaded.set(true);
    } finally {
      this.catalogRows.set([...current.values()]);
    }
  }

  private async loadSalesNoteRowImage(row: SalesNoteRow): Promise<{ rowId: string; image: HTMLImageElement | null }> {
    const candidates = this.salesNoteImageCandidates(row);
    return {
      rowId: row.rowId,
      image: await this.loadSalesNoteImageCandidates(candidates),
    };
  }

  private async loadSalesNoteImageCandidates(candidates: string[]): Promise<HTMLImageElement | null> {
    if (candidates.length === 0) return null;
    const attempts = candidates.map(async (candidate) => {
      const image = await this.loadNoteImageWithRetries(candidate, 2);
      if (!image) throw new Error("image_not_loaded");
      return image;
    });
    try {
      return await this.withTimeout(Promise.any(attempts), 20000, "Tiempo de espera agotado al descargar imagen.");
    } catch {
      return null;
    }
  }

  private async loadNoteImageWithRetries(url: string, maxAttempts: number): Promise<HTMLImageElement | null> {
    const attempts = Math.max(1, Math.trunc(maxAttempts || 1));
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const image = await this.loadNoteImage(url);
      if (image) return image;
      if (attempt < attempts) await this.sleep(180 * attempt);
    }
    return null;
  }

  private salesNoteImageCandidates(row: SalesNoteRow): string[] {
    const item = row.item;
    const candidates: Array<string | null | undefined> = [
      row.imageUrl,
      item.image_url,
      this.resolveItemImage(item),
      this.resolveSalesNoteCatalogImage(item),
      this.resolveSalesNoteInventoryImage(item),
      this.resolveSalesNoteImageByLabel(item),
    ];
    return this.uniqueNoteImageCandidates(candidates);
  }

  private resolveSalesNoteCatalogImage(item: OrderItem): string | null {
    const productId = (item.product_id || "").trim();
    if (!productId) return null;
    const doc = this.catalogById().get(productId) || null;
    if (!doc) return null;
    const listing: any = doc.listing || { items: [] };
    const targetVariant = (item.variant || "").trim().toLowerCase();
    const variant = (listing.items || []).find((entry: any) => {
      const variantName = String(entry?.variant_name || "").trim().toLowerCase();
      return variantName && variantName === targetVariant;
    }) || (listing.items || [])[0] || null;
    const colorImage = this.resolveColorImage(doc, item.color);
    return colorImage || variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
  }

  private resolveSalesNoteInventoryImage(item: OrderItem): string | null {
    const inventoryId = (item.inventory_id || "").trim();
    if (!inventoryId) return null;
    return this.inventoryById().get(inventoryId)?.image_urls?.[0] || null;
  }

  private resolveSalesNoteImageByLabel(item: OrderItem): string | null {
    const title = String(item.title || "").trim().toLowerCase();
    if (!title) return null;
    const variant = String(item.variant || "").trim().toLowerCase();
    const color = String(item.color || "").trim().toLowerCase();

    const invHit = this.inventory.items().find((row) => {
      const rowTitle = String(row.title || "").trim().toLowerCase();
      if (!rowTitle || rowTitle !== title) return false;
      if (variant && String(row.variant_name || row.size_label || "").trim().toLowerCase() !== variant) return false;
      if (color && String(row.color_name || "").trim().toLowerCase() !== color) return false;
      return true;
    });
    if (invHit?.image_urls?.[0]) return invHit.image_urls[0];

    for (const doc of this.catalogRows()) {
      const listing: any = doc.listing || { items: [] };
      const listingTitle = String(listing.title || "").trim().toLowerCase();
      if (!listingTitle || listingTitle !== title) continue;

      const variantRows = Array.isArray(listing.items) ? listing.items : [];
      const variantRow = variantRows.find((entry: any) => {
        const variantName = String(entry?.variant_name || "").trim().toLowerCase();
        return !variant || variantName === variant;
      }) || variantRows[0] || null;
      if (!variantRow) continue;
      const colorImage = this.resolveColorImage(doc, item.color);
      const image = colorImage || variantRow.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
      if (image) return image;
    }

    return null;
  }

  private resolveColorImage(doc: NormalizedListingDoc, colorName: string | null | undefined): string | null {
    const target = (colorName || "").trim().toLowerCase();
    if (!target) return null;
    return (doc.product_colors || []).find((color) => (color.name || "").trim().toLowerCase() === target)?.image_url || null;
  }

  private uniqueNoteImageCandidates(values: Array<string | null | undefined>): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of values) {
      const normalized = this.normalizeNoteImageUrl(raw);
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
    return out;
  }

  private normalizeNoteImageUrl(value: string | null | undefined): string | null {
    const raw = String(value || "").trim();
    if (!raw) return null;
    if (raw.startsWith("data:") || raw.startsWith("blob:")) return raw;
    if (raw.startsWith("//")) return `${window.location.protocol}${raw}`;
    if (raw.startsWith("gs://")) {
      const gsPath = raw.slice("gs://".length);
      const firstSlash = gsPath.indexOf("/");
      if (firstSlash <= 0) return null;
      const bucket = gsPath.slice(0, firstSlash);
      const objectPath = gsPath.slice(firstSlash + 1);
      const firebaseUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(objectPath)}?alt=media`;
      return this.toStorageProxyUrl(firebaseUrl);
    }
    return this.toStorageProxyUrl(raw);
  }

  private toStorageProxyUrl(url: string): string {
    try {
      const parsed = new URL(url, window.location.origin);
      if (!parsed.hostname.includes("firebasestorage.googleapis.com")) return parsed.toString();
      return `/__storage_proxy${parsed.pathname}${parsed.search}`;
    } catch {
      return url;
    }
  }

  private async loadNoteImage(url: string | null): Promise<HTMLImageElement | null> {
    if (!url) return null;
    const normalizedUrl = this.normalizeNoteImageUrl(url);
    if (!normalizedUrl) return null;

    const fromStorageSdk = await this.loadImageFromStorageBlob(normalizedUrl);
    if (fromStorageSdk) return fromStorageSdk;

    const fetched = await this.loadImageFromFetchBlob(normalizedUrl);
    if (fetched) return fetched;

    const directCors = await this.loadImageElement(normalizedUrl, true);
    if (directCors) return directCors;

    return null;
  }

  private looksLikeFirebaseStorageUrl(url: string): boolean {
    return (
      !!url
      && (
        url.startsWith("gs://")
        || url.includes("firebasestorage.googleapis.com/")
        || url.includes("storage.googleapis.com/")
      )
    );
  }

  private async loadImageFromStorageBlob(url: string): Promise<HTMLImageElement | null> {
    if (!this.looksLikeFirebaseStorageUrl(url)) return null;
    try {
      const blob = await this.withTimeout(
        getBlob(storageRef(STORAGE, url)),
        7000,
        "Tiempo de espera agotado al descargar imagen de Storage.",
      );
      if (!blob || blob.size <= 0) return null;
      const dataUrl = await this.blobToDataUrl(blob);
      return this.loadImageElement(dataUrl, false);
    } catch {
      return null;
    }
  }

  private async loadImageFromFetchBlob(url: string): Promise<HTMLImageElement | null> {
    const attempts: Array<{ credentials: RequestCredentials; mode: RequestMode }> = [
      { credentials: "include", mode: "cors" },
      { credentials: "omit", mode: "cors" },
    ];
    for (const attempt of attempts) {
      try {
        const response = await this.fetchWithTimeout(
          url,
          { mode: attempt.mode, credentials: attempt.credentials, cache: "force-cache" },
          6500,
        );
        if (!response.ok) continue;
        const blob = await response.blob();
        if (!blob || blob.size <= 0) continue;
        const dataUrl = await this.blobToDataUrl(blob);
        const image = await this.loadImageElement(dataUrl, false);
        if (image) return image;
      } catch {
        // Try the next image loading strategy.
      }
    }
    return null;
  }

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("No se pudo convertir imagen."));
      reader.readAsDataURL(blob);
    });
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.trunc(timeoutMs || 0)));
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadImageElement(url: string, withCrossOrigin: boolean, timeoutMs = 6000): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
      const image = new Image();
      let done = false;
      const finish = (value: HTMLImageElement | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), Math.max(1000, timeoutMs));
      if (withCrossOrigin) {
        image.crossOrigin = "anonymous";
        image.referrerPolicy = "no-referrer";
      }
      image.onload = () => finish(image);
      image.onerror = () => finish(null);
      image.src = url;
    });
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    const waitMs = Math.max(1000, Math.trunc(timeoutMs || 0));
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), waitMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private orderDiscountAmount(order: Order | null): number {
    const value = Number(order?.totals?.discount_amount ?? 0);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Number(value.toFixed(2));
  }

  private orderShippingFee(order: Order | null): number {
    const value = Number(order?.totals?.shipping_fee ?? 0);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Number(value.toFixed(2));
  }

  private salesNoteBalanceDue(order: Order, totalAmount: number): number {
    const safeTotal = Number(Math.max(0, Number(totalAmount || 0)).toFixed(2));
    const reportedBalance = Number(order.totals?.balance_due ?? 0);
    if (Number.isFinite(reportedBalance) && reportedBalance > 0) {
      return Number(reportedBalance.toFixed(2));
    }
    const paidRaw = Number(order.totals?.paid_amount ?? 0);
    const paidAmount = Number.isFinite(paidRaw) ? Math.max(0, paidRaw) : 0;
    const computedBalance = Number(Math.max(0, safeTotal - paidAmount).toFixed(2));
    if (computedBalance <= 0 && safeTotal > 0) {
      return safeTotal;
    }
    return computedBalance;
  }

  private formatCurrency(value: number): string {
    return new Intl.NumberFormat("es-MX", {
      style: "currency",
      currency: "MXN",
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  }

  private async downloadSalesNotesBundle(files: SalesNoteFile[], zipLabel: string, onFallback?: (message: string) => void): Promise<void> {
    if (files.length <= 0) return;
    if (files.length === 1) {
      const only = files[0];
      this.downloadBlob(only.blob, only.fileName);
      return;
    }

    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const file of files) {
        zip.file(file.fileName, file.blob);
      }
      const zipBlob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      this.downloadBlob(zipBlob, `${zipLabel}-${Date.now()}.zip`);
    } catch (error) {
      console.warn("[pedidos] No se pudo generar zip de notas, se descargaran por separado", error);
      onFallback?.("No se pudo preparar el ZIP. Se solicitaron las descargas por separado; revisa si el navegador las bloqueó.");
      for (const file of files) {
        this.downloadBlob(file.blob, file.fileName);
      }
    }
  }

  private downloadBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.trunc(ms))));
  }

  private observePillRows() {
    if (!this.pillsResizeObserver) return;
    this.pillsResizeObserver.disconnect();
    for (const rowRef of this.pillsRows.toArray()) {
      const row = rowRef.nativeElement;
      const orderId = row.dataset["orderId"];
      if (!orderId) continue;
      this.pillsResizeObserver.observe(row);
      this.recomputePillsForRow(row, orderId);
    }
  }

  private recomputeAllPills() {
    for (const rowRef of this.pillsRows?.toArray() || []) {
      const row = rowRef.nativeElement;
      const orderId = row.dataset["orderId"];
      if (!orderId) continue;
      this.recomputePillsForRow(row, orderId);
    }
  }

  private recomputePillsForRow(row: HTMLElement, orderId: string) {
    const order = this.filteredById().get(orderId);
    if (!order) return;

    const available = row.clientWidth;
    if (!available || order.items.length === 0) {
      this.visiblePillsByOrder.update((map) => (map[orderId] === 0 ? map : { ...map, [orderId]: 0 }));
      return;
    }

    const styles = getComputedStyle(row);
    const gap = Number.parseFloat(styles.columnGap || styles.gap || "5") || 5;
    const maxChipWidth = Math.max(90, Math.floor(available * 0.58));

    let visible = 0;
    let used = 0;
    for (let i = 0; i < order.items.length; i += 1) {
      const itemWidth = Math.min(this.measurePillWidth(order.items[i].title, false), maxChipWidth);
      const nextUsed = used + (visible > 0 ? gap : 0) + itemWidth;
      const remaining = order.items.length - (i + 1);
      let reserveForMore = 0;
      if (remaining > 0) {
        const moreWidth = this.measurePillWidth(`+${remaining}`, true);
        reserveForMore = (visible + 1 > 0 ? gap : 0) + moreWidth;
      }
      if (nextUsed + reserveForMore <= available) {
        used = nextUsed;
        visible += 1;
      } else {
        break;
      }
    }

    if (visible === 0) visible = 1;
    this.visiblePillsByOrder.update((map) => (map[orderId] === visible ? map : { ...map, [orderId]: visible }));
  }

  private measurePillWidth(text: string, isMore: boolean): number {
    if (!this.pillMeasureEl) {
      const node = document.createElement("span");
      node.className = "pill pill-measure";
      document.body.appendChild(node);
      this.pillMeasureEl = node;
    }
    this.pillMeasureEl.className = isMore ? "pill more pill-measure" : "pill pill-measure";
    this.pillMeasureEl.textContent = text;
    return Math.ceil(this.pillMeasureEl.getBoundingClientRect().width);
  }
}

const INCLUDE_CLOSED_KEY = "pedidos.include-closed.v1";

function readIncludeClosed(): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(INCLUDE_CLOSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeIncludeClosed(value: boolean): void {
  try {
    if (typeof window === "undefined") return;
    if (value) window.sessionStorage.setItem(INCLUDE_CLOSED_KEY, "1");
    else window.sessionStorage.removeItem(INCLUDE_CLOSED_KEY);
  } catch {
    // Almacenamiento bloqueado (modo privado): el filtro sigue funcionando en memoria.
  }
}
