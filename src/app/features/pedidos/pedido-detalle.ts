import { canCloseBySettlement, isTrulyClosed, isFullySettled } from "../../core/order-closure";
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, viewChild, computed, effect, inject, signal, ChangeDetectionStrategy, DestroyRef } from "@angular/core";
import { DatePipe, DecimalPipe, NgStyle, UpperCasePipe } from "@angular/common";
import { HttpErrorResponse } from "@angular/common/http";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, NavigationStart, Router, RouterLink } from "@angular/router";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { filter, lastValueFrom } from "rxjs";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { getBlob, ref as storageRef } from "firebase/storage";
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import * as QRCode from "qrcode";
import { CustomersService, Customer } from "../../core/customers.service";
import { SuppliersService } from "../../core/suppliers.service";
import { OrdersService, Order, OrderCollectionEvent, OrderEvent, OrderItem, OrderItemState, OrderStatus, PackageRecord, Incident, IncidentSeverity } from "../../core/orders.service";
import { RoutesService } from "../../core/routes.service";
import { LocalitiesService } from "../../core/localities.service";
import {
  InventoryItem,
  InventoryService,
  InventoryStockInsufficientError,
} from "../../core/inventory.service";
import { NormalizedListingsService, NormalizedListingDoc } from "../../core/normalized-listings.service";
import { SupplierOperationsService } from "../../core/supplier-operations.service";
import { isSupplierReceiptComplete } from "../../core/supplier-operation-state";
import { canMergePendingOrderItem, mergeEditedOrderItem, sameOrderItemProduct } from "../../core/order-item-merge";
import { ManualProductHistoryService, ManualProductEntry } from "../../core/manual-product-history.service";
import {
  CatalogProduct,
  CatalogProductIdentifierType,
  CatalogProductSearchResult,
  CatalogProductsService,
  catalogProductIdentifierLabel,
} from "../../core/catalog-products.service";
import { CatalogImportJobsService } from "../../core/catalog-import-jobs.service";
import { ReturnInventoryUnverifiedError, ReturnsService, ReturnDisposition, ReturnPaymentResolution, ReturnRecord } from "../../core/returns.service";
import { availableReturnQty, calculateOrderFinancials, netItemQty, returnedItemQty } from "../../core/order-financials";
import { FinanceAccount, FinanceService } from "../../core/finance.service";
import { BusinessScopeService } from "../../core/business-scope.service";
import { BusinessId, normalizeBusinessId } from "../../core/rbac.constants";
import { BarcodeProductLookupService, BarcodeProductMatch } from "../../core/barcode-product-lookup.service";
import { PhysicalBarcodeMode, PhysicalBarcodeScannerService } from "../../core/physical-barcode-scanner.service";
import { ApiError, UserAdminApiService } from "../../services/user-admin-api.service";
import { FIRESTORE } from "../../core/firebase.providers";
import { STORAGE } from "../../core/firebase-storage";
import { ActivityLogComponent } from "../../shared/components/activity-log/activity-log.component";
import { ClientaDiscountPanelComponent } from "../../shared/components/clienta-discount-panel/clienta-discount-panel.component";
import { OrderPromotionComponent } from "./order-promotion.component";
import {
  AddItemProductSelectionComponent,
  CatalogProductOption,
  ProductSelectionImage,
  ProvisionalProductOption,
} from "../../shared/components/add-item-product-selection/add-item-product-selection.component";
import { BarcodeScannerComponent } from "../../shared/barcode-scanner/barcode-scanner.component";
import { ImageZoomViewerComponent } from "../../shared/components/image-zoom-viewer/image-zoom-viewer.component";
import { VisualViewportSheet } from "../../shared/visual-viewport-sheet";
import { AuthzService } from "../../core/authz.service";
import { AuthService } from "../../core/auth.service";
import { DispatchOrderRow, RouteRunDoc, RouteRunsService } from "../../services/route-runs.service";
import { computeDiscountPctFromPrices, resolveSalesNoteDiscountPct, SalesNoteRenderService, salesNoteOrderDate } from "./sales-note-render.service";
import { CustomerFollowupsService } from "../../core/customer-followups.service";
import { ShipmentBusinessSummary, ShipmentItem, ShipmentsService } from "../../core/shipments.service";
import { OperationalExpenseReport, OperationalExpenseReportsService } from "../../core/operational-expense-reports.service";
import { PerfMetricsService, firebaseErrorCode } from "../../core/perf-metrics.service";
import { hasDeliveryEvidence, supplierReceiptBlocked } from "../../core/order-closure";
import { deliveryInventoryOpen, planPackageDelivery } from "../../core/delivery-inventory";

type SecondaryDependency =
  | "customers" | "suppliers" | "routes" | "localities" | "inventory"
  | "finance_accounts" | "expense_reports" | "supplier_operations";

const SECONDARY_DEPENDENCY_LABELS: Record<SecondaryDependency, string> = {
  customers: "clientas",
  suppliers: "proveedores",
  routes: "rutas",
  localities: "localidades",
  inventory: "inventario",
  finance_accounts: "cuentas de dinero",
  expense_reports: "reportes de gastos",
  supplier_operations: "recepciones de proveedor",
};

/** Ventana en la que el detalle reutiliza dependencias ya cargadas al volver a entrar. */
const SECONDARY_REUSE_MS = 2 * 60_000;
/** Por instancia de la app (servicios raíz): la reutilización nunca sobrevive a los datos. */
const secondaryLoadedAtByApp = new WeakMap<object, Map<string, number>>();

type EstadoConfirmacion = "pendiente" | "confirmado" | "sin_stock";

/** Resultados visibles por página en "Agregar producto"; "Ver más" muestra otros tantos. */
const SEARCH_RESULTS_PAGE = 20;
const CATALOG_LOCAL_SEARCH_DEBOUNCE_MS = 160;
const CATALOG_BACKEND_SEARCH_LIMIT = 20;

const CATALOG_ORDER_SEARCH_IDENTIFIER_TYPES: CatalogProductIdentifierType[] = [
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
];

type CatalogPriceTier = "clienta" | "manual";
type ReservedInventoryMutation = {
  inventoryId: string;
  orderItemId: string;
  qty: number;
  reserveKey: string;
  compensationKey: string;
};
type OrderItemPriceAudit = Pick<
  OrderItem,
  | "price_selected_tier"
  | "price_override_reason"
  | "price_override_by"
  | "price_override_at"
  | "price_override_from"
  | "price_override_to"
  | "price_override_below_cost"
>;

type ManualBelowCostAuthorizationInput = {
  title: string;
  clientaPrice: number;
  costPrice: number;
  quantity: number;
  reason: string;
};

type ProductCountsVm = {
  total: number;
  outOfStock: number;
  confirmed: number;
  pending: number;
  hasPending: boolean;
  canMagicConfirm: boolean;
  insufficient: number;
};

type ProductBulkActionProgress = {
  completed: number;
  total: number;
};

type SupplierBulkReceiptResult = {
  item: OrderItem;
  error: string | null;
};

type ProductCardVm = {
  item: OrderItem;
  cardId: string;
  imageUrl: string | null;
  isConfirmed: boolean;
  isOutOfStock: boolean;
  hasPartial: boolean;
  hasInsufficientStock: boolean;
  confirmedQty: number;
  draftConfirmedQty: number;
  quickConfirming: boolean;
  showSupplierReceive: boolean;
  itemActionLoading: boolean;
  returnedQty: number;
  netQty: number;
  isReturned: boolean;
};

type PackingRowVm = {
  item: OrderItem;
  qty: number;
  imageUrl: string | null;
  initials: string;
};

type PackingBoxVm = {
  pkg: PackageRecord;
  boxNumber: number;
  title: string;
  label: string;
  rows: PackingRowVm[];
  isActive: boolean;
  isMenuOpen: boolean;
  isMoveMode: boolean;
  isExpanded: boolean;
};

type PackingVm = {
  openBoxes: PackingBoxVm[];
  closedBoxes: PackingBoxVm[];
  unpackedRows: PackingRowVm[];
  unpackedCount: number;
  packedCount: number;
  confirmedPieces: number;
  progressPercent: number;
  canDispatch: boolean;
  canStartPacking: boolean;
  packBlockedCount: number;
  activeOpenBoxNumber: number | null;
  openBoxesCount: number;
  closedBoxesCount: number;
  totalBoxes: number;
};

type SupplierGroupVm = {
  supplierId: string | null;
  displayName: string;
  confirmedCount: number;
  outOfStockCount: number;
  pendingCount: number;
};

type SalesNoteRowVm = {
  item: OrderItem;
  qty: number;
  unitPrice: number;
  finalUnitPrice: number | null;
  discountPct: number | null;
  lineTotal: number;
  imageUrl: string | null;
};

type OrderViewVm = {
  customerName: string;
  routeName: string;
  statusLabel: string;
  phase: { actionId: string; label: string } | null;
  isPackingWorkflowPhase: boolean;
  canCreatePackages: boolean;
  packingAvailable: boolean;
  packingPending: boolean;
  canEditItems: boolean;
  canAddProducts: boolean;
  canViewFinancialSummary: boolean;
  orderBalanceDue: number;
  totals: { totalVenta: number; totalClienta: number; totalCosto: number; ganancia: number };
  totalItems: number;
  outOfStockItems: number;
  confirmedItems: number;
  pendingConfirmationItems: number;
  hasPendingItems: boolean;
  canMagicConfirm: boolean;
  insufficientItemsCount: number;
  shouldShowStockFab: boolean;
  totalPieces: number;
  confirmedPieces: number;
  outOfStockPieces: number;
  pendingPieces: number;
  resolvedPieces: number;
  confirmedPiecesPercent: number;
  allItemsResolved: boolean;
  confirmExistencesActionLabel: string;
  closedPackagesCount: number;
  packingBoxesCount: number;
  packedCount: number;
  unpackedCount: number;
  openBoxesCount: number;
  canDispatch: boolean;
  canStartPacking: boolean;
  packBlockedCount: number;
  packingProgressPercent: number;
  supplierTransitCandidatesCount: number;
};

type WaProgressStepId = "prepare" | "free" | "template";
type WaProgressStepState = "pending" | "active" | "done" | "failed";
type WaProgressRunState = "idle" | "running" | "success" | "error";

type WaProgressStep = {
  id: WaProgressStepId;
  label: string;
  state: WaProgressStepState;
  detail: string | null;
};

const CATALOG_QUERY_SYNONYMS: Record<string, string[]> = {
  legging: ["malla", "licra", "lycra", "pantalon de licra", "pants de licra"],
  malla: ["legging", "licra", "lycra", "pantalon de licra"],
  licra: ["legging", "malla", "lycra", "pantalon de licra"],
  lycra: ["licra", "legging", "malla"],
  pantalon: ["pants", "jogger", "jeans", "legging"],
  pants: ["pantalon", "jogger", "legging"],
  jogger: ["pantalon", "pants"],
  blusa: ["playera", "camisa", "top", "camiseta"],
  playera: ["blusa", "camiseta", "camisa", "top"],
  camisa: ["blusa", "playera", "camiseta"],
  top: ["blusa", "playera", "camiseta"],
  vestido: ["enterizo", "jumpsuit", "overall"],
  falda: ["minifalda", "maxifalda", "skirt"],
  short: ["shorts", "bermuda"],
  chamarra: ["chaqueta", "sudadera", "hoodie", "sweater"],
  sudadera: ["hoodie", "sweater", "chamarra"],
  tenis: ["sneaker", "zapatilla", "zapato deportivo"],
  sneaker: ["tenis", "zapatilla", "zapato deportivo"],
  zapato: ["zapatilla", "tenis", "sandalia", "bota"],
  sandalia: ["huarache", "chancla"],
  bolsa: ["bolso", "cartera", "crossbody", "bandolera", "mochila"],
  cartera: ["bolsa", "bolso", "crossbody"],
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  selector: "app-pedido-detalle",
  imports: [
    FormsModule,
    RouterLink,
    DatePipe,
    DecimalPipe,
    UpperCasePipe,
    NgStyle,
    ActivityLogComponent,
    ClientaDiscountPanelComponent,
    OrderPromotionComponent,
    AddItemProductSelectionComponent,
    BarcodeScannerComponent,
    ImageZoomViewerComponent,
  ],
  templateUrl: "./pedido-detalle.html",
  styleUrls: ["./pedido-detalle.css", "./pedido-detalle-fix03.css", "./pedido-editor-viewport.css"],
})
export default class PedidoDetallePage implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private orders = inject(OrdersService);
  private customers = inject(CustomersService);
  private followups = inject(CustomerFollowupsService);
  private suppliers = inject(SuppliersService);
  private rutas = inject(RoutesService);
  private localities = inject(LocalitiesService);
  private inventory = inject(InventoryService);
  private catalog = inject(NormalizedListingsService);
  private catalogProducts = inject(CatalogProductsService);
  private catalogImportJobs = inject(CatalogImportJobsService);
  private barcodeLookup = inject(BarcodeProductLookupService);
  private physicalBarcodeScanner = inject(PhysicalBarcodeScannerService);
  private supplierOperations = inject(SupplierOperationsService);
  readonly manualHistory = inject(ManualProductHistoryService);
  private returnsService = inject(ReturnsService);
  private finance = inject(FinanceService);
  private businessScope = inject(BusinessScopeService);
  private authz = inject(AuthzService);
  canRefundReturn = computed(() => this.authz.canCap("cap.payments.refund"));
  canCreateFinanceAccounts = computed(() => this.authz.canCap("cap.finance.accounts.create"));
  private auth = inject(AuthService);
  private salesNoteRender = inject(SalesNoteRenderService);
  private routeRuns = inject(RouteRunsService);
  private shipments = inject(ShipmentsService);
  private operationalExpenseReports = inject(OperationalExpenseReportsService);
  private destroyRef = inject(DestroyRef);
  private api = inject(UserAdminApiService);
  private perf = inject(PerfMetricsService);

  readonly physicalScannerMode = this.physicalBarcodeScanner.activeMode;
  readonly physicalScannerLastCode = this.physicalBarcodeScanner.lastCode;

  @ViewChild("incidentsSection") incidentsSection?: ElementRef<HTMLElement>;
  @ViewChild("packagesSection") packagesSection?: ElementRef<HTMLElement>;
  @ViewChild("timelineSection") timelineSection?: ElementRef<HTMLElement>;
  @ViewChild("productSearchInput") productSearchInput?: ElementRef<HTMLInputElement>;
  @ViewChild("manualTitleInput") manualTitleInput?: ElementRef<HTMLInputElement>;
  @ViewChild("clientaDiscountButton") clientaDiscountButton?: ElementRef<HTMLButtonElement>;
  @ViewChild("addItemDiscountDialog") addItemDiscountDialog?: ElementRef<HTMLElement>;
  @ViewChild(AddItemProductSelectionComponent) addItemProductSelection?: AddItemProductSelectionComponent;
  @ViewChild("pageHead") pageHead?: ElementRef<HTMLElement>;
  private readonly onAnyScroll = () => {
    // Con una hoja abierta el documento está fijo: el scroll es interno de la hoja.
    if (this.overlayOpen()) return;
    const scrollingEl = document.scrollingElement as HTMLElement | null;
    const scrollTop = Math.max(
      window.scrollY || 0,
      scrollingEl?.scrollTop || 0,
      document.documentElement.scrollTop || 0,
      document.body.scrollTop || 0,
    );
    this.updateStickyByScroll(scrollTop);
  };
  private readonly onVisibilityChange = () => {
    if (document.visibilityState !== "visible") return;
    void this.refreshAddItemSources({ onlyWhenModalOpen: true });
  };
  private readonly onWindowFocus = () => {
    void this.refreshAddItemSources({ onlyWhenModalOpen: true });
  };
  readonly skeletonRows = [1, 2, 3, 4] as const;

  orderId = signal<string>("");
  error = signal<string | null>(null);
  initialHydration = signal(true);
  /** Estado de cada dependencia secundaria; no bloquea el render del pedido. */
  readonly dependencyState = signal<Partial<Record<SecondaryDependency, "loading" | "ready" | "error">>>({});
  readonly supplierOpsReady = computed(() => this.dependencyState()["supplier_operations"] === "ready");
  readonly dependencyErrors = computed(() =>
    (Object.entries(this.dependencyState()) as Array<[SecondaryDependency, string]>)
      .filter(([, state]) => state === "error")
      .map(([dep]) => SECONDARY_DEPENDENCY_LABELS[dep]),
  );
  private lastInventoryBlockedAlertAt = 0;
  private inventoryMutationSequence = 0;

  order = computed<Order | null>(() => this.orders.getById(this.orderId()));
  incidents = signal<Incident[]>([]);
  openIncidents = computed(() => this.incidents().filter((inc) => inc.status === "open"));
  resolvedIncidents = computed(() => this.incidents().filter((inc) => inc.status === "resolved"));
  events = signal<OrderEvent[]>([]);
  /** FIX 03B-1: caja en proceso de entrega (evita doble registro por toques repetidos). */
  deliveringPackageId = signal<string | null>(null);
  /** Pedido cuya entrega se guardó en esta sesión sin poder ajustar el inventario. */
  private deliveryInventorySyncFailedFor = signal<string | null>(null);
  retryingDeliveryInventory = signal(false);
  /** FIX 03B-1.1: resolución supervisada del ajuste de inventario (solo administración). */
  deliveryInventoryResolveOpen = signal(false);
  deliveryInventoryResolveNote = signal("");
  resolvingDeliveryInventory = signal(false);
  deliveryInventoryResolveError = signal<string | null>(null);
  canResolveDeliveryInventory = computed(() => {
    const roleId = this.authz.currentUserSig()?.roleId;
    return roleId === "admin" || roleId === "super_admin";
  });
  eventsCursor = signal<any>(null);
  eventsLoading = signal(false);
  eventsHasMore = signal(true);
  confirmQtyDraft = signal<Record<string, number>>({});
  debugMode = signal(false);
  userRole = signal("admin");
  copiedOrderId = signal(false);
  orderHeadMenuOpen = signal(false);
  moreActionsSheetOpen = signal(false);
  activeTab = signal<"incidencias" | "productos" | "paquetes" | "bitacora">("productos");
  actionToast = signal<string | null>(null);
  productBulkActionSaving = signal(false);
  productBulkActionProgress = signal<ProductBulkActionProgress | null>(null);
  operationsSheetOpen = signal(false);
  operationalDestination = signal<"durango" | "gdl" | "otro">("durango");
  operationalCustomDestination = signal("");
  operationalNotes = signal("");
  savingOperationalAction = signal(false);
  changeCustomerModalOpen = signal(false);
  changeCustomerQuery = signal("");
  changeCustomerSelectedId = signal<string | null>(null);
  changeCustomerSaving = signal(false);
  changeCustomerError = signal<string | null>(null);
  deletingOrder = signal(false);
  popupAlertOpen = signal(false);
  popupAlertTitle = signal("Aviso");
  popupAlertMessage = signal("");
  popupConfirmOpen = signal(false);
  popupConfirmTitle = signal("Confirmar accion");
  popupConfirmMessage = signal("");
  popupConfirmConfirmLabel = signal("Aceptar");
  popupConfirmCancelLabel = signal("Cancelar");
  popupConfirmDanger = signal(false);
  lateAddNoteModalOpen = signal(false);
  lateAddNoteTitle = signal("Alta fuera de flujo");
  lateAddNoteMessage = signal("");
  lateAddNoteValue = signal("");
  lateAddNoteError = signal<string | null>(null);
  showStickyFooter = signal(false);
  private readonly orderBar = viewChild<ElementRef<HTMLElement>>("orderBar");
  private readonly measureOrderBar = effect((onCleanup) => {
    const bar = this.orderBar()?.nativeElement;
    const page = bar?.closest<HTMLElement>(".page");
    if (!bar || !page || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const height = bar.offsetHeight + "px";
        if (page.style.getPropertyValue("--order-bar-height") !== height) {
          page.style.setProperty("--order-bar-height", height);
        }
      });
    });
    observer.observe(bar, { box: "border-box" });
    onCleanup(() => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      page.style.removeProperty("--order-bar-height");
    });
  });
  showStickyHeader = signal(false);
  productStockFilter = signal<"all" | "out_of_stock" | "confirmed" | "pending">("all");
  showStockFab = signal(false);
  quickConfirming = signal<Record<string, boolean>>({});
  itemActionLoading = signal<Record<string, boolean>>({});
  imagePreviewUrl = signal<string | null>(null);
  /** Visor de fotografías (búsqueda y tarjetas). */
  readonly imageViewer = signal<{ images: string[]; index: number; label: string } | null>(null);
  imagePreviewLoading = signal(false);
  openProductMenuId = signal<string | null>(null);
  productsMenuOpen = signal(false);
  promotionOpen = signal(false);
  generatingSalesNote = signal(false);
  sendingWaNote       = signal(false);
  waNoteSent          = signal<{ ok: boolean; msg?: string } | null>(null);
  waProgressState = signal<WaProgressRunState>("idle");
  waProgressSteps = signal<WaProgressStep[]>(this.createInitialWaProgressSteps());
  waProgressVisible = computed(() => this.waProgressState() !== "idle");
  waProgressDetail = computed(() => {
    const waResult = this.waNoteSent();
    if (waResult?.msg) return waResult.msg;
    const steps = this.waProgressSteps();
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].state === "active" && steps[i].detail) return String(steps[i].detail);
    }
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].state === "failed" && steps[i].detail) return String(steps[i].detail);
    }
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].state === "done" && steps[i].detail) return String(steps[i].detail);
    }
    if (this.waProgressState() === "success") return "Flujo completado.";
    if (this.waProgressState() === "error") return "No se pudo completar el envio.";
    return "Preparando envio.";
  });

  incidentModalOpen = signal(false);
  incidentType = signal("GENERAL");
  incidentTypeOptions = ["GENERAL", "STOCK", "CALIDAD", "LOGISTICA", "PAGO", "ENTREGA", "SISTEMA"] as const;
  incidentSeverity = signal<IncidentSeverity>("medium");
  incidentTitle = signal("");
  incidentReason = signal("");
  incidentAssignee = signal("");
  incidentSaving = signal(false);
  showResolvedIncidents = signal(false);

  resolveModalOpen = signal(false);
  resolveNote = signal("");
  resolveTarget = signal<Incident | null>(null);
  assignModalOpen = signal(false);
  assignTarget = signal<Incident | null>(null);

  uploadingEvidence = signal<Record<string, boolean>>({});
  uploadingItemImage = signal<Record<string, boolean>>({});

  plannedModalOpen = signal(false);
  plannedPackagesInput = signal(1);
  actionModalOpen = signal(false);
  actionContext = signal<{ actionId: string; label: string } | null>(null);
  actionError = signal<string | null>(null);
  actionSaving = signal(false);
  transitConfirmOpen = signal(false);
  readyForRouteSheetOpen = signal(false);
  readyForRouteRun = signal<RouteRunDoc | null>(null);
  readyForRouteLoading = signal(false);
  readyForRouteError = signal<string | null>(null);
  lateChangeApproved = signal(false);
  packingBusy = signal(false);
  activeOpenBoxId = signal<string | null>(null);
  openBoxMenuId = signal<string | null>(null);
  moveModeBoxId = signal<string | null>(null);
  deletePackageConfirmOpen = signal(false);
  deletePackageTargetId = signal<string | null>(null);
  createBoxConfirmOpen = signal(false);
  pendingAddItemId = signal<string | null>(null);
  qtyPickerOpen = signal(false);
  qtyPickerItemId = signal<string | null>(null);
  qtyPickerItemTitle = signal("");
  qtyPickerMax = signal(1);
  qtyPickerValue = signal(1);
  moveSheetOpen = signal(false);
  moveSheetPackageId = signal<string | null>(null);
  moveSheetItemId = signal<string | null>(null);
  moveSheetQty = signal(1);
  expandedClosedBoxes = signal<Record<string, boolean>>({});
  supplierEta = signal("");
  // ── Cierre de pedido / Registro de pago ──────────────────────────────────
  paymentModalOpen = signal(false);
  paymentAmount = signal("");
  paymentSaving = signal(false);
  paymentError = signal<string | null>(null);
  collectionSheetOpen = signal(false);
  collectionSheetOrder = signal<Order | null>(null);
  collectionSheetSource = signal<"sales_note" | "wa_sales_note">("sales_note");
  collectionReminderDate = signal("");
  collectionReminderNote = signal("");
  collectionReminderSaving = signal(false);
  collectionEvents = signal<OrderCollectionEvent[]>([]);
  collectionDecisionSaving = signal(false);
  expenseDecisionSaving = signal(false);
  discountModalOpen = signal(false);
  discountDraft = signal("");
  discountSaving = signal(false);
  discountError = signal<string | null>(null);
  shippingFeeModalOpen = signal(false);
  shippingFeeDraft = signal("");
  shippingFeeSaving = signal(false);
  shippingFeeError = signal<string | null>(null);
  // ─────────────────────────────────────────────────────────────────────────

  addItemModalOpen = signal(false);
  /**
   * Hojas con teclado ("Agregar/Editar producto", devolución) en móvil. En iOS el teclado
   * no encoge el viewport de layout: Safari desplaza el viewport visual. Restar solo el alto
   * del teclado dejaba el encabezado y el buscador por encima de lo visible y la página de
   * fondo podía desplazarse. Se reutiliza el patrón de FIX 02 (`VisualViewportSheet`): la
   * hoja sigue `offsetTop`/`height` del viewport visual y el documento queda fijo.
   */
  readonly overlayViewport = new VisualViewportSheet();
  private readonly overlayViewportEffect = effect(() => {
    const keyboardSheetOpen = this.addItemModalOpen() || this.returnModalOpen();
    if (keyboardSheetOpen) this.overlayViewport.open();
    else this.overlayViewport.close();
  });
  private readonly overlayViewportVarsEffect = effect((onCleanup) => {
    const top = this.overlayViewport.top();
    const height = this.overlayViewport.height();
    if (typeof document === "undefined") return;
    const root = document.documentElement.style;
    if (height === null) {
      root.removeProperty("--add-item-vv-top");
      root.removeProperty("--add-item-vv-height");
      return;
    }
    root.setProperty("--add-item-vv-top", `${top}px`);
    root.setProperty("--add-item-vv-height", `${height}px`);
    // Safari puede enfocar el campo antes de terminar de desplazar el teclado.
    const field = document.activeElement;
    if (!(field instanceof HTMLElement) || !field.closest(".product-editor-backdrop .sheet-body")) return;
    const frame = requestAnimationFrame(() => {
      if (!field.isConnected || field !== document.activeElement) return;
      const sheet = field.closest<HTMLElement>(".sheet-add-item-ios");
      const body = field.closest<HTMLElement>(".sheet-body");
      if (!sheet || !body) return;
      const scroller = getComputedStyle(sheet).overflowY === "auto" ? sheet : body;
      const area = scroller.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      if (rect.bottom > area.bottom - 6 || rect.top < area.top + 6) {
        scroller.scrollTop += (rect.top + rect.bottom - area.top - area.bottom) / 2;
      }
    });
    onCleanup(() => cancelAnimationFrame(frame));
  });
  /** Cualquier hoja, diálogo o visor abierto: la barra fija del pedido no compite con ellos. */
  readonly overlayOpen = computed(() =>
    this.addItemModalOpen() || this.returnModalOpen() || this.actionModalOpen() || this.paymentModalOpen()
    || this.moreActionsSheetOpen() || this.operationsSheetOpen() || this.imageViewer() !== null,
  );
  addItemSaving = signal(false);
  addItemSuccessMessage = signal<string | null>(null);
  addItemError = signal<string | null>(null);
  addItemProvisionalOption = signal<ProvisionalProductOption | null>(null);
  addItemProvisionalEditorOpen = signal(false);
  pendingNewItemImageFile = signal<File | null>(null);
  selectedCatalogSearchResult = signal<CatalogProductSearchResult | null>(null);
  officialItemVariant = signal("");
  officialItemColor = signal("");
  officialItemImage = signal<string | null>(null);
  officialItemVariantId = signal<string | null>(null);
  addItemMode = signal<"add" | "convert" | "edit">("add");
  crossBusinessCatalogMode = signal(false);
  convertTargetItemId = signal<string | null>(null);
  editTargetItemId = signal<string | null>(null);
  newItemSupplierId = signal<string | null>(null);
  newItemProductId = signal<string | null>(null);
  newItemSku = signal<string | null>(null);
  newItemVariantId = signal<string | null>(null);
  selectedPreviewHasColorImage = signal(true);

  pendingItems = computed(() => (this.order()?.items || []).filter((item) => item.state !== "entregado" && item.state !== "pagado"));
  totals = computed(() => {
    const financials = calculateOrderFinancials(this.order() || { items: [], totals: {} });
    return {
      totalVenta: financials.netPublic,
      totalClienta: financials.netClientBeforeDiscount,
      totalCosto: financials.netCost,
      ganancia: financials.grossProfit,
      devoluciones: financials.returnsAmount,
      brutoClienta: financials.grossClient,
      netoCobrar: financials.netAmount,
    };
  });

  newItemTitle = signal("");
  newItemSearch = signal("");
  newItemSource = signal<"catalogo" | "inventario" | "manual">("catalogo");

  // ── Historial / autocomplete de productos manuales ──────────────────
  manualSuggestionsOpen = signal(false);
  manualSuggestionsStyle = signal<Record<string, string>>({});
  readonly manualSuggestions = computed<ManualProductEntry[]>(() => {
    if (!this.isManualSource()) return [];
    const term = this.newItemTitle().trim();
    if (term.length < 2) return [];
    return this.manualHistory.search(term, this.orderBusinessId());
  });
  newItemVariant = signal("");
  newItemColor = signal("");
  newItemInventoryId = signal<string | null>(null);
  selectedInventoryItemSnapshot = signal<InventoryItem | null>(null);
  selectedInventoryAvailableOverride = signal<{ inventoryId: string; available: number } | null>(null);
  newItemQty = signal(1);
  newItemPricePublic = signal<number | null>(null);
  newItemPriceCost = signal<number | null>(null);
  private newItemCostEdited = signal(false);
  newItemPriceClienta = signal<number | null>(null);
  newItemDiscount = signal<number | null>(null);
  priceInputFocused = signal<"final" | "clienta" | "costo" | null>(null);
  priceInputDraft = signal<{ final: string; clienta: string; costo: string }>({
    final: "",
    clienta: "",
    costo: "",
  });
  supplierDiscountPct = signal<number | null>(null);
  supplierDiscountLabel = signal<string | null>(null);
  selectedPreview = signal<{ title: string; variant: string; color: string; image: string | null; source: string } | null>(null);
  selectedCatalogDoc = signal<NormalizedListingDoc | null>(null);
  selectedCatalogSourceImages = signal<readonly string[]>([]);
  selectedCatalogProduct = signal<CatalogProduct | null>(null);
  priceWarningOpen = signal(false);
  priceWarningProduct = signal<CatalogProduct | null>(null);
  priceWarningReason = signal<string | null>(null);
  priceWarningLatestImportLabel = signal<string | null>(null);
  priceWarningAckReason = signal<string | null>(null);
  private priceWarningResolver: ((decision: "review" | "use" | "cancel") => void) | null = null;
  catalogProductSuggestions = signal<CatalogProductSearchResult[]>([]);
  catalogProductSearching = signal(false);
  catalogProductSearchAttempted = signal(false);
  catalogProductSearchError = signal<string | null>(null);
  barcodeScannerOpen = signal(false);
  barcodeScannerMode = signal<"add" | "packing">("add");
  barcodeScannerBusy = signal(false);
  barcodeScannerMessage = signal<string | null>(null);
  barcodeMatches = signal<BarcodeProductMatch[]>([]);
  readonly barcodeSelectionRequired = computed(() => {
    const matches = this.barcodeMatches();
    return matches.length > 1 || matches.some((match) => match.selection_required);
  });
  barcodePendingCode = signal("");
  barcodeOcrFallbackAvailable = signal(false);
  private barcodeAliasSourceCode = signal("");
  private catalogProductSearchTimer: ReturnType<typeof setTimeout> | null = null;
  private catalogProductSearchRequest = 0;
  private catalogSourceImagesRequest = 0;
  catalogPriceTier = signal<CatalogPriceTier>("clienta");
  priceOverrideReason = signal("");
  priceOverrideError = signal<string | null>(null);
  private readonly manualBelowCostAuthorization = signal<string | null>(null);
  clientaDiscountOpen = signal(false);
  clientaDiscountMode = signal<"pct" | "fixed">("pct");
  clientaDiscountPct = signal(25);
  clientaDiscountFixed = signal(0);
  quickDiscountItemId = signal<string | null>(null);
  quickDiscountUpward = signal(false);
  quickDiscountLeftAlign = signal(true);
  quickDiscountMode = signal<"pct" | "fixed">("pct");
  quickDiscountPct = signal(25);
  quickDiscountFixed = signal(0);
  quickDiscountSaving = signal(false);
  readonly isManualSource = computed(() => this.newItemSource() === "manual");
  readonly isConvertMode = computed(() => this.addItemMode() === "convert");
  readonly isEditMode = computed(() => this.addItemMode() === "edit");
  readonly convertTargetItem = computed(() => {
    const id = this.convertTargetItemId();
    if (!id) return null;
    return (this.order()?.items || []).find((item) => item.item_id === id) || null;
  });
  readonly editTargetItem = computed(() => {
    const id = this.editTargetItemId();
    if (!id) return null;
    return (this.order()?.items || []).find((item) => item.item_id === id) || null;
  });
  inventoryLoaded = signal(false);
  inventorySourceLoading = signal(false);
  inventorySourceError = signal<string | null>(null);
  catalogLoaded = signal(false);
  catalogSourceLoading = signal(false);
  catalogSourceError = signal<string | null>(null);
  showProductList = signal(false);
  returnModalOpen = signal(false);
  returnTargetItem = signal<OrderItem | null>(null);
  returnQty = signal(1);
  returnDisposition = signal<ReturnDisposition>("available");
  returnReason = signal("");
  returnPaymentResolution = signal<ReturnPaymentResolution>("not_required");
  returnRefundAccountId = signal("");
  returnRefundMethod = signal("");
  returnRefundReference = signal("");
  returnSaving = signal(false);
  /** Un intento por apertura del formulario de devolución (idempotencia persistente). */
  private returnAttemptId: string | null = null;
  financeAccountsLoadError = signal<string | null>(null);
  creatingGeneralAccount = signal(false);
  financeAccounts = computed(() => {
    const currentOrder = this.order();
    if (!currentOrder) return [];
    const businessId = normalizeBusinessId(currentOrder.business_id);
    return this.finance.accounts().filter((account) => normalizeBusinessId(account.business_id) === businessId);
  });
  defaultReturnRefundAccount = computed(() => {
    const accounts = this.financeAccounts();
    return accounts.find((account) => this.isGeneralFinanceAccount(account))
      || (accounts.length === 1 ? accounts[0] : null);
  });
  async createGeneralAccount(): Promise<void> {
    if (!this.canCreateFinanceAccounts() || this.creatingGeneralAccount()) return;
    const currentOrder = this.order();
    if (!currentOrder) return;
    const businessId = normalizeBusinessId(currentOrder.business_id);

    // Si la General ya existe hay que usar esa, no crear una segunda: duplicar
    // la caja del negocio parte el saldo en dos cuentas que nadie concilia.
    const existing = this.finance.accounts().find(
      (account) => normalizeBusinessId(account.business_id) === businessId && this.isGeneralFinanceAccount(account),
    );
    if (existing) {
      this.returnRefundAccountId.set(existing.account_id);
      return;
    }

    this.creatingGeneralAccount.set(true);
    try {
      // Id determinista: aunque dos personas toquen el boton a la vez, escriben
      // sobre el mismo documento en vez de crear dos cuentas General.
      const accountId = await this.finance.saveAccount({
        account_id: businessId === "bm" ? "acc_caja_general" : `acc_${businessId}_general`,
        business_id: businessId,
        name: "General",
        balance: 0,
        notes: "Caja del negocio. Concilia el saldo desde Administracion.",
      });
      this.financeAccountsLoadError.set(null);
      this.returnRefundAccountId.set(accountId);
    } catch {
      this.financeAccountsLoadError.set("No se pudo crear la cuenta General.");
    } finally {
      this.creatingGeneralAccount.set(false);
    }
  }

  selectedReturnRefundAccount = computed(() => {
    const accountId = this.returnRefundAccountId();
    return this.financeAccounts().find((account) => account.account_id === accountId) || null;
  });
  private actionToastTimer: ReturnType<typeof setTimeout> | null = null;
  private waNoteTimer: ReturnType<typeof setTimeout> | null = null;
  private waProgressTimer: ReturnType<typeof setTimeout> | null = null;
  private waStatusPollSeq = 0;
  private addItemSourcesRefreshPromise: Promise<void> | null = null;
  private addItemCatalogLoadPromise: Promise<void> | null = null;
  private lastAddItemSourcesRefreshAt = 0;
  private popupAlertQueue: Array<{ title: string; message: string; resolve: () => void }> = [];
  private popupAlertResolver: (() => void) | null = null;
  private popupConfirmQueue: Array<{
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    danger: boolean;
    resolve: (confirmed: boolean) => void;
  }> = [];
  private popupConfirmResolver: ((confirmed: boolean) => void) | null = null;
  private lateAddNoteResolver: ((note: string | null) => void) | null = null;
  suppressProductBlur = signal(false);
  lockItemFields = signal(false);
  catalogVariantOptions = signal<string[]>([]);
  catalogColorOptions = signal<string[]>([]);
  /**
   * Sugerencias para «Asignar a» (texto libre): responsables ya usados en las incidencias de
   * este pedido y la persona en sesión. No consulta Firestore: la colección `admins` que se
   * leía antes está vacía y sin reglas, y listar `users` solo lo permite super_admin.
   */
  assigneeOptions = computed(() => {
    const user = this.authz.currentUserSig();
    const names = [
      ...this.incidents().map((incident) => incident.assigneeId ?? ""),
      user?.displayName || user?.username || "",
    ].map((name) => String(name).trim()).filter(Boolean);
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "es"));
  });
  supplierOptions = computed(() => this.suppliers.getActive());
  inventoryById = computed(() => {
    const map = new Map<string, InventoryItem>();
    for (const row of this.inventory.items()) map.set(row.inventory_id, row);
    return map;
  });
  selectedInventoryItem = computed(() => {
    const inventoryId = this.newItemInventoryId();
    if (!inventoryId) return null;
    const current = this.inventoryById().get(inventoryId);
    if (current) return current;
    const snapshot = this.selectedInventoryItemSnapshot();
    return snapshot?.inventory_id === inventoryId ? snapshot : null;
  });
  selectedInventoryAvailableQty = computed(() => {
    const item = this.selectedInventoryItem();
    if (!item) return null;
    const override = this.selectedInventoryAvailableOverride();
    return override?.inventoryId === item.inventory_id
      ? override.available
      : this.inventoryAvailableQty(item);
  });
  newItemQuantityMax = computed(() => {
    if (this.newItemSource() !== "inventario" || !this.newItemInventoryId()) return null;
    const available = this.selectedInventoryAvailableQty();
    if (available === null) return null;
    const target = this.isEditMode() ? this.editTargetItem() : null;
    const currentReserved = target?.source === "inventario"
      && target.inventory_id === this.newItemInventoryId()
      ? this.itemQuantity(target)
      : 0;
    return available + currentReserved;
  });
  newItemInventoryQuantityError = computed(() => {
    if (this.newItemSource() !== "inventario" || !this.newItemInventoryId()) return null;
    if (this.inventorySourceLoading()) return null;
    if (this.inventorySourceError()) return this.inventorySourceError();
    const item = this.selectedInventoryItem();
    if (!item) return "Este artículo ya no está disponible en inventario.";
    const maxQty = this.newItemQuantityMax() ?? 0;
    const qty = this.normalizedNewItemQty();
    if (maxQty <= 0) return "Este artículo ya no tiene piezas disponibles.";
    if (qty > maxQty) {
      return this.isEditMode()
        ? `Puedes dejar como máximo ${maxQty} pieza(s) en este pedido.`
        : `Solo hay ${maxQty} pieza(s) disponibles.`;
    }
    return null;
  });
  private itemImageByItemId = computed(() => {
    const map = new Map<string, string | null>();
    const currentOrder = this.order();
    if (!currentOrder) return map;
    for (const item of currentOrder.items || []) {
      map.set(item.item_id, this.resolveItemImage(item));
    }
    return map;
  });

  readonly changeCustomerSuggestions = computed<Customer[]>(() => {
    const term = this.normalizeSearchText(this.changeCustomerQuery());
    const rows = this.customers.customers();
    const matches = rows.filter((customer) => {
      if (!term) return true;
      const blob = [
        customer.first_name || "",
        customer.last_name || "",
        customer.whatsapp || "",
        customer.customer_id || "",
      ]
        .join(" ")
        .trim();
      return this.normalizeSearchText(blob).includes(term);
    });
    return matches.slice(0, 12);
  });

  inventorySearchActive = computed(() => (
    this.newItemSource() === "inventario" && this.normalizeSearchText(this.newItemSearch()).length >= 2
  ));
  /** Todas las coincidencias de inventario con piezas disponibles (sin tope silencioso). */
  inventoryMatches = computed(() => {
    if (!this.inventorySearchActive() || this.inventorySourceLoading() || this.inventorySourceError()) return [];
    const term = this.normalizeSearchText(this.newItemSearch());
    return this.inventory.items()
      .filter((item) => {
        const blob = this.normalizeSearchText([item.title, item.color_name || "", item.variant_name || "", item.size_label || ""].join(" "));
        return this.inventoryAvailableQty(item) > 0 && blob.includes(term);
      });
  });
  inventorySuggestions = computed(() => this.inventoryMatches().slice(0, this.searchVisibleLimit()));
  unavailableInventoryMatchesCount = computed(() => {
    if (!this.inventorySearchActive() || this.inventorySourceLoading() || this.inventorySourceError()) return 0;
    const term = this.normalizeSearchText(this.newItemSearch());
    return this.inventory.items().filter((item) => {
      const blob = this.normalizeSearchText([item.title, item.color_name || "", item.variant_name || "", item.size_label || ""].join(" "));
      return this.inventoryAvailableQty(item) <= 0 && blob.includes(term);
    }).length;
  });
  /** Busqueda en memoria sobre el catalogo BM (pedidos BM, pestana Catalogo). */
  catalogLocalSearchActive = computed(() => (
    this.newItemSource() === "catalogo"
    && !this.isCatalogoOrder()
    && !this.crossBusinessCatalogMode()
    && this.compactSearchText(this.newItemSearch()).length >= 2
  ));
  /**
   * Término con el que se buscó en el catálogo BM. Se actualiza con debounce: antes cada
   * pulsación recorría todo el catálogo (150–780 ms por tecla con CPU 4×).
   */
  private catalogSearchTerm = signal("");
  private catalogSearchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Cuántos resultados se muestran; "Ver más" lo amplía. */
  readonly searchVisibleLimit = signal(SEARCH_RESULTS_PAGE);
  /** El buscador del catálogo falló y se usó la búsqueda limitada por código. */
  readonly catalogSearchFallbackNotice = signal<string | null>(null);
  readonly catalogLocalSearchPending = computed(() =>
    this.catalogLocalSearchActive()
    && this.compactSearchText(this.newItemSearch()) !== this.compactSearchText(this.catalogSearchTerm()),
  );
  readonly catalogFiltersOpen = signal(false);
  readonly catalogFilters = signal({ supplier: "", category: "", year: "", stock: "" });
  readonly catalogAtLimit = computed(() => this.catalogRows().length >= 12000);
  readonly catalogFilterCount = computed(() => Object.values(this.catalogFilters()).filter(Boolean).length);

  setCatalogFilter(key: keyof ReturnType<typeof this.catalogFilters>, value: string): void {
    this.catalogFilters.update(previous => ({ ...previous, [key]: value }));
    this.searchVisibleLimit.set(SEARCH_RESULTS_PAGE);
  }

  clearCatalogFilters(): void {
    this.catalogFilters.set({ supplier: "", category: "", year: "", stock: "" });
    this.searchVisibleLimit.set(SEARCH_RESULTS_PAGE);
  }

  private catalogCode(value: string | undefined | null): string {
    return this.compactSearchText(value || "").replace(/ /g, "");
  }

  private catalogSearchIndex = computed(() => {
    const names = new Map<string, string>();
    return this.catalogRows().map(doc => {
      const listing = doc.listing;
      const supplier = doc.supplier_id || "";
      if (!names.has(supplier)) {
        names.set(supplier, supplier && this.suppliers.getById(supplier)?.display_name || "Sin proveedor identificado");
      }
      const vendor = names.get(supplier)!;
      const title = this.compactSearchText(listing?.title || "");
      const category = listing?.category_hint?.trim() || "";
      const date = this.toDate(doc.created_at);
      const year = date && Number.isFinite(date.getTime()) ? String(date.getFullYear()) : "Sin fecha";
      const supplierCode = this.catalogCode(listing?.supplierSku);
      const docBlob = this.compactSearchText([title, category, supplier ? vendor : "",
        ...this.getListingSemanticValues(listing), ...(listing?.attributes || []).map(a => a.value)].join(" "));
      const variants = (listing?.items || []).map(v => ({
        v, colors: this.getVariantColors(v).map(color => ({ color, term: this.compactSearchText(color) })),
        size: this.compactSearchText(v.variant_name || ""), sku: this.catalogCode(v.sku),
        base: this.compactSearchText([v.variant_name, v.sku].join(" ")),
      }));
      return { doc, title, docBlob, variants, supplier, supplierCode, vendor, category, year };
    });
  });

  readonly catalogFacets = computed(() => {
    const categories = new Set<string>();
    const years = new Set<string>();
    const suppliers = new Map<string, string>();
    for (const row of this.catalogSearchIndex()) {
      if (row.category) categories.add(row.category);
      years.add(row.year);
      if (row.supplier) suppliers.set(row.supplier, row.vendor);
    }
    return {
      categories: [...categories].sort((a, b) => a.localeCompare(b, "es")),
      years: [...years].sort((a, b) => b.localeCompare(a)),
      suppliers: [...suppliers].sort((a, b) => a[1].localeCompare(b[1], "es")),
    };
  });

  private catalogAvailability(v: any, color: string): string {
    const state = v.color_stock?.find((c: any) => c.color_name === color)?.stock_state
      ?? (v.color_stock?.length && color ? null : v.stock_state);
    if (state === "out_of_stock") return "Agotado";
    if (state === "last_pair") return "Último par";
    if (state === "in_stock") return "Disponible";
    return "Sin confirmar";
  }

  readonly catalogMatches = computed(() => {
    if (!this.catalogLocalSearchActive() || this.catalogLocalSearchPending()) return [];
    const query = this.catalogSearchTerm();
    const terms = this.buildCatalogSearchTerms(query);
    if (!terms.length) return [];
    const tokens = this.catalogQueryTokens(query);
    const words = new Set(this.compactSearchText(query).split(" "));
    const phrase = this.compactSearchText(query);
    const sku = this.catalogCode(query);
    const filter = this.catalogFilters();
    const rows = this.catalogSearchIndex();
    const exactCode = rows.some(r => r.supplierCode === sku || r.variants.some(v => v.sku === sku));
    const matches = [];
    for (const entry of rows) {
      const { doc, title, docBlob, vendor } = entry;
      if ((filter.year && entry.year !== filter.year) ||
          (filter.supplier && entry.supplier !== filter.supplier) ||
          (filter.category && entry.category !== filter.category)) continue;
      let best: { variant: NormalizedListingDoc["listing"]["items"][number]; color: string;
        score: number; stock: string } | undefined;
      const common = this.catalogBlobMatches(docBlob, terms);
      const requestedSize = !exactCode && entry.variants.some(r => r.size && words.has(r.size));
      const requestedColor = !exactCode && entry.variants.some(r => r.colors.some(c => words.has(c.term)));
      for (const row of entry.variants) {
        if (exactCode && entry.supplierCode !== sku && row.sku !== sku) continue;
        if (requestedSize && !words.has(row.size)) continue;
        for (const { color, term } of row.colors.length ? row.colors : [{ color: "", term: "" }]) {
          if (requestedColor && !words.has(term)) continue;
          const option = row.base + " " + term;
          if (!exactCode && !common && !this.catalogBlobMatches(option, terms)) continue;
          const stock = this.catalogAvailability(row.v, color);
          if (filter.stock && stock !== filter.stock) continue;
          const blob = docBlob + " " + option;
          const score = (row.sku === sku ? 500 : 0) + (title === phrase ? 200 : 0)
            + (tokens.length && tokens.every(t => blob.includes(t)) ? 100 : 0)
            + this.scoreCatalogMatch(title, blob, tokens, phrase)
            + Number(words.has(row.size)) + Number(words.has(term));
          if (!best || score > best.score) best = { variant: row.v, color, score, stock };
        }
      }
      if (best) matches.push({ ...best, doc, vendor, time: this.toMillis(doc.created_at) });
    }
    return matches.sort((a, b) => b.score - a.score || b.time - a.time);
  });

  readonly catalogSuggestions = computed(() => this.catalogMatches().slice(0, this.searchVisibleLimit()).map(m => ({
    ...m, date: this.dateShort(m.doc.created_at),
    image: this.resolveColorImage(m.doc, m.color) || m.variant.image_url || m.doc.cover_images?.[0] || m.doc.preview_image_url || null,
  })));

  showMoreSearchResults(): void {
    this.searchVisibleLimit.update((current) => current + SEARCH_RESULTS_PAGE);
  }

  private catalogRows = signal<NormalizedListingDoc[]>([]);
  private catalogById = computed(() => {
    const map = new Map<string, NormalizedListingDoc>();
    for (const doc of this.catalogRows()) map.set(doc.normalized_id, doc);
    return map;
  });

  readonly productCountsVm = computed<ProductCountsVm>(() => {
    const currentOrder = this.order();
    if (!currentOrder) {
      return {
        total: 0,
        outOfStock: 0,
        confirmed: 0,
        pending: 0,
        hasPending: false,
        canMagicConfirm: false,
        insufficient: 0,
      };
    }
    let outOfStock = 0;
    let confirmed = 0;
    let pending = 0;
    let insufficient = 0;
    for (const item of currentOrder.items || []) {
      const state = this.estado_confirmacion(item);
      if (state === "sin_stock") outOfStock += 1;
      else if (state === "confirmado") confirmed += 1;
      else pending += 1;
      if (this.hasInsufficientStock(item) || state === "sin_stock") insufficient += 1;
    }
    return {
      total: (currentOrder.items || []).length,
      outOfStock,
      confirmed,
      pending,
      hasPending: pending > 0,
      canMagicConfirm: this.canMagicConfirm(currentOrder),
      insufficient,
    };
  });

  readonly visibleProductCardsVm = computed<ProductCardVm[]>(() => {
    const currentOrder = this.order();
    if (!currentOrder) return [];
    const filter = this.productStockFilter();
    const isConfirmPhase = this.isConfirmItemsPhase(currentOrder);
    const quickMap = this.quickConfirming();
    const loadingMap = this.itemActionLoading();
    const rows: ProductCardVm[] = [];

    for (const item of currentOrder.items || []) {
      const state = this.estado_confirmacion(item);
      const isConfirmed = state === "confirmado";
      const isOutOfStock = state === "sin_stock";
      const isPending = state === "pendiente";
      if (filter === "out_of_stock" && !isOutOfStock) continue;
      if (filter === "confirmed" && !isConfirmed) continue;
      if (filter === "pending" && !isPending) continue;

      rows.push({
        item,
        cardId: `product-card-${item.item_id}`,
        imageUrl: this.itemImage(item),
        isConfirmed,
        isOutOfStock,
        hasPartial: isConfirmed && this.hasPartialConfirmation(item),
        hasInsufficientStock: this.hasInsufficientStock(item),
        confirmedQty: this.confirmedQty(item),
        draftConfirmedQty: this.getCardDraftConfirmedQty(item),
        quickConfirming: !!quickMap[item.item_id],
        showSupplierReceive: !supplierReceiptBlocked(currentOrder) && this.supplierOpsReady() && !isConfirmPhase && isConfirmed && this.isSupplierManagedItem(item) && !this.isSupplierItemReceived(currentOrder, item),
        itemActionLoading: !!loadingMap[item.item_id],
        returnedQty: returnedItemQty(item),
        netQty: netItemQty(item),
        isReturned: returnedItemQty(item) > 0 && netItemQty(item) === 0,
      });
    }
    return rows;
  });

  readonly supplierGroupsVm = computed<SupplierGroupVm[]>(() => {
    const currentOrder = this.order();
    if (!currentOrder || (currentOrder.items || []).length === 0) return [];
    const groups = this.groupedItemsBySupplier(currentOrder);
    return groups.map((group) => ({
      supplierId: group.supplierId,
      displayName: this.groupDisplayName(group),
      confirmedCount: this.groupConfirmedCount(group.items),
      outOfStockCount: this.groupOutOfStockCount(group.items),
      pendingCount: this.groupPendingCount(group.items),
    }));
  });

  readonly packingVm = computed<PackingVm | null>(() => {
    const currentOrder = this.order();
    if (!currentOrder) return null;
    const allPackages = currentOrder.packages || [];
    const orderedByCreate = [...allPackages].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const totalBoxes = orderedByCreate.length;
    const boxNumberById = new Map<string, number>();
    orderedByCreate.forEach((pkg, index) => boxNumberById.set(pkg.package_id, index + 1));
    const byItemId = new Map((currentOrder.items || []).map((item) => [item.item_id, item]));
    const activeId = this.activeOpenBoxId();
    const menuId = this.openBoxMenuId();
    const moveModeId = this.moveModeBoxId();
    const expandedMap = this.expandedClosedBoxes();

    const rowsForPackage = (pkg: PackageRecord): PackingRowVm[] =>
      this.packageItems(pkg)
        .map((entry) => {
          const item = byItemId.get(entry.orderItemId);
          if (!item || entry.qty <= 0) return null;
          return {
            item,
            qty: entry.qty,
            imageUrl: this.itemImage(item),
            initials: this.itemInitials(item),
          };
        })
        .filter((row): row is PackingRowVm => !!row);

    const openPackages = orderedByCreate.filter((pkg) => this.packageStatus(pkg) === "open");
    const openBoxes = openPackages.map((pkg, index) => {
      const boxNumber = boxNumberById.get(pkg.package_id) ?? (index + 1);
      return {
        pkg,
        boxNumber,
        title: `Caja ${boxNumber}`,
        label: `${boxNumber}/${Math.max(1, totalBoxes)}`,
        rows: rowsForPackage(pkg),
        isActive: activeId ? activeId === pkg.package_id : index === 0,
        isMenuOpen: menuId === pkg.package_id,
        isMoveMode: moveModeId === pkg.package_id,
        isExpanded: false,
      } as PackingBoxVm;
    });

    const closedPackages = [...allPackages]
      .filter((pkg) => this.packageStatus(pkg) === "closed")
      .sort((a, b) => {
        const aDate = new Date((a as any).closed_at || a.created_at).getTime();
        const bDate = new Date((b as any).closed_at || b.created_at).getTime();
        return aDate - bDate;
      });
    const closedBoxes = closedPackages.map((pkg, index) => {
      const boxNumber = boxNumberById.get(pkg.package_id) ?? (index + 1);
      return {
        pkg,
        boxNumber,
        title: `Caja ${boxNumber}`,
        label: `${boxNumber}/${Math.max(1, totalBoxes)}`,
        rows: rowsForPackage(pkg),
        isActive: false,
        isMenuOpen: false,
        isMoveMode: false,
        isExpanded: !!expandedMap[pkg.package_id],
      } as PackingBoxVm;
    });

    const unpackedRows = this.unpackedItems(currentOrder).map((row) => ({
      item: row.item,
      qty: row.qty,
      imageUrl: this.itemImage(row.item),
      initials: this.itemInitials(row.item),
    }));
    const unpackedCount = unpackedRows.reduce((sum, row) => sum + row.qty, 0);
    const confirmedPieces = this.confirmedPieces(currentOrder);
    const packedCount = this.packedCount(currentOrder);
    const progressPercent = confirmedPieces > 0
      ? Math.max(0, Math.min(100, Math.round((packedCount * 100) / confirmedPieces)))
      : 0;
    const activeOpen = openBoxes.find((box) => box.isActive) || null;
    const packBlockedCount = this.packBlockedCount(currentOrder);

    return {
      openBoxes,
      closedBoxes,
      unpackedRows,
      unpackedCount,
      packedCount,
      confirmedPieces,
      progressPercent,
      canDispatch: this.canFinishPacking(currentOrder),
      canStartPacking: this.canStartPacking(currentOrder),
      packBlockedCount,
      activeOpenBoxNumber: activeOpen?.boxNumber ?? null,
      openBoxesCount: openBoxes.length,
      closedBoxesCount: closedBoxes.length,
      totalBoxes,
    };
  });

  readonly orderViewVm = computed<OrderViewVm | null>(() => {
    const currentOrder = this.order();
    if (!currentOrder) return null;
    const caps = this.allowedCapabilities(currentOrder, this.userRole());
    const phase = this.phaseAction(currentOrder);
    const counts = this.productCountsVm();
    const packing = this.packingVm();
    const totals = this.totals();
    const totalPieces = this.totalPieces(currentOrder);
    const confirmedPieces = this.confirmedPieces(currentOrder);
    const outOfStockPieces = this.outOfStockPieces(currentOrder);
    const pendingPieces = this.pendingPieces(currentOrder);
    const resolvedPieces = confirmedPieces + outOfStockPieces;
    const confirmedPiecesPercent = totalPieces > 0
      ? Math.max(0, Math.min(100, Math.round((confirmedPieces * 100) / totalPieces)))
      : 0;
    const packingAvailable = caps.canCreatePackages || this.hasPackingStarted(currentOrder);

    return {
      customerName: this.customerName(currentOrder),
      routeName: this.routeName(currentOrder),
      statusLabel: this.stageLabel(currentOrder),
      phase,
      isPackingWorkflowPhase: this.isPackingWorkflowPhase(currentOrder),
      canCreatePackages: caps.canCreatePackages,
      packingAvailable,
      packingPending: packingAvailable && !this.isPackingComplete(currentOrder),
      canEditItems: this.canEditItems(currentOrder),
      canAddProducts: this.canAddProducts(currentOrder),
      canViewFinancialSummary: this.canViewFinancialSummary(currentOrder),
      orderBalanceDue: this.orderBalanceDue(currentOrder),
      totals,
      totalItems: counts.total,
      outOfStockItems: counts.outOfStock,
      confirmedItems: counts.confirmed,
      pendingConfirmationItems: counts.pending,
      hasPendingItems: counts.hasPending,
      canMagicConfirm: counts.canMagicConfirm,
      insufficientItemsCount: counts.insufficient,
      shouldShowStockFab: this.showStockFab() && counts.total >= 8 && counts.insufficient > 0,
      totalPieces,
      confirmedPieces,
      outOfStockPieces,
      pendingPieces,
      resolvedPieces,
      confirmedPiecesPercent,
      allItemsResolved: pendingPieces <= 0,
      confirmExistencesActionLabel: `Confirmar existencias · ${confirmedPieces}/${totalPieces}`,
      closedPackagesCount: packing?.closedBoxesCount ?? this.closedPackagesCount(currentOrder),
      packingBoxesCount: packing?.totalBoxes ?? this.packingBoxesCount(currentOrder),
      packedCount: packing?.packedCount ?? this.packedCount(currentOrder),
      unpackedCount: packing?.unpackedCount ?? this.unpackedCount(currentOrder),
      openBoxesCount: packing?.openBoxesCount ?? this.openPackingBoxes(currentOrder).length,
      canDispatch: packing?.canDispatch ?? this.canDispatch(currentOrder),
      canStartPacking: packing?.canStartPacking ?? this.canStartPacking(currentOrder),
      packBlockedCount: packing?.packBlockedCount ?? this.packBlockedCount(currentOrder),
      packingProgressPercent: packing?.progressPercent ?? this.packingProgressPercent(currentOrder),
      supplierTransitCandidatesCount: this.supplierTransitCandidatesCount(currentOrder),
    };
  });

  ngOnInit() {
    this.returnsService.watch(this.destroyRef);
    this.catalogImportJobs.watch();
    this.shipments.watch(this.destroyRef);
    const orderId = this.route.snapshot.paramMap.get("id") || "";
    this.orderId.set(orderId);
    this.initialHydration.set(true);
    const openedAt = this.perf.now();
    // Las dependencias secundarias empiezan en paralelo, pero NO bloquean la pantalla:
    // antes el esqueleto esperaba nueve colecciones completas (todo el inventario con sus
    // movimientos, todas las clientas con su historial de crédito, etc.) aunque el pedido
    // ya estuviera en memoria. Cada control que las necesita espera su propio dato.
    void this.loadSecondaryData(orderId);
    // Indispensable: el pedido. En cuanto está disponible se muestra el detalle.
    void this.orders.loadFromFirestore().then(() => {
      const currentOrder = this.orders.getById(orderId);
      if (!currentOrder) {
        this.error.set(this.orders.loadError()
          ? "No se pudo cargar el pedido. Revisa tu conexión y vuelve a intentar."
          : "Pedido no encontrado");
        return;
      }
      this.perf.record("order_detail_first_data_ms", openedAt, { result: "success", source: this.orders.syncState() === "cache" ? "cache" : "server" });
      this.businessScope.lockScope(currentOrder.business_id, `Pedido ${this.businessScope.businessShortLabel(currentOrder.business_id)}`);
      this.manualHistory.load(currentOrder.business_id).catch(() => null);
      this.loadIncidents();
      this.refreshEvents();
      this.loadCollectionEvents();
    }).catch(() => {
      this.error.set("No se pudo cargar la informacion del pedido.");
    }).finally(() => {
      this.initialHydration.set(false);
      requestAnimationFrame(() => this.perf.record("order_detail_hydrated_ms", openedAt, { result: this.error() ? "error" : "success" }));
    });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const focus = params.get("focus");
        this.debugMode.set(params.get("debug") === "1");
        if (!focus) return;
        setTimeout(() => this.applyFocus(focus), 60);
      });

    this.physicalBarcodeScanner.codeScanned$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((code) => {
        void this.onPhysicalBarcodeScanned(code);
      });

    this.router.events
      .pipe(
        filter((event): event is NavigationStart => event instanceof NavigationStart),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.stopPhysicalBarcodeScanner();
      });

    // Capture scroll from window/body and nested scroll containers.
    window.addEventListener("scroll", this.onAnyScroll, true);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    window.addEventListener("focus", this.onWindowFocus);
    // Sync sticky controls with current scroll position on initial render.
    setTimeout(() => this.onAnyScroll(), 0);
  }

  ngOnDestroy() {
    window.removeEventListener("scroll", this.onAnyScroll, true);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    window.removeEventListener("focus", this.onWindowFocus);
    if (this.waNoteTimer) {
      clearTimeout(this.waNoteTimer);
      this.waNoteTimer = null;
    }
    if (this.waProgressTimer) {
      clearTimeout(this.waProgressTimer);
      this.waProgressTimer = null;
    }
    if (this.catalogProductSearchTimer) {
      clearTimeout(this.catalogProductSearchTimer);
      this.catalogProductSearchTimer = null;
    }
    if (this.catalogSearchTimer) {
      clearTimeout(this.catalogSearchTimer);
      this.catalogSearchTimer = null;
    }
    // No se detiene `catalogImportJobs`: su listener lo abrió el layout y lo comparte
    // (antes, salir del detalle apagaba el aviso global de importaciones).
    this.stopPhysicalBarcodeScanner();
    this.businessScope.unlockScope();
    this.overlayViewport.close();
  }

  /**
   * Carga en segundo plano lo que el detalle usa para nombres, avisos y acciones
   * secundarias. Se reutiliza lo cargado en los últimos minutos (al volver al detalle
   * desde otra pantalla no se repite) y cada fallo queda visible en `dependencyErrors`.
   */
  private async loadSecondaryData(orderId: string, options: { force?: boolean } = {}): Promise<void> {
    const scopeKey = this.businessScope.readSession?.() ?? this.businessScope.availableBusinessIds().join("|");
    let secondaryLoadedAt = secondaryLoadedAtByApp.get(this.orders);
    if (!secondaryLoadedAt) {
      secondaryLoadedAt = new Map<string, number>();
      secondaryLoadedAtByApp.set(this.orders, secondaryLoadedAt);
    }
    const loadedAt = secondaryLoadedAt;
    const fresh = (dep: string) => !options.force && Date.now() - (loadedAt.get(`${scopeKey}:${dep}`) ?? 0) < SECONDARY_REUSE_MS;
    const run = async (dep: SecondaryDependency, task: () => Promise<unknown>, reusable: boolean) => {
      if (reusable && fresh(dep)) {
        this.setDependencyState(dep, "ready");
        return;
      }
      this.setDependencyState(dep, "loading");
      const startedAt = this.perf.now();
      try {
        await task();
        loadedAt.set(`${scopeKey}:${dep}`, Date.now());
        this.setDependencyState(dep, "ready");
        this.perf.record("order_detail_dep_ms", startedAt, { result: "success", dep });
      } catch (error) {
        this.setDependencyState(dep, "error");
        this.perf.record("order_detail_dep_ms", startedAt, { result: "error", dep, error_code: firebaseErrorCode(error) });
      }
    };
    await Promise.all([
      // Solo clientas: el historial de saldo a favor no se usa aquí.
      run("customers", () => this.customers.loadCustomers({ reuseRecent: !options.force, force: options.force }), false),
      run("suppliers", () => this.suppliers.loadFromFirestore(), true),
      run("routes", () => this.rutas.loadFromFirestore({ reuseRecent: !options.force, force: options.force }), false),
      run("localities", () => this.localities.loadFromFirestore(), true),
      // Sin movimientos: el detalle solo necesita existencias.
      run("inventory", async () => {
        await this.inventory.loadFromFirestore({ includeMovements: false });
        this.inventoryLoaded.set(true);
        this.inventorySourceError.set(null);
      }, this.inventoryLoaded() || this.inventory.items().length > 0),
      run("finance_accounts", async () => {
        await this.finance.loadAccounts();
        this.financeAccountsLoadError.set(null);
      }, true),
      run("expense_reports", () => this.operationalExpenseReports.loadAll(), true),
      // Solo las líneas de este pedido; siempre frescas porque deciden botones de recepción.
      run("supplier_operations", () => this.supplierOperations.loadForOrder(orderId, this.order()?.business_id), false),
    ]);
    if (this.dependencyState()["inventory"] === "error") this.inventorySourceError.set("No se pudo actualizar el inventario.");
    if (this.dependencyState()["finance_accounts"] === "error") this.financeAccountsLoadError.set("No se pudieron cargar las cuentas de dinero.");
  }

  retrySecondaryData(): void {
    void this.loadSecondaryData(this.orderId(), { force: true });
  }

  private setDependencyState(dep: SecondaryDependency, state: "loading" | "ready" | "error"): void {
    this.dependencyState.update((current) => ({ ...current, [dep]: state }));
  }

  readonly incidentRead = signal<"loading" | "ready" | "failed">("loading");
  private incidentReadVersion = 0;

  async loadIncidents() {
    const orderId = this.orderId();
    if (!orderId) return;
    const version = ++this.incidentReadVersion;
    this.incidentRead.set("loading");
    try {
      const list = await this.orders.listIncidents(orderId);
      if (version !== this.incidentReadVersion || orderId !== this.orderId()) return;
      this.incidents.set(list);
      this.incidentRead.set("ready");
    } catch {
      if (version === this.incidentReadVersion) this.incidentRead.set("failed");
    }
  }

  async loadCollectionEvents(): Promise<void> {
    const orderId = this.orderId();
    if (!orderId) return;
    const rows = await this.orders.listCollectionEventsForOrder(orderId).catch(() => []);
    this.collectionEvents.set(rows);
  }

  private async createIncidentAndRefresh(orderId: string, incident: any): Promise<void> {
    const now = new Date().toISOString();
    const optimisticId = `tmp-inc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimisticIncident: Incident = {
      id: optimisticId,
      orderId,
      packageId: incident?.packageId ?? null,
      itemId: incident?.itemId ?? null,
      type: String(incident?.type || "GENERAL"),
      severity: (incident?.severity || "low") as IncidentSeverity,
      status: "open",
      title: String(incident?.title || incident?.type || "Incidencia"),
      reason: String(incident?.reason || ""),
      assigneeId: incident?.assigneeId ?? null,
      evidenceUrls: Array.isArray(incident?.evidenceUrls) ? incident.evidenceUrls : [],
      createdBy: String(incident?.createdBy || "admin"),
      createdAt: now,
      updatedAt: now,
      resolvedBy: null,
      resolvedAt: null,
      resolutionNote: null,
    };

    this.incidents.update((current) => [optimisticIncident, ...current]);
    try {
      await this.orders.createIncident(orderId, incident);
      await this.loadIncidents();
    } catch (error) {
      this.incidents.update((current) => current.filter((row) => row.id !== optimisticId));
      throw error;
    }
  }

  itemHasOpenIncident(itemId: string): boolean {
    return this.incidents().some((inc) => inc.status === "open" && inc.itemId === itemId);
  }

  toggleResolved() {
    this.showResolvedIncidents.update((current) => !current);
  }

  incidentItem(order: Order | null, incident: Incident): OrderItem | null {
    if (!order || !incident.itemId) return null;
    return (order.items || []).find((item) => item.item_id === incident.itemId) || null;
  }

  incidentItemImage(order: Order | null, incident: Incident): string | null {
    const item = this.incidentItem(order, incident);
    return item ? this.itemImage(item) : null;
  }

  incidentItemTitle(order: Order | null, incident: Incident): string {
    return this.incidentItem(order, incident)?.title || incident.title || "Producto";
  }

  incidentTitleText(incident: Incident): string {
    const type = (incident.type || "").trim().toUpperCase();
    if (type === "ITEM_MISSING") return "Producto faltante";
    if (type === "ITEM_DAMAGED") return "Producto dañado";
    if (type === "PACK_OVERRIDE_ITEM") return "Confirmado sin recepcion";
    if (type === "DISPATCH_OVERRIDE") return "Salida con pendientes";
    return incident.title || this.incidentTypeText(type);
  }

  incidentTypeText(type: string | null | undefined): string {
    const key = String(type || "").trim().toUpperCase();
    if (!key) return "General";
    const map: Record<string, string> = {
      ITEM_MISSING: "Faltante",
      ITEM_DAMAGED: "Dañado",
      PACK_OVERRIDE_ITEM: "Sin recepcion proveedor",
      DISPATCH_OVERRIDE: "Salida con excepcion",
      GENERAL: "General",
      STOCK: "Stock",
      CALIDAD: "Calidad",
      LOGISTICA: "Logistica",
      PAGO: "Pago",
      ENTREGA: "Entrega",
      SISTEMA: "Sistema",
    };
    if (map[key]) return map[key];
    const human = key
      .replace(/_/g, " ")
      .toLowerCase()
      .trim();
    return human ? `${human[0].toUpperCase()}${human.slice(1)}` : "General";
  }

  incidentSeverityText(severity: IncidentSeverity): string {
    if (severity === "high") return "Alta";
    if (severity === "medium") return "Media";
    return "Baja";
  }

  incidentReasonText(incident: Incident): string {
    const reason = String(incident.reason || "").trim();
    if (!reason) return "Sin detalle adicional.";
    if ((incident.type || "").toUpperCase() === "PACK_OVERRIDE_ITEM") {
      return reason.replace(
        /^(Empaque con override sin recepción confirmada|Empaque sin confirmar llegada del proveedor):/i,
        "Se confirmo sin recepcion de proveedor:",
      );
    }
    return reason;
  }

  incidentReporterText(incident: Incident): string {
    const raw = String(incident.createdBy || "").trim();
    if (!raw) return "Sistema";
    if (raw.toLowerCase() === "admin") return "Administrador";
    return this.toNameAndFirstSurname(raw);
  }

  readonly eventsFailed = signal(false);
  private eventsVersion = 0;
  private retryFirstPage = false;

  async loadEvents(refresh = false) {
    const orderId = this.orderId();
    if (!orderId || (!refresh && (this.eventsLoading() || (!this.eventsHasMore() && !this.eventsFailed())))) return;
    const version = ++this.eventsVersion;
    const first = refresh || this.retryFirstPage || !this.eventsCursor();
    this.eventsLoading.set(true);
    this.eventsFailed.set(false);
    try {
      const page = await this.orders.listEventsPage(orderId, 20, first ? null : this.eventsCursor());
      if (version !== this.eventsVersion || orderId !== this.orderId()) return;
      const merged = new Map((first ? [] : this.events()).map(row => [row.id, row]));
      for (const row of page.events) merged.set(row.id, row);
      this.events.set([...merged.values()]);
      this.eventsCursor.set(page.cursor ?? null);
      this.eventsHasMore.set(page.events.length === 20 && !!page.cursor);
      this.retryFirstPage = false;
    } catch {
      if (version !== this.eventsVersion) return;
      this.retryFirstPage = first;
      this.eventsFailed.set(true);
    } finally {
      if (version === this.eventsVersion) this.eventsLoading.set(false);
    }
  }

  async refreshEvents() {
    await this.loadEvents(true);
  }

  customerName(order: Order | null): string {
    if (!order) return "";
    const row = this.customers.getById(order.customer_id);
    if (!row) return "Cliente sin nombre";
    return this.fullCustomerName(row);
  }

  fullCustomerName(customer: Customer | null): string {
    if (!customer) return "Cliente sin nombre";
    return `${customer.first_name || ""} ${customer.last_name || ""}`.trim() || "Cliente sin nombre";
  }

  routeName(order: Order | null): string {
    if (!order || !order.route_id) return "Sin ruta";
    return this.rutas.getById(order.route_id)?.name || order.route_id;
  }

  routeNameById(routeId: string | null): string {
    if (!routeId) return "Sin ruta";
    return this.rutas.getById(routeId)?.name || routeId;
  }

  private normalizeSearchText(value: string): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  private compactSearchText(value: string): string {
    return this.normalizeSearchText(value)
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private buildCatalogSearchTerms(value: string): string[] {
    const normalized = this.compactSearchText(value);
    if (normalized.length < 2) return [];

    const terms = new Set<string>([normalized]);
    const tokens = normalized.split(" ").filter(Boolean);
    for (const token of tokens) {
      if (token.length >= 2) terms.add(token);
      const expansions = CATALOG_QUERY_SYNONYMS[token] || [];
      for (const alias of expansions) {
        const compactAlias = this.compactSearchText(alias);
        if (compactAlias.length >= 2) terms.add(compactAlias);
      }
    }

    for (const [key, values] of Object.entries(CATALOG_QUERY_SYNONYMS)) {
      if (!normalized.includes(key)) continue;
      terms.add(key);
      for (const alias of values) {
        const compactAlias = this.compactSearchText(alias);
        if (compactAlias.length >= 2) terms.add(compactAlias);
      }
    }

    return Array.from(terms).slice(0, 24);
  }

  private catalogBlobMatches(blob: string, terms: string[]): boolean {
    if (!blob || terms.length === 0) return false;
    return terms.some((term) => blob.includes(term));
  }

  /** Tokens tal cual los escribio el usuario, sin expandir sinonimos: sirven para puntuar. */
  private catalogQueryTokens(value: string): string[] {
    const normalized = this.compactSearchText(value);
    if (normalized.length < 2) return [];
    return normalized.split(" ").filter((token) => token.length >= 2);
  }

  /**
   * Puntua que tan bien coincide un producto con lo que se escribio.
   *
   * Un acierto en el titulo vale mas que uno en alias o colores, porque las reglas de
   * familia meten terminos genericos ("playera" acaba en toda camisa y blusa). Sin esto,
   * el corte a 6 resultados se llenaba con productos que coincidian en una sola palabra.
   */
  private scoreCatalogMatch(titleBlob: string, fullBlob: string, tokens: string[], phrase: string): number {
    if (tokens.length === 0) return 0;
    let score = 0;
    for (const token of tokens) {
      if (titleBlob.includes(token)) score += 3;
      else if (fullBlob.includes(token)) score += 1;
    }
    if (phrase.length >= 2 && titleBlob.includes(phrase)) score += 25;
    return score;
  }

  private getListingSemanticValues(listing: any): string[] {
    const semanticTags = Array.isArray(listing?.semantic_tags) ? listing.semantic_tags : [];
    const searchAliases = Array.isArray(listing?.search_aliases) ? listing.search_aliases : [];
    const searchBlob = typeof listing?.search_blob === "string" ? listing.search_blob : "";
    return [...semanticTags, ...searchAliases, ...(Array.isArray(listing?.keywords) ? listing.keywords : []), listing?.supplierSku, searchBlob]
      .map((value) => String(value || "").trim())
      .filter(Boolean);
  }

  canCap(key: string): boolean {
    return this.authz.canCap(key);
  }

  orderBusinessId(order: Order | null = this.order()): BusinessId {
    return normalizeBusinessId(order?.business_id || "bm");
  }

  isCatalogoOrder(order: Order | null = this.order()): boolean {
    return this.orderBusinessId(order) === "catalogo";
  }

  isCrossBusinessCatalogItem(item: OrderItem, order: Order | null = this.order()): boolean {
    if (this.orderBusinessId(order) !== "bm" || item.source !== "catalogo") return false;
    return normalizeBusinessId(item.source_business_id || item.business_id || "bm") === "catalogo";
  }

  orderBusinessLabel(order: Order | null = this.order()): string {
    return this.businessScope.businessShortLabel(this.orderBusinessId(order));
  }

  canRequestDispatchAction(): boolean {
    return this.canCap("cap.dispatch.request");
  }

  canAcceptDispatchAction(): boolean {
    return this.canCap("cap.dispatch.accept_request") && this.canCap("cap.runs.add_order");
  }

  canViewFinancialSummary(order: Order): boolean {
    return this.canCap("cap.payments.view");
  }

  orderBalanceDue(order: Order): number {
    const fromTotals = Number(order.totals?.balance_due ?? 0);
    if (Number.isFinite(fromTotals) && fromTotals > 0) return fromTotals;
    return Math.max(0, this.orderTotalAfterDiscount(order) - (order.totals?.paid_amount || 0));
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

  isOrderClosed(order: Order | null): boolean {
    if (!order) return true;
    return ["entregado", "entregado_parcial", "pagado", "cancelado", "devuelto", "closed"].includes(order.status);
  }

  hasPackingStarted(order: Order): boolean {
    if ((order.packages || []).length > 0) return true;
    if (order.packing?.status === "done") return true;
    return ["ready_for_route", "assigned_to_run", "en_ruta", "entregado", "entregado_parcial", "closed", "pagado"].includes(order.status);
  }

  canAddProducts(order: Order): boolean {
    return this.canEditItems(order);
  }

  statusLabel(status: OrderStatus): string {
    const map: Record<OrderStatus, string> = {
      borrador: "Borrador",
      confirmando_proveedor: "Confirmando",
      reservado_inventario: "Reservado",
      solicitado_proveedor: "Solicitado",
      supplier_processing: "Proveedor",
      en_transito: "En transito proveedor",
      recibido_qa: "Listo para empacar",
      empaque: "Empaque",
      ready_for_route: "Listo para ruta",
      assigned_to_run: "Asignado a salida",
      en_ruta: "En ruta",
      entregado: "Entregado",
      entregado_parcial: "Entrega parcial",
      closed: "Cerrado",
      // La etapa no repite el cobro (que tiene su propio indicador "Cobro clienta"):
      // estos estados solo se alcanzan después de entregar.
      pago_pendiente: "Entregado",
      pagado_parcial: "Entregado",
      pagado: "Entregado",
      cancelado: "Cancelado",
      devuelto: "Devuelto",
    };
    return map[status];
  }

  /**
   * Etapa visible del pedido. Los estados de cobro posteriores a la entrega se muestran
   * como "Entregado" (el cobro tiene su propio indicador). Si no hay evidencia de entrega
   * —p. ej. pedidos históricos marcados pagados sin registrar la entrega— se dice así.
   */
  readonly closureNotice = computed(() => {
    const order = this.order();
    if (!order) return null;
    if (isTrulyClosed(order)) return { closed: true, label: "Pedido cerrado" };
    if (order.status === "closed") return { closed: false, label: "Revisar cierre y saldo" };
    if (["cancelado", "devuelto", "entregado_parcial"].includes(order.status)) return null;
    if (!hasDeliveryEvidence(order) && order.delivery_status !== "delivered") return null;
    const pending: string[] = [];
    if (!order.delivered_at || order.delivery_status !== "delivered") pending.push("confirmar entrega");
    const balance = calculateOrderFinancials(order).balanceDue;
    if (balance > 0) pending.push(this.canViewFinancialSummary(order)
      ? "cobrar " + balance.toLocaleString("es-MX", { style: "currency", currency: "MXN" })
      : "completar cobro");
    else if (order.customer_payment_status !== "collected") pending.push("verificar pago");
    if (deliveryInventoryOpen(order)) pending.push("sincronizar inventario");
    if (order.settlement_status !== "reconciled") pending.push("conciliar");
    return { closed: false, label: pending.length ? "Para cerrar, falta " + pending.join(" · ") : "Pendiente de cierre" };
  });

  canCompleteClosure(order: Order): boolean {
    return ["pagado", "entregado"].includes(order.status)
      && order.settlement_status === "reconciled"
      && this.authz.canCap("cap.settlement.reconcile")
      && canCloseBySettlement(order, order.customer_payment_status);
  }

  async completeClosure(order: Order): Promise<void> {
    if (this.collectionDecisionSaving() || !this.canCompleteClosure(order)) return;
    this.collectionDecisionSaving.set(true);
    try {
      await this.orders.closeReconciledOrder(order.order_id);
      this.showActionToast("Pedido cerrado.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo cerrar el pedido.");
    } finally {
      this.collectionDecisionSaving.set(false);
    }
  }

  stageLabel(order: Order): string {
    if (order.status === "closed" && !isTrulyClosed(order)) return "Cierre por verificar";
    if (["pagado", "pagado_parcial", "pago_pendiente"].includes(order.status)) {
      return hasDeliveryEvidence(order) || order.delivery_status === "delivered" ? "Entregado" : "Entrega sin registrar";
    }
    return this.statusLabel(order.status);
  }

  statusIcon(status: OrderStatus): string {
    const map: Record<OrderStatus, string> = {
      borrador: "edit_note",
      confirmando_proveedor: "hourglass_top",
      reservado_inventario: "inventory_2",
      solicitado_proveedor: "send",
      supplier_processing: "storefront",
      en_transito: "local_shipping",
      recibido_qa: "inventory",
      empaque: "inventory_2",
      ready_for_route: "local_shipping",
      assigned_to_run: "route",
      en_ruta: "local_shipping",
      entregado: "task_alt",
      entregado_parcial: "task_alt",
      closed: "check_circle",
      pago_pendiente: "schedule",
      pagado_parcial: "payments",
      pagado: "payments",
      cancelado: "cancel",
      devuelto: "assignment_return",
    };
    return map[status] || "monitoring";
  }

  statusClass(status: OrderStatus): string {
    switch (status) {
      case "entregado":
      case "closed":
      case "pagado":
        return "chip success";
      case "cancelado":
      case "devuelto":
        return "chip danger";
      case "pagado_parcial":
        return "chip warning";
      case "pago_pendiente":
        return "chip warning";
      case "empaque":
      case "ready_for_route":
      case "assigned_to_run":
      case "en_ruta":
      case "en_transito":
        return "chip accent";
      default:
        return "chip info";
    }
  }

  finalStatePills(order: Order): Array<{ icon: string; title: string; label: string; tone: string }> {
    return [
      {
        icon: "inventory_2",
        title: "Preparación",
        label: this.fulfillmentLabel(order),
        tone: order.fulfillment_status === "packed_gdl" || order.fulfillment_status === "packed_durango" ? "ok" : "work",
      },
      {
        icon: "move_down",
        title: "Custodia",
        label: this.custodyLabel(order),
        tone: order.current_holder_location === "customer" ? "ok" : order.current_holder_location === "in_transit" ? "warn" : "info",
      },
      {
        icon: "local_shipping",
        title: "Entrega",
        label: this.deliveryLabel(order),
        tone: order.delivery_status === "delivered" ? "ok" : order.delivery_status === "not_delivered" || order.delivery_status === "incident" ? "danger" : "wait",
      },
      {
        icon: "payments",
        title: "Cobro clienta",
        label: this.customerPaymentLabel(order),
        tone: order.customer_payment_status === "collected" ? "ok" : order.customer_payment_status === "partial" ? "warn" : "danger",
      },
      {
        icon: "account_balance",
        title: "Conciliación",
        label: this.settlementLabel(order),
        tone: order.settlement_status === "reconciled" ? "ok" : order.settlement_status === "difference" ? "danger" : order.settlement_status === "sent_to_gdl" || order.settlement_status === "received" ? "warn" : "wait",
      },
      ...(order.has_returns
        ? [{ icon: "assignment_return", title: "Postventa", label: "Devolución registrada", tone: "warn" }]
        : []),
    ];
  }

  fulfillmentLabel(order: Order): string {
    switch (order.fulfillment_status) {
      case "packing_gdl":
        return "Empaque GDL";
      case "packed_gdl":
        return "Empacado GDL";
      case "packing_durango":
        return "Empaque Durango";
      case "packed_durango":
        return "Empacado Durango";
      default:
        return order.packing?.status === "done" ? "Empacado GDL" : "Pendiente";
    }
  }

  custodyLabel(order: Order): string {
    switch (order.current_holder_location) {
      case "in_transit":
        return "En embarque";
      case "durango":
        return "Durango";
      case "delivery_staff":
        return order.current_holder_name || "Repartidora/cobranza";
      case "customer":
        return "Clienta";
      default:
        return "GDL";
    }
  }

  deliveryLabel(order: Order): string {
    switch (order.delivery_status) {
      case "delivered":
        return "Entregado";
      case "not_delivered":
        return "No entregado";
      case "incident":
        return "Incidencia";
      default:
        return "Pendiente";
    }
  }

  customerPaymentLabel(order: Order): string {
    const balance = calculateOrderFinancials(order).balanceDue;
    if (order.customer_payment_status === "collected" || balance <= 0) return "Cobrado";
    if (order.customer_payment_status === "partial") return `Parcial · ${this.formatCurrency(balance)} pendiente`;
    return `${this.formatCurrency(balance)} pendiente`;
  }

  settlementLabel(order: Order): string {
    switch (order.settlement_status) {
      case "pending":
        return "Pendiente";
      case "sent_to_gdl":
        return "Dinero enviado";
      case "received":
        return "Recibido GDL";
      case "reconciled":
        return "Conciliado";
      case "difference":
        return "Diferencia";
      default:
        return Number(order.totals?.paid_amount || 0) > 0 ? "Pendiente" : "Sin cobro";
    }
  }

  durangoCollectionEvents(order: Order | null): OrderCollectionEvent[] {
    if (!order) return [];
    return this.collectionEvents()
      .filter((event) => event.order_id === order.order_id)
      .filter((event) => event.source_location === "durango")
      .filter((event) => event.verification_status !== "rejected");
  }

  pendingDurangoExpenseReports(order: Order | null): OperationalExpenseReport[] {
    if (!order) return [];
    return this.operationalExpenseReports
      .reportsForOrder(order.order_id)
      .filter((report) => report.approval_status === "pending");
  }

  hasDurangoReview(order: Order | null): boolean {
    return this.durangoCollectionEvents(order).length > 0 || this.pendingDurangoExpenseReports(order).length > 0;
  }

  collectionVerificationLabel(event: OrderCollectionEvent): string {
    switch (event.verification_status) {
      case "confirmed":
        return "Dinero recibido";
      case "difference":
        return "Con diferencia";
      case "rejected":
        return "Rechazado";
      default:
        return "Por recibir de Durango";
    }
  }

  collectionVerificationTone(event: OrderCollectionEvent): string {
    switch (event.verification_status) {
      case "confirmed":
        return "ok";
      case "difference":
        return "danger";
      case "rejected":
        return "muted";
      default:
        return "warn";
    }
  }

  collectionMethodLabel(method: string | null | undefined): string {
    switch (method) {
      case "transferencia":
        return "Transferencia";
      case "tarjeta":
        return "Tarjeta";
      case "otro":
        return "Otro";
      default:
        return "Efectivo";
    }
  }

  collectionReporter(event: OrderCollectionEvent): string {
    return event.reported_by?.name || event.collected_by?.name || "Durango";
  }

  canReviewDurangoMoney(): boolean {
    return this.authz.canCap("cap.settlement.reconcile") || this.authz.canSection("sections.administracion");
  }

  async confirmDurangoCollection(event: OrderCollectionEvent): Promise<void> {
    if (this.collectionDecisionSaving() || !this.canReviewDurangoMoney()) return;
    this.collectionDecisionSaving.set(true);
    try {
      await this.orders.confirmReportedCollection(event, "Dinero recibido desde Durango.");
      await this.orders.loadFromFirestore().catch(() => null);
      await this.loadCollectionEvents();
      this.showActionToast("Dinero de Durango confirmado como recibido.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo confirmar el dinero.");
    } finally {
      this.collectionDecisionSaving.set(false);
    }
  }

  async reconcileDurangoCollection(event: OrderCollectionEvent): Promise<void> {
    if (this.collectionDecisionSaving() || !this.canReviewDurangoMoney()) return;
    this.collectionDecisionSaving.set(true);
    try {
      if (event.verification_status === "reported") {
        await this.orders.confirmReportedCollection(event, "Dinero recibido y conciliado desde GDL.");
      }
      await this.orders.markSettlement(event.order_id, "reconciled", "Cobro Durango conciliado en GDL.");
      await this.orders.loadFromFirestore().catch(() => null);
      await this.loadCollectionEvents();
      // FIX 03B-1.1: conciliado, pero no se cierra con el inventario de la entrega sin confirmar.
      this.showActionToast(deliveryInventoryOpen(this.orders.getById(event.order_id))
        ? "Cobro conciliado. El pedido no se cerró: falta confirmar el inventario de la entrega."
        : "Cobro de Durango conciliado.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo conciliar el cobro.");
    } finally {
      this.collectionDecisionSaving.set(false);
    }
  }

  async markDurangoCollectionDifference(event: OrderCollectionEvent): Promise<void> {
    if (this.collectionDecisionSaving() || !this.canReviewDurangoMoney()) return;
    // FIX 00: un cobro confirmado ya sumó su dinero a la cuenta; la diferencia se registra en la
    // conciliación del pedido y el cobro no cambia.
    const confirmed = event.verification_status === "confirmed";
    const ok = await this.showPopupConfirm(
      confirmed
        ? "Registrar una diferencia en la conciliación de este pedido? El cobro confirmado y su ingreso no cambian. Si falta dinero, regístralo con un ajuste en Administración."
        : "Marcar este cobro como diferencia? El pedido quedara pendiente de aclaracion.",
      {
        title: confirmed ? "Diferencia en la conciliación" : "Diferencia de cobro",
        confirmLabel: "Marcar diferencia",
        cancelLabel: "Cancelar",
        danger: true,
      },
    );
    if (!ok) return;
    this.collectionDecisionSaving.set(true);
    try {
      await this.orders.markCollectionDifference(event, "Diferencia detectada al revisar dinero de Durango.");
      await this.orders.loadFromFirestore().catch(() => null);
      await this.loadCollectionEvents();
      this.showActionToast(confirmed
        ? "Diferencia registrada en la conciliación. El cobro confirmado no cambió."
        : "Cobro marcado con diferencia.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo marcar diferencia.");
    } finally {
      this.collectionDecisionSaving.set(false);
    }
  }

  async rejectDurangoCollection(event: OrderCollectionEvent): Promise<void> {
    if (this.collectionDecisionSaving() || !this.canReviewDurangoMoney()) return;
    const ok = await this.showPopupConfirm("Rechazar este cobro reportado? El saldo volvera a quedar pendiente para la clienta.", {
      title: "Rechazar cobro",
      confirmLabel: "Rechazar cobro",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!ok) return;
    this.collectionDecisionSaving.set(true);
    try {
      await this.orders.rejectReportedCollection(event, "Cobro reportado por Durango rechazado por GDL.");
      await this.orders.loadFromFirestore().catch(() => null);
      await this.loadCollectionEvents();
      this.showActionToast("Cobro rechazado y saldo restaurado.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo rechazar el cobro.");
    } finally {
      this.collectionDecisionSaving.set(false);
    }
  }

  expenseReportCategoryLabel(report: OperationalExpenseReport): string {
    return this.operationalExpenseReports.categoryLabel(report.category);
  }

  expenseReportReporter(report: OperationalExpenseReport): string {
    return report.reported_by?.name || "Durango";
  }

  canApproveOperationalExpense(): boolean {
    return this.authz.canCap("cap.finance.movements.create") || this.authz.canSection("sections.administracion");
  }

  async approveOperationalExpense(report: OperationalExpenseReport): Promise<void> {
    if (this.expenseDecisionSaving() || !this.canApproveOperationalExpense()) return;
    this.expenseDecisionSaving.set(true);
    try {
      await this.operationalExpenseReports.approveReport(report);
      this.showActionToast("Gasto de Durango aprobado y enviado a finanzas.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo aprobar el gasto.");
    } finally {
      this.expenseDecisionSaving.set(false);
    }
  }

  async rejectOperationalExpense(report: OperationalExpenseReport): Promise<void> {
    if (this.expenseDecisionSaving() || !this.canApproveOperationalExpense()) return;
    const ok = await this.showPopupConfirm("Rechazar este gasto reportado por Durango?", {
      title: "Rechazar gasto",
      confirmLabel: "Rechazar",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!ok) return;
    this.expenseDecisionSaving.set(true);
    try {
      await this.operationalExpenseReports.rejectReport(report.report_id, "Gasto reportado por Durango rechazado por GDL.");
      this.showActionToast("Gasto rechazado.");
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo rechazar el gasto.");
    } finally {
      this.expenseDecisionSaving.set(false);
    }
  }

  canMarkDelivered(order: Order | null): boolean {
    if (!order) return false;
    if (["cancelado", "devuelto", "closed"].includes(order.status)) return false;
    if (order.delivery_status === "delivered" || order.status === "entregado") return false;
    // No se entrega lo que aún está en captura o abastecimiento, ni con piezas sin confirmar.
    // (Si se debe permitir venta de mostrador sin cajas es decisión pendiente D5.)
    if (["borrador", "confirmando_proveedor", "reservado_inventario", "solicitado_proveedor", "supplier_processing", "en_transito"].includes(order.status)) return false;
    if (this.pendingPieces(order) > 0) return false;
    return this.authz.canCap("cap.delivery.mark_delivered");
  }

  canCreateShipmentFromOrder(order: Order | null): boolean {
    if (!order) return false;
    if (["cancelado", "devuelto", "closed"].includes(order.status)) return false;
    if (order.delivery_status === "delivered" || order.current_holder_location === "customer") return false;
    if (this.activeShipmentForOrder(order)) return false;
    if ((order.items || []).length === 0) return false;
    return this.authz.canCap("cap.shipments.create") || this.authz.canSection("sections.embarques");
  }

  activeShipmentForOrder(order: Order | null): string | null {
    if (!order) return null;
    const match = this.shipments.rows()
      .filter((shipment) => shipment.status !== "closed")
      .find((shipment) => (shipment.items || []).some((item) => item.order_id === order.order_id));
    return match?.shipment_id || null;
  }

  openOrderOperationsSheet(order: Order): void {
    this.orderHeadMenuOpen.set(false);
    this.operationalDestination.set("durango");
    this.operationalCustomDestination.set("");
    this.operationalNotes.set(order.notes || "");
    this.operationsSheetOpen.set(true);
  }

  closeOrderOperationsSheet(): void {
    if (this.savingOperationalAction()) return;
    this.operationsSheetOpen.set(false);
  }

  async markDeliveredFromHeader(order: Order): Promise<void> {
    this.orderHeadMenuOpen.set(false);
    await this.markDeliveredFromOperations(order);
  }

  async markDeliveredFromOperations(order: Order): Promise<void> {
    if (!this.canMarkDelivered(order) || this.savingOperationalAction()) return;
    this.savingOperationalAction.set(true);
    this.error.set(null);
    const startedAt = performance.now();
    try {
      const inventory = await this.orders.markOrderDelivered(order.order_id, "Marcado como entregado desde detalle de pedido");
      this.operationsSheetOpen.set(false);
      this.deliveryInventorySyncFailedFor.set(inventory.ok ? null : order.order_id);
      this.perf.record("order_detail_action_ms", startedAt, { result: inventory.ok ? "success" : "error", action: "mark_delivered" });
      if (inventory.alreadyDelivered && inventory.ok) {
        // FIX 03B-1.1: otra sesión ya lo había entregado; no se reescribió la fecha ni el historial.
        this.showActionToast("Este pedido ya estaba marcado como entregado. Se comprobó su inventario sin descontar de nuevo.");
      } else if (!inventory.ok) {
        this.showActionToast("Pedido entregado, pero el inventario no se ajustó. Quedó marcado como pendiente: usa «Reintentar ajuste de inventario».");
      } else if (inventory.shortfall > 0) {
        this.showActionToast(`Pedido entregado. ${inventory.shortfall} pieza(s) no estaban apartadas para este pedido: revisa el inventario.`);
      } else {
        this.showActionToast("Pedido marcado como entregado. Cobro y conciliación siguen separados.");
      }
    } catch (error: any) {
      this.perf.record("order_detail_action_ms", startedAt, { result: "error", action: "mark_delivered", error_code: firebaseErrorCode(error) });
      this.error.set(error?.message || "No se pudo marcar entregado.");
    } finally {
      this.savingOperationalAction.set(false);
      await this.refreshEvents().catch(() => undefined);
    }
  }

  /**
   * La entrega quedó guardada pero su inventario no está confirmado. FIX 03B-1.1: la fuente es
   * el estado guardado en el pedido (`inventory_sync`), escrito junto con la entrega: sobrevive
   * a recargas, cambios de dispositivo y a cualquier cantidad de eventos posteriores.
   * Compatibilidad: entregas anteriores a este cambio (sin `inventory_sync`) siguen usando la
   * detección de FIX 03B-1 (evento de fallo reciente o líneas de proveedor aún apartadas).
   */
  deliveryInventoryPending(order: Order | null): boolean {
    if (!order) return false;
    if (deliveryInventoryOpen(order)) return true;
    if (order.inventory_sync) return false;
    if (!hasDeliveryEvidence(order)) return false;
    if (this.deliveryInventorySyncFailedFor() === order.order_id) return true;
    const lastSync = this.events().find((event) =>
      event.type === "INVENTORY_DELIVERY_SYNC_FAILED" || event.type === "INVENTORY_DELIVERY_SYNCED" || event.type === "ORDER_DELIVERED",
    );
    if (lastSync?.type === "INVENTORY_DELIVERY_SYNC_FAILED") return true;
    return this.supplierOperations.rows().some((row) =>
      row.order_id === order.order_id
      && row.reserved_for_order_id === order.order_id
      && row.reservation_applied
      && row.reserved_qty_for_order > 0,
    );
  }

  /** Texto del aviso: qué pasó, cuántos intentos y qué bloquea. */
  deliveryInventoryPendingMessage(order: Order): string {
    const state = order.inventory_sync;
    const what = state?.scope === "packages" ? "La entrega de una caja está registrada" : "La entrega está registrada";
    if (!state) return `${what}, pero el inventario de este pedido no se terminó de ajustar.`;
    if (state.status === "pending" && state.attempts === 0) {
      return `${what}, pero el ajuste de inventario quedó pendiente (la sesión se interrumpió antes de terminar).`;
    }
    const attempts = state.attempts === 1 ? "1 intento" : `${state.attempts} intentos`;
    return `${what}, pero el inventario no se pudo ajustar (${attempts}). Mientras siga pendiente, el pedido no se puede cerrar.`;
  }

  toggleDeliveryInventoryResolve(): void {
    if (this.resolvingDeliveryInventory()) return;
    this.deliveryInventoryResolveError.set(null);
    this.deliveryInventoryResolveOpen.update((open) => !open);
  }

  async resolveDeliveryInventory(order: Order): Promise<void> {
    if (this.resolvingDeliveryInventory() || !this.canResolveDeliveryInventory()) return;
    const note = this.deliveryInventoryResolveNote().trim();
    if (note.length < 5) {
      this.deliveryInventoryResolveError.set("Escribe qué revisaste (al menos 5 caracteres).");
      return;
    }
    this.resolvingDeliveryInventory.set(true);
    this.deliveryInventoryResolveError.set(null);
    try {
      await this.orders.resolveDeliveryInventoryManually(order.order_id, note);
      this.deliveryInventorySyncFailedFor.set(null);
      this.deliveryInventoryResolveOpen.set(false);
      this.deliveryInventoryResolveNote.set("");
      this.showActionToast("Ajuste de inventario resuelto. Quedó registrado en el historial del pedido.");
    } catch (error) {
      // La nota se conserva para reintentar.
      this.deliveryInventoryResolveError.set(error instanceof Error ? error.message : "No se pudo guardar la resolución.");
    } finally {
      this.resolvingDeliveryInventory.set(false);
      await this.refreshEvents().catch(() => undefined);
    }
  }

  async retryDeliveryInventory(order: Order): Promise<void> {
    if (this.retryingDeliveryInventory()) return;
    this.retryingDeliveryInventory.set(true);
    const startedAt = performance.now();
    try {
      const result = await this.orders.retryDeliveryInventorySync(order.order_id);
      this.deliveryInventorySyncFailedFor.set(result.ok ? null : order.order_id);
      this.perf.record("order_detail_action_ms", startedAt, { result: result.ok ? "success" : "error", action: "retry_delivery_inventory" });
      this.showActionToast(result.ok
        ? "Inventario de la entrega ajustado y comprobado."
        : "No se pudo ajustar el inventario. Sigue marcado como pendiente; revisa tu conexión e intenta de nuevo.");
    } finally {
      this.retryingDeliveryInventory.set(false);
      await this.refreshEvents().catch(() => undefined);
    }
  }

  async quickShipToDurango(order: Order): Promise<void> {
    this.orderHeadMenuOpen.set(false);
    await this.createShipmentFromOrder(order, "durango", "");
  }

  async createShipmentFromOperations(order: Order): Promise<void> {
    const destination = this.operationalDestination() === "otro"
      ? this.operationalCustomDestination().trim()
      : this.operationalDestination();
    await this.createShipmentFromOrder(order, destination || "durango", this.operationalNotes());
  }

  private async createShipmentFromOrder(order: Order, destination: string, notes: string): Promise<void> {
    if (!this.canCreateShipmentFromOrder(order) || this.savingOperationalAction()) return;
    const activeShipmentId = this.activeShipmentForOrder(order);
    if (activeShipmentId) {
      this.error.set("Este pedido ya está en un embarque activo. Usa el embarque existente o ciérralo antes de crear otro.");
      return;
    }
    this.savingOperationalAction.set(true);
    this.error.set(null);
    try {
      const customerName = this.customerDisplayName(order);
      const items = this.shipmentItemsForOrder(order, customerName);
      if (!items.length) {
        this.error.set("No hay paquetes cerrados para embarcar. Cierra la caja antes de crear el embarque.");
        return;
      }
      const financials = calculateOrderFinancials(order);
      const destinationLabel = String(destination || "durango").trim() || "durango";
      const shipmentId = await this.shipments.createShipment({
        title: `${customerName} · Pedido ${order.order_id}`,
        destination_location: destinationLabel,
        notes: notes.trim() || null,
        items,
        business_summaries: [
          {
            business_id: order.business_id,
            orders_total: 1,
            packages_total: items.filter((item) => item.type === "package").length,
            loose_items_total: items.filter((item) => item.type === "loose_item").reduce((sum, item) => sum + Number(item.quantity || 0), 0),
            sale_total: financials.netAmount,
            balance_due: financials.balanceDue,
          },
        ] as ShipmentBusinessSummary[],
      });
      await this.orders.updateOperationalState(
        order.order_id,
        { shipment_id: shipmentId },
        `Embarque preparado hacia ${destinationLabel}`,
      );
      this.operationsSheetOpen.set(false);
      this.showActionToast(`Embarque en proceso creado hacia ${destinationLabel}.`);
    } catch (error: any) {
      this.error.set(error?.message || "No se pudo crear el embarque.");
    } finally {
      this.savingOperationalAction.set(false);
    }
  }

  private shipmentItemsForOrder(order: Order, customerName: string): ShipmentItem[] {
    const closedPackages = (order.packages || []).filter((pkg) => pkg.state === "closed");
    if (!closedPackages.length && (order.packages || []).length > 0) return [];
    const packages = closedPackages;
    if (!packages.length) {
      return [
        {
          item_id: `pkg-${order.order_id}-full`,
          type: "package",
          status: "pending",
          order_id: order.order_id,
          business_id: order.business_id,
          customer_id: order.customer_id,
          customer_name: customerName,
          package_id: null,
          package_label: "Pedido completo",
          title: "Pedido completo",
          quantity: 1,
          contents: (order.items || []).map((item) => ({
            title: item.title,
            quantity: Number(item.quantity || 1),
            variant: item.variant || null,
            color: item.color || null,
          })),
        },
      ];
    }
    return packages.map((pkg) => ({
      item_id: `pkg-${order.order_id}-${pkg.package_id}`,
      type: "package",
      status: "pending",
      order_id: order.order_id,
      business_id: order.business_id,
      customer_id: order.customer_id,
      customer_name: customerName,
      package_id: pkg.package_id,
      package_label: pkg.label,
      title: pkg.label || "Paquete",
      quantity: 1,
      contents: (pkg.items || []).map((item) => ({
        title: item.name,
        quantity: Number(item.qty || 1),
        variant: item.size || item.variant || null,
        color: item.color || null,
      })),
    }));
  }

  private customerDisplayName(order: Order): string {
    const customer = order.customer_id ? this.customers.getById(order.customer_id) : null;
    return customer ? `${customer.first_name} ${customer.last_name}`.trim() || "Clienta" : "Clienta";
  }

  eventActor(event: any): string {
    if (!event) return "Usuario";
    if (typeof event.actor === "string" && event.actor.trim()) return event.actor;
    if (event.actor?.name) return event.actor.name;
    if (event.meta?.system) return "Sistema";
    return "Usuario";
  }

  relativeTime(value: string | Date | null | undefined): string {
    if (!value) return "";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const diffMs = Date.now() - date.getTime();
    const diffMin = Math.round(Math.abs(diffMs) / 60000);
    if (diffMin < 1) return "Justo ahora";
    if (diffMin < 60) return `Hace ${diffMin} min`;
    const diffHours = Math.round(diffMin / 60);
    if (diffHours < 24) return `Hace ${diffHours} h`;
    const diffDays = Math.round(diffHours / 24);
    if (diffDays < 7) return `Hace ${diffDays} d`;
    const diffWeeks = Math.round(diffDays / 7);
    if (diffWeeks < 5) return `Hace ${diffWeeks} sem`;
    const diffMonths = Math.round(diffDays / 30);
    if (diffMonths < 12) return `Hace ${diffMonths} mes`;
    const diffYears = Math.round(diffDays / 365);
    return `Hace ${diffYears} a`;
  }

  private toDate(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (typeof value === "object" && value !== null && typeof (value as { toDate?: unknown }).toDate === "function") {
      return (value as { toDate: () => Date }).toDate();
    }
    if (typeof value === "object" && value !== null && typeof (value as { seconds?: unknown }).seconds === "number") {
      return new Date(Number((value as { seconds: number }).seconds) * 1000);
    }
    const parsed = new Date(String(value));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private toMillis(value: unknown): number {
    return this.toDate(value)?.getTime() || 0;
  }

  dateShort(value: unknown): string {
    const date = this.toDate(value);
    if (!date) return "sin fecha";
    return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  allowedCapabilities(order: Order | null, userRole: string) {
    if (!order) {
      return {
        canEditItems: false,
        canConfirmItems: false,
        canRegisterReception: false,
        canCreatePackages: false,
        canAssignItemsToPackages: false,
        canPrintLabels: false,
        canDeliverByPackage: false,
        canRegisterPayment: false,
        canPack: false,
        limitedEdit: false,
      };
    }
    if (userRole === "viewer") {
      return {
        canEditItems: false,
        canConfirmItems: false,
        canRegisterReception: false,
        canCreatePackages: false,
        canAssignItemsToPackages: false,
        canPrintLabels: false,
        canDeliverByPackage: false,
        canRegisterPayment: false,
        canPack: false,
        limitedEdit: false,
      };
    }
    const packingAvailable = this.isPackingAvailable(order);
    switch (order.status) {
      case "borrador":
        return {
          canEditItems: true,
          canConfirmItems: false,
          canRegisterReception: false,
          canCreatePackages: false,
          canAssignItemsToPackages: false,
          canPrintLabels: false,
          canDeliverByPackage: false,
          canRegisterPayment: false,
          canPack: false,
          limitedEdit: false,
        };
      case "confirmando_proveedor":
      case "reservado_inventario":
      case "solicitado_proveedor":
      case "supplier_processing":
      case "en_transito":
        return {
          canEditItems: true,
          canConfirmItems: true,
          canRegisterReception: false,
          canCreatePackages: packingAvailable,
          canAssignItemsToPackages: packingAvailable,
          canPrintLabels: packingAvailable,
          canDeliverByPackage: false,
          canRegisterPayment: false,
          canPack: packingAvailable,
          limitedEdit: true,
        };
      case "recibido_qa":
      case "empaque":
        return {
          canEditItems: false,
          canConfirmItems: false,
          canRegisterReception: true,
          canCreatePackages: packingAvailable,
          canAssignItemsToPackages: packingAvailable,
          canPrintLabels: packingAvailable,
          canDeliverByPackage: false,
          canRegisterPayment: false,
          canPack: packingAvailable,
          limitedEdit: false,
        };
      case "en_ruta":
        return {
          canEditItems: false,
          canConfirmItems: false,
          canRegisterReception: false,
          canCreatePackages: false,
          canAssignItemsToPackages: false,
          canPrintLabels: true,
          canDeliverByPackage: true,
          canRegisterPayment: false,
          canPack: false,
          limitedEdit: true,
        };
      case "pagado":
        return {
          canEditItems: false,
          canConfirmItems: false,
          canRegisterReception: false,
          canCreatePackages: false,
          canAssignItemsToPackages: false,
          canPrintLabels: false,
          canDeliverByPackage: false,
          canRegisterPayment: false,
          canPack: false,
          limitedEdit: false,
        };
      case "pago_pendiente":
      case "ready_for_route":
      case "assigned_to_run":
      case "entregado":
      case "entregado_parcial":
      case "closed":
        return {
          canEditItems: false,
          canConfirmItems: false,
          canRegisterReception: false,
          canCreatePackages: false,
          canAssignItemsToPackages: false,
          canPrintLabels: false,
          canDeliverByPackage: false,
          canRegisterPayment: true,
          canPack: false,
          limitedEdit: false,
        };
      default:
        return {
          canEditItems: false,
          canConfirmItems: false,
          canRegisterReception: false,
          canCreatePackages: false,
          canAssignItemsToPackages: false,
          canPrintLabels: false,
          canDeliverByPackage: false,
          canRegisterPayment: false,
          canPack: false,
          limitedEdit: false,
        };
    }
  }

  phaseAction(order: Order | null): { actionId: string; label: string } | null {
    if (!order) return null;
    switch (order.status) {
      case "borrador":
      case "confirmando_proveedor":
      case "reservado_inventario":
      case "solicitado_proveedor":
        return { actionId: "confirm_items", label: "Confirmar existencias" };
      case "supplier_processing":
        return { actionId: "supplier_followup", label: "Marcar en transito proveedor" };
      case "en_transito":
      case "recibido_qa":
      case "empaque":
        if (this.canFinishPacking(order)) {
          return { actionId: "dispatch", label: "Terminar empaquetado" };
        }
        return { actionId: "pack", label: this.hasPackingStarted(order) ? "Terminar empaquetado" : "Empacar" };
      case "ready_for_route":
      case "assigned_to_run":
        return null;
      case "en_ruta":
        return { actionId: "deliver", label: "Registrar entrega" };
      case "entregado_parcial":
      case "pago_pendiente":
        return { actionId: "register_payment", label: "Registrar pago/conciliar" };
      default:
        return null;
    }
  }

  isPackingWorkflowPhase(order: Order | null): boolean {
    if (!order) return false;
    if (this.isPackingAvailable(order)) return true;
    const action = this.phaseAction(order)?.actionId;
    if (action === "pack" || action === "dispatch") return true;
    return order.status === "ready_for_route" || order.status === "assigned_to_run";
  }

  openActionModal(order: Order | null) {
    const action = this.phaseAction(order);
    if (!order || !action) return;
    if (action.actionId === "confirm_items" && order.items.length === 0) {
      this.actionContext.set(action);
      this.actionError.set("No hay items en el pedido.");
      this.actionModalOpen.set(true);
      return;
    }
    this.actionContext.set(action);
    this.actionError.set(null);
    this.actionModalOpen.set(true);
  }

  closeActionModal() {
    this.actionModalOpen.set(false);
  }

  closedPackagesCount(order: Order): number {
    return this.closedPackingBoxes(order).length;
  }

  packingBoxesCount(order: Order): number {
    return this.totalPackingBoxes(order);
  }

  deliveredPackagesCount(order: Order): number {
    return (order.packages || []).filter((pkg) => pkg.state === "entregado").length;
  }

  unassignedConfirmedItems(order: Order): number {
    return this.unpackedCount(order);
  }

  canDispatch(order: Order): boolean {
    return this.canFinishPacking(order);
  }

  hasEmptyPackages(order: Order | null): boolean {
    if (!order) return false;
    return (order.packages || []).some((pkg) => !this.packageHasItems(pkg));
  }

  canFinishPacking(order: Order): boolean {
    if (this.pendingPieces(order) > 0) return false;
    if (this.packBlockedCount(order) > 0) return false;
    if (this.closedPackagesCount(order) <= 0) return false;
    if (this.openPackingBoxes(order).length > 0) return false;
    if (this.hasEmptyPackages(order)) return false;
    if (this.unpackedCount(order) > 0) return false;
    return true;
  }

  supplierNameById(supplierId: string | null | undefined): string {
    if (!supplierId) return "Sin proveedor";
    return this.suppliers.getById(supplierId)?.display_name || supplierId;
  }

  groupDisplayName(group: { supplierName: string; items: OrderItem[] }): string {
    const items = group.items || [];
    if (items.length > 0 && items.every((item) => item.source === "inventario")) return "Inventario";
    if (items.length > 0 && items.every((item) => item.source === "manual")) return "Manual";
    return group.supplierName;
  }

  itemImage(item: OrderItem): string | null {
    const cached = this.itemImageByItemId();
    if (cached.has(item.item_id)) return cached.get(item.item_id) ?? null;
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
      const variant = (listing.items || []).find((v: any) => (v.variant_name || "") === (item.variant || "")) || null;
      return variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
    }

    return null;
  }

  private itemInitials(item: OrderItem): string {
    return (item.title || "?").slice(0, 2).toUpperCase();
  }

  groupedItemsBySupplier(order: Order): { supplierId: string | null; supplierName: string; items: OrderItem[] }[] {
    const groups = new Map<string | null, OrderItem[]>();
    for (const item of order.items || []) {
      const key = item.supplier_id ?? null;
      const list = groups.get(key) || [];
      list.push(item);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([supplierId, items]) => ({
      supplierId,
      supplierName: this.supplierNameById(supplierId),
      items,
    }));
  }

  availableStock(item: OrderItem): number | null {
    if (item.source !== "inventario" || !item.inventory_id) return null;
    return this.inventoryById().get(item.inventory_id)?.available_qty ?? null;
  }

  hasInsufficientStock(item: OrderItem): boolean {
    const available = this.availableStock(item);
    if (available === null) return false;
    return available < this.itemQuantity(item);
  }

  showStockConfidence(item: OrderItem): boolean {
    const available = this.availableStock(item);
    if (available === null) return false;
    return available >= this.itemQuantity(item);
  }

  insufficientItems(order: Order): OrderItem[] {
    return (order.items || []).filter((item) => this.hasInsufficientStock(item) || this.isOutOfStockConfirmation(item));
  }

  insufficientItemsCount(order: Order): number {
    return this.insufficientItems(order).length;
  }

  outOfStockItemsCount(order: Order): number {
    return (order.items || []).filter((item) => item.confirmation_state === "out_of_stock").length;
  }

  confirmedItemsCount(order: Order): number {
    return (order.items || []).filter((item) => item.confirmation_state === "confirmed").length;
  }

  pendingConfirmationItemsCount(order: Order): number {
    return (order.items || []).filter((item) => !item.confirmation_state || item.confirmation_state === "pending").length;
  }

  readyItemsCount(order: Order): number {
    return (order.items || []).filter((item) => !this.hasInsufficientStock(item)).length;
  }

  filteredProductItems(order: Order): OrderItem[] {
    const items = order.items || [];
    switch (this.productStockFilter()) {
      case "out_of_stock":
        return items.filter((item) => item.confirmation_state === "out_of_stock");
      case "confirmed":
        return items.filter((item) => item.confirmation_state === "confirmed");
      case "pending":
        return items.filter((item) => !item.confirmation_state || item.confirmation_state === "pending");
      default:
        return items;
    }
  }

  setProductStockFilter(filter: "all" | "out_of_stock" | "confirmed" | "pending") {
    this.productStockFilter.set(filter);
  }

  estado_confirmacion(item: OrderItem): EstadoConfirmacion {
    if (item.confirmation_state === "confirmed") return "confirmado";
    if (item.confirmation_state === "out_of_stock" || (item.confirmation_state as unknown) === "sin_stock") return "sin_stock";
    return "pendiente";
  }

  isPendingConfirmation(item: OrderItem): boolean {
    return this.estado_confirmacion(item) === "pendiente";
  }

  isConfirmedConfirmation(item: OrderItem): boolean {
    return this.estado_confirmacion(item) === "confirmado";
  }

  isOutOfStockConfirmation(item: OrderItem): boolean {
    return this.estado_confirmacion(item) === "sin_stock";
  }

  confirmedReadyItems(order: Order): number {
    return (order.items || []).filter((item) => this.isConfirmedConfirmation(item)).length;
  }

  confirmExistencesActionLabel(order: Order): string {
    return `Confirmar existencias · ${this.confirmedPieces(order)}/${this.totalPieces(order)}`;
  }

  isConfirmExistencesReady(order: Order): boolean {
    return this.totalItems(order) > 0 && this.allItemsResolved(order);
  }

  productCardId(item: OrderItem): string {
    return `product-card-${item.item_id}`;
  }

  shouldShowStockFab(order: Order): boolean {
    return this.showStockFab() && this.totalItems(order) >= 8 && this.insufficientItemsCount(order) > 0;
  }

  scrollToFirstInsufficientProduct(order: Order) {
    const target = this.insufficientItems(order)[0];
    if (!target) return;
    this.productStockFilter.set("all");
    setTimeout(() => {
      document.getElementById(this.productCardId(target))?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }

  hasStockAvailable(item: OrderItem): boolean {
    const available = this.availableStock(item);
    if (available === null) return true;
    return available >= this.itemQuantity(item);
  }

  maxConfirmableQty(item: OrderItem): number {
    const qty = this.itemQuantity(item);
    const available = this.availableStock(item);
    if (available === null) return qty;
    return Math.max(0, Math.min(qty, Math.trunc(available)));
  }

  private cardMaxConfirmableQty(item: OrderItem): number {
    if (item.source === "inventario") return this.itemQuantity(item);
    return this.maxConfirmableQty(item);
  }

  hasStockForSmartConfirm(item: OrderItem): boolean {
    return this.maxConfirmableQty(item) > 0;
  }

  canQuickCheck(item: OrderItem): boolean {
    return !this.isConfirmedConfirmation(item);
  }

  isQuickConfirmed(item: OrderItem): boolean {
    return this.isConfirmedConfirmation(item) && this.confirmedQty(item) >= this.itemQuantity(item);
  }

  async quickConfirmItem(order: Order, item: OrderItem) {
    if (!this.canQuickCheck(item) || this.isQuickConfirming(item)) return;
    this.quickConfirming.update((current) => ({ ...current, [item.item_id]: true }));
    try {
      this.confirmQtyDraft.update((current) => ({
        ...current,
        [item.item_id]: this.itemQuantity(item),
      }));
      await this.confirmItem(order, item);
    } finally {
      this.quickConfirming.update((current) => ({ ...current, [item.item_id]: false }));
    }
  }

  isQuickConfirming(item: OrderItem): boolean {
    return !!this.quickConfirming()[item.item_id];
  }

  getCardDraftConfirmedQty(item: OrderItem): number {
    const max = this.cardMaxConfirmableQty(item);
    const draft = this.confirmQtyDraft()[item.item_id];
    if (typeof draft === "number") {
      // If the item was marked out_of_stock, draft is usually 0.
      // Allow switching back to confirmed using the max confirmable qty.
      if (this.isOutOfStockConfirmation(item) && draft <= 0 && max > 0) return max;
      return this.normalizeConfirmedQty(draft, max);
    }
    if (this.isConfirmedConfirmation(item)) return this.normalizeConfirmedQty(this.confirmedQty(item), max);
    return max;
  }

  setCardDraftConfirmedQty(item: OrderItem, value: unknown) {
    const max = this.cardMaxConfirmableQty(item);
    const next = this.normalizeConfirmedQty(value, max);
    this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: next }));
  }

  increaseCardConfirmedQty(item: OrderItem) {
    this.setCardDraftConfirmedQty(item, this.getCardDraftConfirmedQty(item) + 1);
  }

  decreaseCardConfirmedQty(item: OrderItem) {
    this.setCardDraftConfirmedQty(item, this.getCardDraftConfirmedQty(item) - 1);
  }

  async confirmarItem(item: OrderItem) {
    const order = this.order();
    if (!order || !this.isConfirmItemsPhase(order)) return;
    if (this.isQuickConfirming(item)) return;
    this.quickConfirming.update((current) => ({ ...current, [item.item_id]: true }));
    try {
      const qty = this.getCardDraftConfirmedQty(item);
      if (qty <= 0) {
        await this.markOutOfStock(order, item);
        return;
      }
      this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: qty }));
      await this.confirmItem(order, item);
    } finally {
      this.quickConfirming.update((current) => ({ ...current, [item.item_id]: false }));
    }
  }

  async decreaseConfirmedCounter(item: OrderItem) {
    const max = this.cardMaxConfirmableQty(item);
    if (max <= 0 || this.isQuickConfirming(item)) return;
    const current = this.getCardDraftConfirmedQty(item);
    const next = Math.max(0, current - 1);
    if (next === current) return;
    this.setCardDraftConfirmedQty(item, next);
    if (next <= 0) {
      await this.marcarAgotado(item);
      return;
    }
    await this.confirmarItem(item);
  }

  async increaseConfirmedCounter(item: OrderItem) {
    const max = this.cardMaxConfirmableQty(item);
    if (max <= 0 || this.isQuickConfirming(item)) return;
    const current = this.getCardDraftConfirmedQty(item);
    const next = Math.min(max, current + 1);
    if (next === current) return;
    this.setCardDraftConfirmedQty(item, next);
    await this.confirmarItem(item);
  }

  async marcarAgotado(item: OrderItem) {
    const order = this.order();
    if (!order || !this.isConfirmItemsPhase(order)) return;
    if (this.isOutOfStockConfirmation(item) || this.isQuickConfirming(item)) return;
    this.quickConfirming.update((current) => ({ ...current, [item.item_id]: true }));
    try {
      await this.markOutOfStock(order, item);
    } finally {
      this.quickConfirming.update((current) => ({ ...current, [item.item_id]: false }));
    }
  }

  async confirmarTodoDisponible() {
    const order = this.order();
    if (!order || !this.isConfirmItemsPhase(order)) return;
    if (!this.canEditItems(order)) return;

    // Solo pendientes: un artículo marcado agotado no vuelve a "disponible" en masa.
    const pending = (order.items || []).filter((item) => this.isPendingConfirmation(item));
    if (pending.length === 0) return;

    await this.confirmGroup(order, pending);
    await this.refreshEvents();
    this.showActionToast("Todos los productos pendientes se marcaron como disponibles.");
  }

  pendingSupplierReceptionItems(order: Order): OrderItem[] {
    // Sin las líneas de proveedor cargadas no se sabe qué falta recibir.
    if (supplierReceiptBlocked(order) || !this.supplierOpsReady()) return [];
    return (order.items || []).filter(
      (item) =>
        this.isConfirmedConfirmation(item)
        && this.isSupplierManagedItem(item)
        && !this.isSupplierItemReceived(order, item),
    );
  }

  productBulkActionType(order: Order | null): "mark_available" | "mark_received" | null {
    if (!order || supplierReceiptBlocked(order)) return null;
    if (this.productBulkActionSaving()) return "mark_received";
    if (this.isConfirmItemsPhase(order)) return "mark_available";
    if (order.status === "empaque") return null;
    if (this.pendingSupplierReceptionItems(order).length > 0) return "mark_received";
    return null;
  }

  canRunProductBulkAction(order: Order | null): boolean {
    if (!order || !this.canEditItems(order) || this.productBulkActionSaving()) return false;
    const actionType = this.productBulkActionType(order);
    if (actionType === "mark_available") {
      return this.canUseStockMenuActions(order) && this.pendingConfirmationItemsCount(order) > 0;
    }
    if (actionType === "mark_received") {
      return this.pendingSupplierReceptionItems(order).length > 0;
    }
    return false;
  }

  async runProductBulkAction() {
    const order = this.order();
    if (!order || !this.canEditItems(order) || this.productBulkActionSaving()) return;
    const actionType = this.productBulkActionType(order);
    if (actionType === "mark_available") {
      await this.confirmarTodoDisponible();
      return;
    }
    if (actionType === "mark_received") {
      await this.marcarTodoRecibido(order);
    }
  }

  private async marcarTodoRecibido(order: Order) {
    if (order.status === "empaque") return;
    const targets = this.pendingSupplierReceptionItems(order);
    if (targets.length === 0) return;

    this.productBulkActionSaving.set(true);
    this.productBulkActionProgress.set({ completed: 0, total: targets.length });
    this.setItemsActionLoading(targets, true);
    this.actionError.set(null);

    try {
      await this.supplierOperations.upsertFromConfirmedOrder(order, this.customerName(order));
      const results = await this.mapWithConcurrency(
        targets,
        4,
        async (item): Promise<SupplierBulkReceiptResult> => {
          const opId = this.supplierOpId(order, item);
          try {
            await this.supplierOperations.receiveLineAndAllocate(
              opId,
              `${opId}:recibido`,
              {
                refreshInventory: false,
                reloadSupplierOperations: false,
                syncOrderStatus: false,
              },
            );
            return { item, error: null };
          } catch (error) {
            // Solo una línea fallida vuelve a habilitar su botón en este momento.
            this.setItemActionLoading(item, false);
            return {
              item,
              error: error instanceof Error ? error.message : "Error desconocido al recibir el producto.",
            };
          } finally {
            // Las líneas recibidas siguen "Procesando…" hasta recargar las operaciones:
            // antes su botón "Recibir proveedor" reaparecía con la línea ya recibida.
            this.productBulkActionProgress.update((current) => current
              ? { ...current, completed: Math.min(current.total, current.completed + 1) }
              : current);
          }
        },
      );

      const successful = results.filter((result) => result.error === null);
      const failed = results.filter((result) => result.error !== null);

      if (successful.length > 0) {
        const successfulIds = new Set(successful.map((result) => result.item.item_id));
        const liveOrder = this.orders.getById(order.order_id);
        if (!liveOrder || supplierReceiptBlocked(liveOrder)) throw new Error("El pedido cambió durante la recepción. Revisa su estado.");
        const nextItems = (liveOrder.items || []).map((item) => successfulIds.has(item.item_id)
          ? { ...item, state: "recibido_qa" as const }
          : item);
        await this.orders.updateItems(order.order_id, nextItems, liveOrder.items || []);
        await this.orders.syncDerivedStatus(order.order_id);
        await Promise.all(
          successful.map(({ item }) => this.logOrderEventBestEffort(
            order.order_id,
            "ITEM_RECEIVED_QA",
            `Recibido desde proveedor: ${item.title}`,
            { itemId: item.item_id, supplierOpId: this.supplierOpId(order, item) },
          )),
        );
      }

      const cacheRefreshes = await Promise.allSettled([
        this.inventory.loadFromFirestore({ includeMovements: false }),
        this.supplierOperations.loadForOrder(order.order_id, order.business_id),
      ]);
      const cacheRefreshFailed = cacheRefreshes.some((result) => result.status === "rejected");
      await this.refreshEvents().catch(() => undefined);

      if (failed.length > 0) {
        const firstError = failed[0].error;
        const failureMessage =
          `${failed.length} de ${targets.length} producto(s) no se pudieron recibir. Puedes reintentar los pendientes.`
          + (firstError ? ` Primer error: ${firstError}` : "");
        this.actionError.set(failureMessage);
        void this.showPopupAlert(failureMessage, "Recepción incompleta");
      } else if (cacheRefreshFailed) {
        const refreshMessage = "Los productos se recibieron, pero no se pudo actualizar toda la información en pantalla. Recarga la página.";
        this.actionError.set(refreshMessage);
        void this.showPopupAlert(refreshMessage, "Actualización pendiente");
      } else {
        this.actionError.set(null);
      }

      if (successful.length > 0) {
        const suffix = failed.length > 0 ? `; ${failed.length} pendiente(s).` : ".";
        this.showActionToast(`${successful.length} producto(s) recibido(s)${suffix}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error desconocido al recibir los productos.";
      const failureMessage = `No se pudo completar la recepción masiva: ${message}`;
      this.actionError.set(failureMessage);
      void this.showPopupAlert(failureMessage, "No se pudo completar");
    } finally {
      this.setItemsActionLoading(targets, false);
      this.productBulkActionSaving.set(false);
      this.productBulkActionProgress.set(null);
    }
  }

  productBulkActionProgressLabel(): string {
    const progress = this.productBulkActionProgress();
    if (!progress) return "Procesando recepción...";
    if (progress.completed >= progress.total) return "Finalizando recepción...";
    return `Recibiendo ${progress.completed} de ${progress.total}...`;
  }

  private async mapWithConcurrency<T, R>(
    items: readonly T[],
    concurrency: number,
    task: (item: T) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await task(items[index]);
      }
    };
    const workerCount = Math.min(items.length, Math.max(1, Math.trunc(concurrency)));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  }

  canMagicConfirm(order: Order): boolean {
    return (order.items || []).some(
      (item) => !this.isConfirmedConfirmation(item) && (item.source === "inventario" || this.hasStockForSmartConfirm(item)),
    );
  }

  async magicConfirmAvailable(order: Order) {
    const targets = (order.items || []).filter((item) => !this.isConfirmedConfirmation(item));
    if (targets.length === 0) return;
    await Promise.all(
      targets.map(async (item) => {
        const qty = item.source === "inventario" ? this.itemQuantity(item) : this.maxConfirmableQty(item);
        if (qty <= 0) {
          await this.markOutOfStock(order, item);
          return;
        }
        this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: qty }));
        await this.confirmItem(order, item);
      }),
    );
  }

  hasPendingItems(order: Order): boolean {
    return (order.items || []).some((item) => !this.isConfirmedConfirmation(item));
  }

  canBatchMarkAvailable(order: Order): boolean {
    return this.canMagicConfirm(order);
  }

  async markVisibleAsAvailable(order: Order) {
    await this.magicConfirmAvailable(order);
  }

  shouldMagnetizeInsufficientTab(order: Order): boolean {
    return this.insufficientItemsCount(order) > 0;
  }

  confirmedItems(order: Order): OrderItem[] {
    return (order.items || []).filter((item) => item.confirmation_state === "confirmed");
  }

  totalPieces(order: Order): number {
    return (order.items || []).reduce((sum, item) => sum + this.itemQuantity(item), 0);
  }

  confirmedPiecesPercent(order: Order): number {
    const total = this.totalPieces(order);
    if (total <= 0) return 0;
    const pct = (this.confirmedPieces(order) * 100) / total;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  resolvedPieces(order: Order): number {
    return this.confirmedPieces(order) + this.outOfStockPieces(order);
  }

  resolvedPiecesPercent(order: Order): number {
    const total = this.totalPieces(order);
    if (total <= 0) return 0;
    const pct = (this.resolvedPieces(order) * 100) / total;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  totalItems(order: Order): number {
    return (order.items || []).length;
  }

  resolvedItems(order: Order): number {
    return (order.items || []).filter((item) => item.confirmation_state && item.confirmation_state !== "pending").length;
  }

  confirmedPieces(order: Order): number {
    return (order.items || []).reduce((sum, item) => sum + this.itemConfirmedPieces(item), 0);
  }

  outOfStockPieces(order: Order): number {
    return (order.items || []).reduce((sum, item) => sum + this.itemOutOfStockPieces(item), 0);
  }

  pendingPieces(order: Order): number {
    return (order.items || []).reduce((sum, item) => sum + this.itemPendingPieces(item), 0);
  }

  allItemsResolved(order: Order): boolean {
    return (order.items || []).every((item) => item.confirmation_state && item.confirmation_state !== "pending");
  }

  unresolvedItemsCount(order: Order): number {
    return (order.items || []).filter((item) => !item.confirmation_state || item.confirmation_state === "pending").length;
  }

  missingSupplierCount(order: Order): number {
    return this.confirmedItems(order).filter((item) => item.source === "catalogo" && !item.supplier_id).length;
  }

  canEditItems(order: Order | null): boolean {
    if (!order) return false;
    if (this.userRole() === "viewer") return false;
    if (this.isOrderClosed(order)) return false;
    // `pago_pendiente`/`pagado_parcial` no cuentan como cerrados, pero si ya hubo entrega
    // los artículos no se editan: lo que sigue es postventa (devolución).
    if (order.delivery_status === "delivered" || hasDeliveryEvidence(order)) return false;
    return true;
  }

  canEditClientaPrice(order: Order | null = this.order()): boolean {
    if (!order || !this.canEditItems(order)) return false;
    if (this.isManualSource()) return true;
    if (this.selectedCatalogProduct()) return true;
    return this.isEditMode() && this.orderBusinessId(order) === "bm";
  }

  showClientaDiscountButton(): boolean {
    return this.canSubmitNewItem() && this.clientaDiscountBasePrice() !== null;
  }

  clientaDiscountBasePrice(): number | null {
    if (this.selectedCatalogProduct()) return this.catalogBasePrice("clienta");
    return this.newItemPricePublic();
  }

  addItemSubmitDisabled(order: Order | null = this.order()): boolean {
    return !this.canSubmitNewItem()
      || !!this.newItemCostError()
      || !this.canEditItems(order)
      || this.addItemSaving()
      || this.addItemProvisionalEditorOpen()
      || (this.isManualBelowCost() && !this.manualBelowCostAuthorized())
      || (this.newItemSource() === "inventario" && this.inventoryCheckBlocksSubmit());
  }

  /**
   * Agregar inventario, o aumentar la cantidad de un artículo de inventario, necesita
   * existencias frescas. Editar precio, nombre o bajar la cantidad no: antes el botón
   * quedaba bloqueado mientras se releía todo el inventario y el modal parecía congelado.
   */
  private inventoryCheckBlocksSubmit(): boolean {
    const target = this.isEditMode() ? this.editTargetItem() : null;
    const needsAvailability = !target || this.normalizedNewItemQty() > this.itemQuantity(target);
    if (!needsAvailability) return false;
    return this.inventorySourceLoading() || !!this.inventorySourceError() || !!this.newItemInventoryQuantityError();
  }

  addItemSelectionImages(): readonly ProductSelectionImage[] {
    const rows: ProductSelectionImage[] = [];
    const seen = new Set<string>();
    const add = (url: string | null | undefined, label: string, color: string | null = null) => {
      const cleanUrl = String(url || "").trim();
      if (!cleanUrl || seen.has(cleanUrl)) return;
      seen.add(cleanUrl);
      rows.push({ id: `image-${rows.length + 1}`, url: cleanUrl, label, color });
    };

    const doc = this.selectedCatalogDoc();
    for (const color of doc?.product_colors || []) add(color.image_url, color.name || "Imagen por color", color.name || null);
    for (const [index, url] of (doc?.cover_images || []).entries()) add(url, `Imagen general ${index + 1}`);
    add(doc?.preview_image_url, "Vista principal");
    for (const [index, url] of this.selectedCatalogSourceImages().entries()) add(url, `Imagen sin asignar ${index + 1}`);

    const result = this.selectedCatalogSearchResult();
    for (const variant of result?.variants || []) add(variant.image_url, variant.color || variant.size || variant.name, variant.color || null);
    add(this.selectedCatalogProduct()?.image_url, this.newItemColor() || "Imagen del producto", this.newItemColor() || null);
    add(this.selectedPreview()?.image, this.newItemColor() || "Imagen seleccionada", this.newItemColor() || null);
    return rows;
  }

  addItemCurrentImageId(): string | null {
    const current = this.selectedPreview()?.image;
    return this.addItemSelectionImages().find((image) => image.url === current)?.id || null;
  }

  addItemAvailableVariants(): readonly string[] {
    const resultVariants = (this.selectedCatalogSearchResult()?.variants || [])
      .map((product) => String(product.size || "").trim())
      .filter(Boolean);
    const options = [...this.catalogVariantOptions(), ...resultVariants];
    if (!options.length && this.newItemVariant().trim()) options.push(this.newItemVariant().trim());
    return Array.from(new Set(options));
  }

  addItemAvailableColors(): readonly string[] {
    const resultColors = (this.selectedCatalogSearchResult()?.variants || [])
      .map((product) => String(product.color || "").trim())
      .filter(Boolean);
    const options = [...this.catalogColorOptions(), ...resultColors];
    if (!options.length && this.newItemColor().trim()) options.push(this.newItemColor().trim());
    return Array.from(new Set(options));
  }

  addItemCombinationCount(): number {
    const variants = this.selectedCatalogSearchResult()?.variants;
    if (variants?.length) return variants.length;
    return this.addItemAvailableVariants().length * this.addItemAvailableColors().length;
  }

  selectedProductCode(): string | null {
    const product = this.selectedCatalogProduct();
    if (product) return this.catalogProductDisplayCode(product);
    return this.newItemSku() || this.newItemProductId();
  }

  clearSelectedAddItemProduct(): void {
    const source = this.newItemSource();
    this.clearAddItemDraftForSourceChange();
    this.newItemSource.set(source);
    this.showProductList.set(true);
    this.focusProductSearchInput();
  }

  onAddItemCatalogOptionChange(option: CatalogProductOption): void {
    const result = this.selectedCatalogSearchResult();
    if (result?.variants.length) {
      const matching = result.variants.find((product) => (
        this.sameText(product.size, option.variant) && this.sameText(product.color, option.color)
      )) || result.variants.find((product) => this.sameText(product.size, option.variant)) || result.variants[0];
      if (matching) {
        this.applyCatalogProductSelection(matching, result, false);
        return;
      }
    }
    if (option.variant !== this.newItemVariant()) this.onVariantChange(option.variant);
    if (option.color !== this.newItemColor() && this.catalogColorOptions().includes(option.color)) this.onColorChange(option.color);
    this.captureOfficialAddItemOption();
  }

  onAddItemProvisionalEditorChange(open: boolean): void {
    this.addItemProvisionalEditorOpen.set(open);
  }

  onAddItemProvisionalApply(option: ProvisionalProductOption): void {
    if (this.newItemSource() !== "catalogo") return;
    this.addItemProvisionalOption.set(option);
    this.pendingNewItemImageFile.set(option.uploadedFile || null);
    this.newItemVariant.set(option.variant);
    this.newItemColor.set(option.color);
    this.newItemVariantId.set(null);
    this.selectedPreview.update((preview) => preview ? {
      ...preview,
      variant: option.variant,
      color: option.color,
      image: option.imageUrl,
    } : preview);
  }

  clearAddItemProvisionalOption(): void {
    this.addItemProvisionalOption.set(null);
    this.pendingNewItemImageFile.set(null);
    this.newItemVariant.set(this.officialItemVariant());
    this.newItemColor.set(this.officialItemColor());
    this.newItemVariantId.set(this.officialItemVariantId());
    this.selectedPreview.update((preview) => preview ? {
      ...preview,
      variant: this.officialItemVariant(),
      color: this.officialItemColor(),
      image: this.officialItemImage(),
    } : preview);
  }

  increaseNewItemQty(): void {
    const current = this.normalizedNewItemQty();
    const maxQty = this.newItemQuantityMax();
    if (maxQty !== null && current >= maxQty) return;
    this.newItemQty.set(current + 1);
  }

  decreaseNewItemQty(): void {
    this.newItemQty.set(Math.max(1, this.normalizedNewItemQty() - 1));
  }

  normalizedNewItemQty(): number {
    return Math.max(1, Math.trunc(Number(this.newItemQty()) || 1));
  }

  inventoryAvailableQty(item: InventoryItem): number {
    const value = Number(item.available_qty ?? 0);
    return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  }

  canIncreaseNewItemQty(): boolean {
    const maxQty = this.newItemQuantityMax();
    return maxQty === null || this.normalizedNewItemQty() < maxQty;
  }

  selectedInventoryAvailabilityLabel(): string | null {
    if (this.inventorySourceLoading()) return "Actualizando piezas disponibles...";
    if (this.inventorySourceError()) return null;
    const available = this.selectedInventoryAvailableQty();
    if (available === null) return null;
    const target = this.isEditMode() ? this.editTargetItem() : null;
    if (target?.source === "inventario" && target.inventory_id === this.newItemInventoryId()) {
      return `${available} pieza(s) adicionales disponibles · máximo ${this.newItemQuantityMax()} en el pedido.`;
    }
    return `${available} pieza(s) disponibles para agregar.`;
  }

  nextStatus(order: Order | null): OrderStatus | null {
    if (!order) return null;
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
    ];
    const idx = flow.indexOf(order.status);
    if (idx === -1 || idx === flow.length - 1) return null;
    return flow[idx + 1];
  }

  advance(order: Order | null) {
    const next = this.nextStatus(order);
    if (order && next) this.orders.updateStatus(order.order_id, next);
  }

  setItemState(orderId: string, item: OrderItem, state: OrderItemState) {
    this.orders.updateItemState(orderId, item.item_id, state);
  }

  async confirmItem(order: Order, item: OrderItem) {
    const qty = this.getDraftConfirmedQty(item);
    if (qty <= 0) {
      await this.markOutOfStock(order, item);
      return;
    }
    this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: qty }));
    if (item.source === "manual") {
      const inventoryId = await this.ensureManualItemReservedInInventory(order, item, qty);
      const current = this.orders.getById(order.order_id) || order;
      const nextItems = (current.items || []).map((row) =>
        row.item_id === item.item_id
          ? this.linkManualItemToInventory(row, inventoryId, qty)
          : row,
      );
      await this.orders.updateItems(order.order_id, nextItems, current.items || []);
    } else {
      await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
        confirmation_state: "confirmed",
        confirmed_qty: qty,
      });
    }
    await this.logItemConfirmationEvent(order, item, "confirmed", qty);
  }

  async markOutOfStock(order: Order, item: OrderItem) {
    this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: 0 }));
    await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
      confirmation_state: "out_of_stock",
      confirmed_qty: 0,
    });
    await this.logItemConfirmationEvent(order, item, "out_of_stock", 0);
  }

  groupUnresolvedCount(items: OrderItem[]): number {
    return items.filter((item) => !item.confirmation_state || item.confirmation_state === "pending").length;
  }

  groupConfirmedCount(items: OrderItem[]): number {
    return items.reduce((sum, item) => sum + this.itemConfirmedPieces(item), 0);
  }

  groupOutOfStockCount(items: OrderItem[]): number {
    return items.reduce((sum, item) => sum + this.itemOutOfStockPieces(item), 0);
  }

  groupPendingCount(items: OrderItem[]): number {
    return items.reduce((sum, item) => sum + this.itemPendingPieces(item), 0);
  }

  async confirmGroup(order: Order, items: OrderItem[]) {
    const pending = items.filter((item) => item.confirmation_state !== "confirmed");
    if (pending.length === 0) return;
    this.confirmQtyDraft.update((current) => {
      const next = { ...current };
      for (const item of pending) next[item.item_id] = this.normalizeConfirmedQty(item.quantity, item.quantity);
      return next;
    });
    const manualInventoryIds = new Map<string, string>();
    for (const item of pending) {
      if (item.source !== "manual") continue;
      const qty = this.normalizeConfirmedQty(item.quantity, item.quantity);
      if (qty <= 0) continue;
      const inventoryId = await this.ensureManualItemReservedInInventory(order, item, qty);
      manualInventoryIds.set(item.item_id, inventoryId);
    }

    const pendingIds = new Set(pending.map((item) => item.item_id));
    const current = this.orders.getById(order.order_id) || order;
    const nextItems = (current.items || []).map((item) => {
      if (!pendingIds.has(item.item_id)) return item;
      const qty = this.normalizeConfirmedQty(item.quantity, item.quantity);
      const inventoryId = manualInventoryIds.get(item.item_id);
      if (inventoryId) return this.linkManualItemToInventory(item, inventoryId, qty);
      return {
        ...item,
        confirmation_state: "confirmed" as const,
        confirmed_qty: qty,
      };
    });
    await this.orders.updateItems(order.order_id, nextItems, current.items || []);
    await this.orders.logEvent(order.order_id, "existence_confirmed", "Confirmación masiva de existencias", {
      items: pending.map((item) => item.item_id),
      qty: pending.length,
    });
  }

  async outOfStockGroup(order: Order, items: OrderItem[]) {
    const pending = items.filter((item) => item.confirmation_state !== "out_of_stock");
    if (pending.length === 0) return;
    this.confirmQtyDraft.update((current) => {
      const next = { ...current };
      for (const item of pending) next[item.item_id] = 0;
      return next;
    });
    await Promise.all(
      pending.map((item) =>
        this.orders.updateItemConfirmation(order.order_id, item.item_id, {
          confirmation_state: "out_of_stock",
          confirmed_qty: 0,
        }),
      ),
    );
    await this.orders.logEvent(order.order_id, "out_of_stock_marked", "Marcado masivo de items agotados", {
      items: pending.map((item) => item.item_id),
      qty: pending.length,
    });
  }

  private async logItemConfirmationEvent(
    order: Order,
    item: OrderItem,
    state: "confirmed" | "out_of_stock",
    confirmedQty: number,
  ) {
    if (state === "confirmed") {
      await this.orders.logEvent(order.order_id, "existence_confirmed", "Item marcado disponible", {
        itemId: item.item_id,
        itemTitle: item.title,
        confirmed_qty: confirmedQty,
      });
      await this.refreshEvents();
      return;
    }
    await this.orders.logEvent(order.order_id, "out_of_stock_marked", "Item marcado agotado", {
      itemId: item.item_id,
      itemTitle: item.title,
      confirmed_qty: 0,
    });
    await this.refreshEvents();
  }

  confirmedQty(item: OrderItem): number {
    if (typeof item.confirmed_qty === "number") {
      return this.normalizeConfirmedQty(item.confirmed_qty, item.quantity);
    }
    if (item.confirmation_state === "confirmed") {
      return this.normalizeConfirmedQty(item.quantity, item.quantity);
    }
    return 0;
  }

  getDraftConfirmedQty(item: OrderItem): number {
    const draft = this.confirmQtyDraft()[item.item_id];
    if (typeof draft === "number") return this.normalizeConfirmedQty(draft, item.quantity);
    return this.confirmedQty(item);
  }

  setDraftConfirmedQty(item: OrderItem, value: unknown) {
    const next = this.normalizeConfirmedQty(value, item.quantity);
    this.confirmQtyDraft.update((current) => ({ ...current, [item.item_id]: next }));
  }

  increaseDraftConfirmedQty(item: OrderItem) {
    this.setDraftConfirmedQty(item, this.getDraftConfirmedQty(item) + 1);
  }

  decreaseDraftConfirmedQty(item: OrderItem) {
    this.setDraftConfirmedQty(item, this.getDraftConfirmedQty(item) - 1);
  }

  hasPartialConfirmation(item: OrderItem): boolean {
    return item.confirmation_state === "confirmed" && this.confirmedQty(item) < item.quantity;
  }

  private itemOutOfStockPieces(item: OrderItem): number {
    if (item.confirmation_state === "out_of_stock" || (item.confirmation_state as unknown) === "sin_stock") {
      return this.itemQuantity(item);
    }
    if (item.confirmation_state !== "confirmed") return 0;
    return Math.max(0, this.itemQuantity(item) - this.confirmedQty(item));
  }

  private itemConfirmedPieces(item: OrderItem): number {
    return this.confirmedQty(item);
  }

  private itemPendingPieces(item: OrderItem): number {
    if (item.confirmation_state && item.confirmation_state !== "pending") return 0;
    return Math.max(0, this.itemQuantity(item) - this.confirmedQty(item));
  }

  itemQuantity(item: OrderItem): number {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty)) return 0;
    return Math.max(0, Math.trunc(qty));
  }

  private normalizeConfirmedQty(value: unknown, max: number): number {
    const qty = Number(value);
    if (!Number.isFinite(qty)) return 0;
    return Math.max(0, Math.min(max, Math.round(qty)));
  }

  async markSubstitute(order: Order, item: OrderItem) {
    await this.orders.updateItemConfirmationState(order.order_id, item.item_id, "substitute");
  }

  async receiveItem(order: Order, item: OrderItem, options: { silentToast?: boolean } = {}) {
    const live = this.orders.getById(order.order_id);
    if (!live || supplierReceiptBlocked(order) || supplierReceiptBlocked(live)) return;
    const current = live.items.find(row => row.item_id === item.item_id);
    if (!current || this.isItemActionLoading(current)) return;
    if (this.isSupplierManagedItem(current) && (!this.supplierOpsReady() || !this.isConfirmedConfirmation(current)
      || this.isSupplierItemReceived(live, current))) return;
    order = live;
    item = current;
    this.setItemActionLoading(item, true);
    try {
      if (this.isSupplierManagedItem(item)) {
        await this.receiveSupplierItem(order, item, options);
        return;
      }
      await this.orders.updateItemState(order.order_id, item.item_id, "recibido_qa");
      await this.orders.logEvent(order.order_id, "ITEM_RECEIVED_QA", `En transito proveedor: ${item.title}`, {
        itemId: item.item_id,
      });
      if (!options.silentToast) {
        this.showActionToast(`"${item.title}" recibido.`);
      }
    } finally {
      this.setItemActionLoading(item, false);
    }
  }

  async markPacked(order: Order, item: OrderItem) {
    if (this.isItemActionLoading(item)) return;
    if (!this.isItemReadyForPack(order, item)) {
      this.actionError.set(`No puedes empacar "${item.title}" porque sigue pendiente de recepción de proveedor.`);
      return;
    }
    this.setItemActionLoading(item, true);
    try {
      await this.orders.updateItemState(order.order_id, item.item_id, "empaque");
      await this.orders.logEvent(order.order_id, "ITEM_PACKED", `Empaque: ${item.title}`, {
        itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
        itemId: item.item_id,
      });
      this.actionError.set(null);
      this.showActionToast(`"${item.title}" en empaque.`);
    } finally {
      this.setItemActionLoading(item, false);
    }
  }

  isSupplierManagedItem(item: OrderItem): boolean {
    return item.source !== "inventario" && !!(item.supplier_id || "").trim();
  }

  isManualItem(item: OrderItem): boolean {
    return item.source === "manual";
  }

  unregisteredItems(order: Order): OrderItem[] {
    return (order.items || []).filter((item) => item.source === "manual");
  }

  unregisteredItemsCount(order: Order): number {
    return this.unregisteredItems(order).length;
  }

  private supplierOpId(order: Order, item: OrderItem): string {
    return `op-${order.order_id}-${item.item_id}`;
  }

  supplierOperationForItem(order: Order, item: OrderItem) {
    return this.supplierOperations
      .rows()
      .find(
        (row) =>
          row.order_id === order.order_id
          && row.reserved_for_order_id === order.order_id
          && row.order_item_id === item.item_id,
      ) || null;
  }

  isSupplierItemReceived(order: Order, item: OrderItem): boolean {
    if (!this.isSupplierManagedItem(item)) return true;
    if (this.isLateAddedItem(item) && this.isLateArrivalConfirmed(item)) return true;
    const op = this.supplierOperationForItem(order, item);
    if (!op) return false;
    return isSupplierReceiptComplete(op);
  }

  isItemReadyForPack(order: Order, item: OrderItem): boolean {
    if (item.confirmation_state !== "confirmed") return false;
    if (["cancelado", "devuelto"].includes(item.state)) return false;
    if (["empaque", "en_ruta", "entregado", "pagado"].includes(item.state)) return true;
    if (item.source === "inventario") return true;
    return this.isSupplierItemReceived(order, item);
  }

  packBlockedItems(order: Order): OrderItem[] {
    return (order.items || []).filter((item) => item.confirmation_state === "confirmed" && !this.isItemReadyForPack(order, item));
  }

  packBlockedCount(order: Order): number {
    return this.packBlockedItems(order).length;
  }

  canStartPacking(order: Order): boolean {
    return this.isPackingAvailable(order);
  }

  isPackingAvailable(order: Order): boolean {
    if (this.isOrderClosed(order)) return this.hasPackingStarted(order);
    return this.hasPackingStarted(order) || this.unpackedItems(order).length > 0;
  }

  isPackingComplete(order: Order): boolean {
    if (this.pendingPieces(order) > 0) return false;
    if (this.packBlockedCount(order) > 0) return false;
    if (this.unpackedCount(order) > 0) return false;
    return order.packing?.status === "done" || this.canFinishPacking(order);
  }

  packedCount(order: Order): number {
    const packedMap = this.packedQtyByItem(order);
    return this.confirmedItems(order).reduce((sum, item) => {
      const confirmed = Math.max(0, this.confirmedQty(item));
      const packed = Math.max(0, packedMap.get(item.item_id) || 0);
      return sum + Math.min(confirmed, packed);
    }, 0);
  }

  packingProgressPercent(order: Order): number {
    const totalConfirmed = this.confirmedPieces(order);
    if (totalConfirmed <= 0) return 0;
    const pct = (this.packedCount(order) * 100) / totalConfirmed;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  private async receiveSupplierItem(order: Order, item: OrderItem, options: { silentToast?: boolean } = {}) {
    if (!this.isSupplierManagedItem(item)) return;
    const opId = this.supplierOpId(order, item);
    try {
      await this.supplierOperations.upsertFromConfirmedOrder(order, this.customerName(order));
      await this.supplierOperations.updateStatus(opId, "recibido");
      const latest = this.orders.getById(order.order_id);
      if (!latest || supplierReceiptBlocked(latest)) return;
      await this.orders.updateItemState(order.order_id, item.item_id, "recibido_qa");
      await this.orders.syncDerivedStatus(order.order_id);
      await this.orders.logEvent(order.order_id, "ITEM_RECEIVED_QA", `Recibido desde proveedor: ${item.title}`, {
        itemId: item.item_id,
        supplierOpId: opId,
      });
      this.actionError.set(null);
      if (!options.silentToast) {
        this.showActionToast(`"${item.title}" recibido de proveedor.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error al recibir item de proveedor.";
      this.actionError.set(`No se pudo recibir "${item.title}": ${message}`);
    }
  }

  isItemActionLoading(item: OrderItem): boolean {
    return !!this.itemActionLoading()[item.item_id];
  }

  private setItemActionLoading(item: OrderItem, loading: boolean) {
    this.itemActionLoading.update((current) => ({ ...current, [item.item_id]: loading }));
  }

  private setItemsActionLoading(items: readonly OrderItem[], loading: boolean) {
    this.itemActionLoading.update((current) => {
      const next = { ...current };
      for (const item of items) {
        next[item.item_id] = loading;
      }
      return next;
    });
  }

  private showActionToast(message: string) {
    if (this.actionToastTimer) clearTimeout(this.actionToastTimer);
    this.actionToast.set(message);
    this.actionToastTimer = setTimeout(() => {
      this.actionToast.set(null);
      this.actionToastTimer = null;
    }, 1800);
  }

  private showPopupAlert(message: string, title = "Aviso"): Promise<void> {
    const normalizedMessage = String(message || "").trim();
    if (!normalizedMessage) return Promise.resolve();
    const normalizedTitle = String(title || "").trim() || "Aviso";

    if (
      this.popupAlertOpen()
      && this.popupAlertMessage() === normalizedMessage
      && this.popupAlertTitle() === normalizedTitle
    ) {
      return Promise.resolve();
    }

    if (this.popupAlertQueue.some((row) => row.message === normalizedMessage && row.title === normalizedTitle)) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.popupAlertQueue.push({ title: normalizedTitle, message: normalizedMessage, resolve });
      this.flushPopupAlertQueue();
    });
  }

  closeAlertPopup() {
    if (!this.popupAlertOpen()) return;
    this.popupAlertOpen.set(false);
    const resolver = this.popupAlertResolver;
    this.popupAlertResolver = null;
    if (resolver) resolver();
  }

  private flushPopupAlertQueue() {
    if (this.popupAlertOpen()) return;
    const next = this.popupAlertQueue.shift();
    if (!next) return;
    this.popupAlertTitle.set(next.title);
    this.popupAlertMessage.set(next.message);
    this.popupAlertOpen.set(true);
    this.popupAlertResolver = () => {
      next.resolve();
      this.flushPopupAlertQueue();
    };
  }

  private showClientaBelowCostoPopup(): Promise<void> {
    return this.showPopupAlert("Precio clienta no puede ser menor a precio costo.", "Precio invalido");
  }

  private showPopupConfirm(
    message: string,
    options: {
      title?: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
    } = {},
  ): Promise<boolean> {
    const normalizedMessage = String(message || "").trim();
    if (!normalizedMessage) return Promise.resolve(false);
    const title = String(options.title || "").trim() || "Confirmar accion";
    const confirmLabel = String(options.confirmLabel || "").trim() || "Aceptar";
    const cancelLabel = String(options.cancelLabel || "").trim() || "Cancelar";
    const danger = !!options.danger;

    return new Promise((resolve) => {
      this.popupConfirmQueue.push({
        title,
        message: normalizedMessage,
        confirmLabel,
        cancelLabel,
        danger,
        resolve,
      });
      this.flushPopupConfirmQueue();
    });
  }

  closeConfirmPopup(confirmed: boolean) {
    if (!this.popupConfirmOpen()) return;
    this.popupConfirmOpen.set(false);
    const resolver = this.popupConfirmResolver;
    this.popupConfirmResolver = null;
    if (resolver) resolver(confirmed);
  }

  private flushPopupConfirmQueue() {
    if (this.popupConfirmOpen()) return;
    const next = this.popupConfirmQueue.shift();
    if (!next) return;
    this.popupConfirmTitle.set(next.title);
    this.popupConfirmMessage.set(next.message);
    this.popupConfirmConfirmLabel.set(next.confirmLabel);
    this.popupConfirmCancelLabel.set(next.cancelLabel);
    this.popupConfirmDanger.set(next.danger);
    this.popupConfirmOpen.set(true);
    this.popupConfirmResolver = (confirmed: boolean) => {
      next.resolve(confirmed);
      this.flushPopupConfirmQueue();
    };
  }

  private requiresLateAdditionNote(order: Order | null): boolean {
    if (!order) return false;
    return !this.isConfirmItemsPhase(order);
  }

  private requestLateAdditionNote(order: Order): Promise<string | null> {
    if (!this.requiresLateAdditionNote(order)) return Promise.resolve(null);
    const status = this.statusLabel(order.status) || order.status;
    return new Promise((resolve) => {
      this.lateAddNoteTitle.set("Alta fuera de flujo");
      this.lateAddNoteMessage.set(
        `Este pedido está en "${status}". Agregar un producto en esta etapa requiere nota breve para bitácora.`,
      );
      this.lateAddNoteValue.set("");
      this.lateAddNoteError.set(null);
      this.lateAddNoteModalOpen.set(true);
      this.lateAddNoteResolver = resolve;
    });
  }

  cancelLateAdditionNote() {
    if (!this.lateAddNoteModalOpen()) return;
    this.lateAddNoteModalOpen.set(false);
    this.lateAddNoteError.set(null);
    const resolver = this.lateAddNoteResolver;
    this.lateAddNoteResolver = null;
    if (resolver) resolver(null);
  }

  confirmLateAdditionNote() {
    if (!this.lateAddNoteModalOpen()) return;
    const note = String(this.lateAddNoteValue() || "").trim();
    if (note.length < 8) {
      this.lateAddNoteError.set("Escribe una nota breve (mínimo 8 caracteres).");
      return;
    }
    this.lateAddNoteModalOpen.set(false);
    this.lateAddNoteError.set(null);
    const resolver = this.lateAddNoteResolver;
    this.lateAddNoteResolver = null;
    if (resolver) resolver(note.slice(0, 280));
  }

  async markMissing(order: Order, item: OrderItem) {
    await this.detachItemFromPackages(order, item, "mark_missing");
    await this.orders.updateItemConfirmationState(order.order_id, item.item_id, "out_of_stock");
    await this.orders.updateItemState(order.order_id, item.item_id, "cancelado");
    await this.createIncidentAndRefresh(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: item.item_id,
      type: "ITEM_MISSING",
      title: "Item faltante",
      severity: "high",
      reason: `Faltante en recepción: ${item.title}`,
      evidenceUrls: [],
      createdBy: "admin",
    });
    await this.orders.logEvent(order.order_id, "ITEM_MISSING", `Faltante: ${item.title}`, {
      itemId: item.item_id,
    });
    this.showActionToast(`"${item.title}" marcado como faltante.`);
  }

  async markDamaged(order: Order, item: OrderItem) {
    await this.detachItemFromPackages(order, item, "mark_damaged");
    await this.orders.updateItemConfirmationState(order.order_id, item.item_id, "out_of_stock");
    await this.orders.updateItemState(order.order_id, item.item_id, "devuelto");
    await this.createIncidentAndRefresh(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: item.item_id,
      type: "ITEM_DAMAGED",
      title: "Item dañado",
      severity: "high",
      reason: `Dañado en recepción: ${item.title}`,
      evidenceUrls: [],
      createdBy: "admin",
    });
    await this.orders.logEvent(order.order_id, "ITEM_DAMAGED", `Dañado: ${item.title}`, {
      itemId: item.item_id,
    });
    this.showActionToast(`"${item.title}" marcado como dañado.`);
  }

  private packageStatus(pkg: PackageRecord): "open" | "closed" {
    const status = String((pkg as any).status || "").toLowerCase();
    if (status === "open" || status === "closed") return status;
    const state = String((pkg as any).state || "").toLowerCase();
    if (state === "open") return "open";
    if (state === "closed" || state === "en_ruta" || state === "entregado") return "closed";
    if ((pkg as any).closed_at) return "closed";
    return "closed";
  }

  private packageItems(pkg: PackageRecord): Array<{
    orderItemId: string;
    name: string;
    qty: number;
    variant?: string | null;
    size?: string | null;
    color?: string | null;
    imageUrl?: string | null;
  }> {
    const raw = (pkg as any).items;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw
        .map((entry: any) => ({
          orderItemId: String(entry.orderItemId || entry.order_item_id || ""),
          name: String(entry.name || ""),
          qty: Math.max(0, Number(entry.qty || 0)),
          variant: entry.variant ?? null,
          size: entry.size ?? null,
          color: entry.color ?? null,
          imageUrl: entry.imageUrl ?? entry.image_url ?? null,
        }))
        .filter((entry: any) => entry.orderItemId && entry.qty > 0);
    }
    return Array.isArray(pkg.item_ids)
      ? pkg.item_ids.map((itemId) => ({ orderItemId: itemId, name: "", qty: 1 }))
      : [];
  }

  private buildPackageItem(order: Order, item: OrderItem, qty: number) {
    return {
      orderItemId: item.item_id,
      name: item.title,
      qty,
      variant: item.variant ?? null,
      size: null,
      color: item.color ?? null,
      imageUrl: this.itemImage(item),
    };
  }

  private packageHasItems(pkg: PackageRecord): boolean {
    return this.packageItems(pkg).some((entry) => entry.qty > 0);
  }

  private patchPackage(pkg: PackageRecord, patch: Partial<PackageRecord> & Record<string, any>): PackageRecord {
    const merged = { ...pkg, ...patch } as PackageRecord;
    const items = this.packageItems(merged);
    return {
      ...merged,
      item_ids: items.filter((entry) => entry.qty > 0).map((entry) => entry.orderItemId),
      items,
    } as PackageRecord;
  }

  openPackingBoxes(order: Order | null): PackageRecord[] {
    if (!order) return [];
    return (order.packages || [])
      .filter((pkg) => this.packageStatus(pkg) === "open")
      .sort((a, b) => {
        const aDate = new Date(a.created_at).getTime();
        const bDate = new Date(b.created_at).getTime();
        return aDate - bDate;
      });
  }

  private packingBoxesOrdered(order: Order | null): PackageRecord[] {
    if (!order) return [];
    return [...(order.packages || [])].sort((a, b) => {
      const aDate = new Date(a.created_at).getTime();
      const bDate = new Date(b.created_at).getTime();
      return aDate - bDate;
    });
  }

  packingBoxNumber(order: Order | null, pkg: PackageRecord | null): number | null {
    if (!order || !pkg) return null;
    const ordered = this.packingBoxesOrdered(order);
    const idx = ordered.findIndex((row) => row.package_id === pkg.package_id);
    return idx >= 0 ? idx + 1 : null;
  }

  private totalPackingBoxes(order: Order | null): number {
    return this.packingBoxesOrdered(order).length;
  }

  openPackingBox(order: Order | null): PackageRecord | null {
    const boxes = this.openPackingBoxes(order);
    return boxes.length ? boxes[0] : null;
  }

  activeOpenBox(order: Order | null): PackageRecord | null {
    const boxes = this.openPackingBoxes(order);
    if (!boxes.length) return null;
    const selectedId = this.activeOpenBoxId();
    const selected = selectedId ? boxes.find((pkg) => pkg.package_id === selectedId) || null : null;
    if (selected) return selected;
    return boxes[0];
  }

  activeOpenBoxNumber(order: Order | null): number | null {
    const active = this.activeOpenBox(order);
    if (!active) return null;
    return this.packingBoxNumber(order, active);
  }

  setActiveOpenBox(packageId: string) {
    this.activeOpenBoxId.set(packageId);
  }

  closePackingMenus() {
    this.openBoxMenuId.set(null);
  }

  toggleOpenBoxMenu(packageId: string) {
    this.openBoxMenuId.update((current) => (current === packageId ? null : packageId));
  }

  toggleMoveMode(packageId: string) {
    this.moveModeBoxId.update((current) => (current === packageId ? null : packageId));
    this.closePackingMenus();
  }

  isMoveMode(packageId: string): boolean {
    return this.moveModeBoxId() === packageId;
  }

  closedPackingBoxes(order: Order | null): PackageRecord[] {
    if (!order) return [];
    return (order.packages || [])
      .filter((pkg) => this.packageStatus(pkg) === "closed")
      .sort((a, b) => {
        const aDate = new Date((a as any).closed_at || a.created_at).getTime();
        const bDate = new Date((b as any).closed_at || b.created_at).getTime();
        return aDate - bDate;
      });
  }

  packingItemsInBox(order: Order, pkg: PackageRecord): Array<{ item: OrderItem; qty: number }> {
    const byItemId = new Map((order.items || []).map((item) => [item.item_id, item]));
    return this.packageItems(pkg)
      .map((entry) => ({ entry, item: byItemId.get(entry.orderItemId) || null }))
      .filter((row) => !!row.item && row.entry.qty > 0)
      .map((row) => ({ item: row.item as OrderItem, qty: row.entry.qty }));
  }

  private packedQtyByItem(order: Order): Map<string, number> {
    const map = new Map<string, number>();
    for (const pkg of order.packages || []) {
      for (const entry of this.packageItems(pkg)) {
        map.set(entry.orderItemId, (map.get(entry.orderItemId) || 0) + entry.qty);
      }
    }
    return map;
  }

  private itemPackedQty(order: Order, itemId: string): number {
    return this.packedQtyByItem(order).get(itemId) || 0;
  }

  unpackedItems(order: Order | null): Array<{ item: OrderItem; qty: number }> {
    if (!order) return [];
    const packedMap = this.packedQtyByItem(order);
    return this.confirmedItems(order)
      .filter((item) => this.isItemReadyForPack(order, item))
      .map((item) => {
        const confirmed = Math.max(0, this.confirmedQty(item));
        const packed = packedMap.get(item.item_id) || 0;
        return { item, qty: Math.max(0, confirmed - packed) };
      })
      .filter((row) => row.qty > 0);
  }

  unpackedCount(order: Order | null): number {
    return this.unpackedItems(order).reduce((sum, row) => sum + row.qty, 0);
  }

  canCreateNewBox(order: Order): boolean {
    return this.unpackedCount(order) > 0;
  }

  async createPackage(order: Order | null) {
    if (!order || this.packingBusy() || !this.canCreateNewBox(order)) return;
    this.packingBusy.set(true);
    try {
      const pkg: PackageRecord = {
        package_id: `pack-${Date.now()}`,
        label: "Caja abierta",
        sequence: 0,
        total_packages: 0,
        state: "open",
        amount_due: null,
        item_ids: [],
        created_at: new Date().toISOString(),
        items: [],
      } as PackageRecord;
      await this.orders.addPackage(order.order_id, pkg);
      this.activeOpenBoxId.set(pkg.package_id);
      this.postPackingEvent(order.order_id, "package_created", "Nueva caja abierta", {
        packageId: pkg.package_id,
      });
      this.showActionToast("Nueva caja creada.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  private async updatePackageItemQty(order: Order, packageId: string, item: OrderItem, qtyDelta: number) {
    const packages = (order.packages || []).map((pkg) => {
      if (pkg.package_id !== packageId) return pkg;
      const items = [...this.packageItems(pkg)];
      const matchingIdx = items
        .map((entry, idx) => ({ entry, idx }))
        .filter((row) => row.entry.orderItemId === item.item_id)
        .map((row) => row.idx);
      const totalCurrent = matchingIdx.reduce((sum, idx) => sum + (items[idx].qty || 0), 0);
      const nextTotal = totalCurrent + qtyDelta;

      if (matchingIdx.length > 0) {
        for (let i = matchingIdx.length - 1; i >= 0; i--) items.splice(matchingIdx[i], 1);
      }

      if (nextTotal > 0) {
        items.push(this.buildPackageItem(order, item, nextTotal));
      }
      return this.patchPackage(pkg, { items });
    });
    await this.orders.updatePackages(order.order_id, packages);
  }

  private buildPackagesAfterMove(
    order: Order,
    fromPackageId: string,
    orderItemId: string,
    qty: number,
    toPackageId: string | null,
  ): PackageRecord[] {
    const sourcePkg = (order.packages || []).find((pkg) => pkg.package_id === fromPackageId) || null;
    const sourceEntry = sourcePkg
      ? this.packageItems(sourcePkg).find((entry) => entry.orderItemId === orderItemId) || null
      : null;
    const sourceItem = (order.items || []).find((row) => row.item_id === orderItemId) || null;
    const buildMovedEntry = (nextQty: number) => ({
      orderItemId,
      name: sourceEntry?.name || sourceItem?.title || "Producto",
      qty: nextQty,
      variant: sourceEntry?.variant ?? sourceItem?.variant ?? null,
      size: sourceEntry?.size ?? null,
      color: sourceEntry?.color ?? sourceItem?.color ?? null,
      imageUrl: sourceEntry?.imageUrl ?? sourceItem?.image_url ?? (sourceItem ? this.itemImage(sourceItem) : null) ?? null,
    });

    const updated = (order.packages || []).map((pkg) => {
      if (pkg.package_id !== fromPackageId && pkg.package_id !== toPackageId) return pkg;
      const items = [...this.packageItems(pkg)];
      const matchingIdx = items
        .map((entry, idx) => ({ entry, idx }))
        .filter((row) => row.entry.orderItemId === orderItemId)
        .map((row) => row.idx);
      const totalCurrent = matchingIdx.reduce((sum, idx) => sum + (items[idx].qty || 0), 0);

      if (matchingIdx.length > 0) {
        for (let i = matchingIdx.length - 1; i >= 0; i--) items.splice(matchingIdx[i], 1);
      }

      if (pkg.package_id === fromPackageId) {
        const nextQty = totalCurrent - qty;
        if (nextQty > 0) {
          items.push(buildMovedEntry(nextQty));
        }
      }

      if (toPackageId && pkg.package_id === toPackageId) {
        const nextQty = totalCurrent + qty;
        if (nextQty > 0) items.push(buildMovedEntry(nextQty));
      }

      return this.patchPackage(pkg, { items });
    });
    return updated.filter((pkg) => !(this.packageStatus(pkg) === "open" && !this.packageHasItems(pkg)));
  }

  private patchPackageItemByDelta(
    order: Order,
    pkg: PackageRecord,
    orderItemId: string,
    qtyDelta: number,
    seed?: { name?: string | null; variant?: string | null; size?: string | null; color?: string | null; imageUrl?: string | null } | null,
  ): PackageRecord {
    const entries = [...this.packageItems(pkg)];
    const matching = entries.filter((entry) => entry.orderItemId === orderItemId);
    const currentTotal = matching.reduce((sum, entry) => sum + (entry.qty || 0), 0);
    const nextTotal = currentTotal + qtyDelta;
    const base = matching[0] || null;
    const orderItem = (order.items || []).find((it) => it.item_id === orderItemId) || null;
    const next = entries.filter((entry) => entry.orderItemId !== orderItemId);
    if (nextTotal > 0) {
      next.push({
        orderItemId,
        name: seed?.name || base?.name || orderItem?.title || "Producto",
        qty: nextTotal,
        variant: seed?.variant ?? base?.variant ?? orderItem?.variant ?? null,
        size: seed?.size ?? base?.size ?? null,
        color: seed?.color ?? base?.color ?? orderItem?.color ?? null,
        imageUrl: seed?.imageUrl ?? base?.imageUrl ?? orderItem?.image_url ?? (orderItem ? this.itemImage(orderItem) : null) ?? null,
      });
    }
    return this.patchPackage(pkg, { items: next });
  }

  private syncActiveOpenBoxAfterPackages(packages: PackageRecord[], preferredId?: string | null) {
    const open = packages
      .filter((pkg) => this.packageStatus(pkg) === "open")
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    if (!open.length) {
      this.activeOpenBoxId.set(null);
      return;
    }
    if (preferredId && open.some((pkg) => pkg.package_id === preferredId)) {
      this.activeOpenBoxId.set(preferredId);
      return;
    }
    const current = this.activeOpenBoxId();
    if (current && open.some((pkg) => pkg.package_id === current)) return;
    this.activeOpenBoxId.set(open[0].package_id);
  }

  async addItemToOpenBox(order: Order, row: { item: OrderItem; qty: number }, selectedQty?: number) {
    if (this.packingBusy()) return;
    let activeOrder = order;
    let open = this.activeOpenBox(activeOrder);
    if (!open) {
      this.pendingAddItemId.set(row.item.item_id);
      this.createBoxConfirmOpen.set(true);
      return;
    }
    if (selectedQty === undefined && row.qty > 1) {
      this.qtyPickerItemId.set(row.item.item_id);
      this.qtyPickerItemTitle.set(row.item.title);
      this.qtyPickerMax.set(Math.max(1, Math.floor(row.qty)));
      this.qtyPickerValue.set(Math.max(1, Math.floor(row.qty)));
      this.qtyPickerOpen.set(true);
      return;
    }
    const qty = Math.max(1, Math.min(row.qty, Math.floor(selectedQty ?? 1)));
    if (qty <= 0) return;
    this.packingBusy.set(true);
    try {
      await this.updatePackageItemQty(activeOrder, open.package_id, row.item, qty);
      this.postPackingEvent(activeOrder.order_id, "package_item_added", "Producto agregado a caja", {
        packageId: open.package_id,
        orderItemId: row.item.item_id,
        qty,
      });
      this.showActionToast("Agregado a caja.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  closeQtyPicker() {
    this.qtyPickerOpen.set(false);
    this.qtyPickerItemId.set(null);
    this.qtyPickerItemTitle.set("");
    this.qtyPickerMax.set(1);
    this.qtyPickerValue.set(1);
  }

  onQtyPickerChange(raw: string | number) {
    const numeric = typeof raw === "number" ? raw : Number(raw ?? "");
    if (!Number.isFinite(numeric)) {
      this.qtyPickerValue.set(1);
      return;
    }
    const max = Math.max(1, Math.floor(this.qtyPickerMax()));
    this.qtyPickerValue.set(Math.max(1, Math.min(max, Math.floor(numeric))));
  }

  async confirmQtyPicker(order: Order) {
    const targetId = this.qtyPickerItemId();
    const qty = this.qtyPickerValue();
    this.closeQtyPicker();
    if (!targetId) return;
    const current = this.order();
    if (!current || current.order_id !== order.order_id) return;
    const row = this.unpackedItems(current).find((entry) => entry.item.item_id === targetId);
    if (!row) return;
    await this.addItemToOpenBox(current, row, qty);
  }

  closeCreateBoxConfirm() {
    this.createBoxConfirmOpen.set(false);
    this.pendingAddItemId.set(null);
  }

  async confirmCreateBoxAndAdd(order: Order) {
    const pendingItemId = this.pendingAddItemId();
    this.closeCreateBoxConfirm();
    if (!pendingItemId) return;
    if (this.packingBusy()) return;
    await this.createPackage(order);
    const current = this.order();
    if (!current) return;
    const pendingRow = this.unpackedItems(current).find((row) => row.item.item_id === pendingItemId);
    if (!pendingRow) return;
    await this.addItemToOpenBox(current, pendingRow);
  }

  openMoveSheet(pkg: PackageRecord, item: OrderItem, qty?: number) {
    this.moveSheetPackageId.set(pkg.package_id);
    this.moveSheetItemId.set(item.item_id);
    const normalizedQty = Number.isFinite(Number(qty)) ? Math.max(1, Math.floor(Number(qty))) : 1;
    this.moveSheetQty.set(normalizedQty);
    this.moveSheetOpen.set(true);
  }

  closeMoveSheet() {
    this.moveSheetOpen.set(false);
    this.moveSheetPackageId.set(null);
    this.moveSheetItemId.set(null);
    this.moveSheetQty.set(1);
  }

  moveSheetItem(order: Order | null): { pkg: PackageRecord; item: OrderItem; qty: number } | null {
    const selection = this.moveSheetSelection(order);
    if (!selection) return null;
    const { pkg, itemId, qty } = selection;
    const baseItem = selection.item;
    const baseEntry = selection.entry;
    const item = baseItem || ({
      item_id: itemId,
      title: baseEntry?.name || "Producto",
      quantity: qty,
      source: "catalogo",
      state: "empaque",
      variant: baseEntry?.variant ?? null,
      color: baseEntry?.color ?? null,
      image_url: baseEntry?.imageUrl ?? null,
    } as OrderItem);
    return { pkg, item, qty };
  }

  private moveSheetSelection(
    order: Order | null,
  ): { pkg: PackageRecord; itemId: string; qty: number; entry: any | null; item: OrderItem | null } | null {
    if (!order) return null;
    const pkgId = this.moveSheetPackageId();
    const itemId = this.moveSheetItemId();
    if (!pkgId || !itemId) return null;
    const pkg = (order.packages || []).find((row) => row.package_id === pkgId) || null;
    if (!pkg) return null;
    const entry = this.packageItems(pkg).find((row) => row.orderItemId === itemId) || null;
    if (!entry || entry.qty <= 0) return null;
    const item = (order.items || []).find((row) => row.item_id === itemId) || null;
    return { pkg, itemId, qty: entry.qty, entry, item };
  }

  setMoveSheetQty(raw: string | number, maxQty: number) {
    const numeric = typeof raw === "number" ? raw : Number(raw ?? "");
    if (!Number.isFinite(numeric)) {
      this.moveSheetQty.set(1);
      return;
    }
    const max = Math.max(1, Math.floor(maxQty));
    this.moveSheetQty.set(Math.max(1, Math.min(max, Math.floor(numeric))));
  }

  moveSheetTargetBoxes(order: Order | null): PackageRecord[] {
    if (!order) return [];
    const sourceId = this.moveSheetPackageId();
    return this.openPackingBoxes(order).filter((pkg) => pkg.package_id !== sourceId);
  }

  async moveItemToUnpacked(order: Order) {
    const currentOrder = this.order();
    if (!currentOrder || currentOrder.order_id !== order.order_id) return;
    const selection = this.moveSheetSelection(currentOrder);
    if (!selection || this.packingBusy()) return;
    const qty = Math.max(1, Math.min(selection.qty, Math.floor(this.moveSheetQty())));
    if (qty <= 0) return;
    const sourceEntries = this.packageItems(selection.pkg);
    const willEmptySource = qty >= selection.qty && sourceEntries.length === 1;
    if (willEmptySource) {
      this.closeMoveSheet();
      await this.deleteOpenPackage(currentOrder, selection.pkg);
      return;
    }
    this.packingBusy.set(true);
    try {
      const packages = this.buildPackagesAfterMove(currentOrder, selection.pkg.package_id, selection.itemId, qty, null);
      await this.orders.updatePackages(currentOrder.order_id, packages);
      this.syncActiveOpenBoxAfterPackages(packages, this.activeOpenBoxId());
      this.postPackingEvent(currentOrder.order_id, "package_item_removed", "Producto sacado de caja", {
        packageId: selection.pkg.package_id,
        orderItemId: selection.itemId,
        qty,
      });
      this.showActionToast("Producto devuelto a sin empacar.");
      this.closeMoveSheet();
    } finally {
      this.packingBusy.set(false);
    }
  }

  async moveItemToOpenBox(order: Order, targetPackageId: string) {
    const currentOrder = this.order();
    if (!currentOrder || currentOrder.order_id !== order.order_id) return;
    const selection = this.moveSheetSelection(currentOrder);
    if (!selection || this.packingBusy()) return;
    if (selection.pkg.package_id === targetPackageId) return;
    const target = this.openPackingBoxes(currentOrder).find((pkg) => pkg.package_id === targetPackageId) || null;
    if (!target) return;
    const qty = Math.max(1, Math.min(selection.qty, Math.floor(this.moveSheetQty())));
    if (qty <= 0) return;
    const sourceEntries = this.packageItems(selection.pkg);
    const willEmptySource = qty >= selection.qty && sourceEntries.length === 1;
    this.packingBusy.set(true);
    try {
      let packages: PackageRecord[];
      if (willEmptySource) {
        const seed = selection.entry
          ? {
              name: selection.entry.name,
              variant: selection.entry.variant ?? null,
              size: selection.entry.size ?? null,
              color: selection.entry.color ?? null,
              imageUrl: selection.entry.imageUrl ?? null,
            }
          : null;
        packages = (currentOrder.packages || [])
          .filter((pkg) => pkg.package_id !== selection.pkg.package_id)
          .map((pkg) =>
            pkg.package_id === target.package_id
              ? this.patchPackageItemByDelta(currentOrder, pkg, selection.itemId, qty, seed)
              : pkg,
          );
      } else {
        packages = this.buildPackagesAfterMove(currentOrder, selection.pkg.package_id, selection.itemId, qty, target.package_id);
      }
      await this.orders.updatePackages(currentOrder.order_id, packages);
      this.syncActiveOpenBoxAfterPackages(packages, target.package_id);
      this.postPackingEvent(currentOrder.order_id, "package_item_moved", "Producto movido entre cajas", {
        fromPackageId: selection.pkg.package_id,
        toPackageId: target.package_id,
        orderItemId: selection.itemId,
        qty,
      });
      this.showActionToast("Producto movido de caja.");
      this.closeMoveSheet();
    } finally {
      this.packingBusy.set(false);
    }
  }

  requestMoveFromPackage(order: Order, pkg: PackageRecord) {
    if (this.packingItemsInBox(order, pkg).length === 0) return;
    this.toggleMoveMode(pkg.package_id);
  }

  async closePackage(order: Order, pkg: PackageRecord) {
    if (this.packingBusy()) return;
    if (!this.packageHasItems(pkg)) {
      this.actionError.set("No puedes cerrar una caja vacia.");
      return;
    }
    this.packingBusy.set(true);
    try {
      const closedAt = new Date().toISOString();
      const qr = `QR:${order.order_id}:${pkg.package_id}:${Date.now()}`;
      const packages = (order.packages || []).map((row) =>
        row.package_id === pkg.package_id
          ? this.patchPackage(row, {
              state: "closed",
              closed_at: closedAt,
              label_qr: qr,
            })
          : row,
      );
      await this.orders.updatePackages(order.order_id, packages);
      this.postPackingEvent(order.order_id, "package_closed", "Caja cerrada", {
        packageId: pkg.package_id,
      });
      if (this.activeOpenBoxId() === pkg.package_id) this.activeOpenBoxId.set(null);
      this.showActionToast("Caja cerrada.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  async reopenPackage(order: Order, pkg: PackageRecord) {
    if (this.packingBusy()) return;
    this.packingBusy.set(true);
    try {
      const packages = (order.packages || []).map((row) =>
        row.package_id === pkg.package_id
          ? this.patchPackage(row, {
              state: "open",
              closed_at: null,
            })
          : row,
      );
      await this.orders.updatePackages(order.order_id, packages);
      this.activeOpenBoxId.set(pkg.package_id);
      this.postPackingEvent(order.order_id, "package_reopened", "Caja reabierta", {
        packageId: pkg.package_id,
      });
      this.showActionToast("Caja reabierta.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  async deleteOpenPackage(order: Order, pkg: PackageRecord) {
    if (this.packingBusy()) return;
    if (this.packageStatus(pkg) !== "open") return;
    const hasItems = this.packageHasItems(pkg);
    this.packingBusy.set(true);
    try {
      const packages = (order.packages || []).filter((row) => row.package_id !== pkg.package_id);
      await this.orders.updatePackages(order.order_id, packages);
      if (this.activeOpenBoxId() === pkg.package_id) this.activeOpenBoxId.set(null);
      this.postPackingEvent(order.order_id, "package_deleted", "Caja abierta eliminada", {
        packageId: pkg.package_id,
        hadItems: hasItems,
      });
      this.actionError.set(null);
      this.showActionToast(hasItems ? "Caja eliminada. Productos devueltos a sin empacar." : "Caja eliminada.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  private postPackingEvent(orderId: string, type: string, message: string, meta?: any) {
    void (async () => {
      try {
        await this.orders.logEvent(orderId, type, message, meta);
        await this.refreshEvents();
      } catch (error) {
        console.warn("[pedido-detalle] No se pudo registrar/refrescar evento de empaque", { orderId, type, error });
      }
    })();
  }

  requestDeleteOpenPackage(order: Order, pkg: PackageRecord) {
    if (this.packingBusy()) return;
    if (this.packageStatus(pkg) !== "open") return;
    if (!this.packageHasItems(pkg)) {
      void this.deleteOpenPackage(order, pkg);
      return;
    }
    this.deletePackageTargetId.set(pkg.package_id);
    this.deletePackageConfirmOpen.set(true);
  }

  closeDeletePackageConfirm() {
    this.deletePackageConfirmOpen.set(false);
    this.deletePackageTargetId.set(null);
  }

  async confirmDeletePackageWithItems(order: Order) {
    const packageId = this.deletePackageTargetId();
    if (!packageId) return;
    const pkg = (order.packages || []).find((row) => row.package_id === packageId) || null;
    this.closeDeletePackageConfirm();
    if (!pkg) return;
    await this.deleteOpenPackage(order, pkg);
  }

  closedBoxLabel(order: Order, pkg: PackageRecord): string {
    const boxNumber = this.packingBoxNumber(order, pkg);
    const total = this.totalPackingBoxes(order);
    if (!boxNumber || total <= 0) return "1/1";
    return `${boxNumber}/${total}`;
  }

  closedBoxTitle(order: Order, pkg: PackageRecord): string {
    const boxNumber = this.packingBoxNumber(order, pkg);
    return `Caja ${boxNumber ?? 1}`;
  }

  isClosedBoxExpanded(pkg: PackageRecord): boolean {
    return !!this.expandedClosedBoxes()[pkg.package_id];
  }

  toggleClosedBox(pkg: PackageRecord) {
    this.expandedClosedBoxes.update((current) => ({
      ...current,
      [pkg.package_id]: !current[pkg.package_id],
    }));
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

  plannedPackages(order: Order | null): number | null {
    if (!order) return null;
    const planned = order.planned_packages;
    if (planned === null || planned === undefined) return null;
    return Math.max(1, Number(planned));
  }

  requiresPlannedPackages(order: Order | null): boolean {
    if (!order) return false;
    if (["cancelado", "devuelto"].includes(order.status)) return false;
    const planned = this.plannedPackages(order);
    if (planned !== null) return false;
    return this.statusRank(order.status) >= this.statusRank("recibido_qa");
  }

  openPlannedPackages() {
    const order = this.order();
    if (!order) return;
    const max = this.maxAllowedPlannedPackages(order);
    const current = this.plannedPackages(order) ?? 1;
    this.plannedPackagesInput.set(Math.max(1, Math.min(max, current)));
    this.plannedModalOpen.set(true);
  }

  async savePlannedPackages() {
    const order = this.order();
    if (!order) return;
    const max = this.maxAllowedPlannedPackages(order);
    const planned = Math.max(1, Math.min(max, Number(this.plannedPackagesInput() || 1)));
    this.plannedPackagesInput.set(planned);
    await this.orders.updatePlannedPackages(order.order_id, planned);
    this.plannedModalOpen.set(false);
  }

  maxAllowedPlannedPackages(order: Order | null): number {
    if (!order) return 1;
    return Math.max(1, (order.items || []).length);
  }

  normalizePlannedPackagesInput(rawValue: number | string | null | undefined, order: Order | null) {
    const max = this.maxAllowedPlannedPackages(order);
    const numeric = Number(rawValue);
    const safe = Number.isFinite(numeric) ? numeric : 1;
    this.plannedPackagesInput.set(Math.max(1, Math.min(max, Math.trunc(safe))));
  }

  closePlannedPackages() {
    this.plannedModalOpen.set(false);
  }

  openBarcodeScanner(mode: "add" | "packing") {
    const current = this.order();
    if (!current) return;
    if (mode === "add" && !this.canEditItems(current)) return;
    if (mode === "packing" && !this.canUsePackingMenuActions(current)) return;
    this.stopPhysicalBarcodeScanner();
    this.barcodeScannerMode.set(mode);
    this.barcodeScannerMessage.set(null);
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set("");
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set("");
    this.barcodeScannerOpen.set(true);
  }

  closeBarcodeScanner() {
    this.barcodeScannerOpen.set(false);
    this.barcodeScannerBusy.set(false);
    this.barcodeScannerMessage.set(null);
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set("");
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set("");
  }

  togglePhysicalBarcodeScanner(mode: PhysicalBarcodeMode) {
    if (this.physicalScannerMode() === mode) {
      this.stopPhysicalBarcodeScanner();
      return;
    }
    this.startPhysicalBarcodeScanner(mode);
  }

  startPhysicalBarcodeScanner(mode: PhysicalBarcodeMode) {
    const current = this.order();
    if (!current) return;
    if (mode === "add" && !this.canEditItems(current)) return;
    if (mode === "packing" && !this.canUsePackingMenuActions(current)) return;

    this.closeBarcodeScanner();
    this.barcodeScannerMode.set(mode);
    this.barcodeScannerBusy.set(false);
    this.barcodeScannerMessage.set(mode === "packing" ? "Scanner PC listo para empacar." : "Scanner PC listo para agregar productos.");
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set("");
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set("");
    this.physicalBarcodeScanner.start(mode);
    this.showActionToast(mode === "packing" ? "Scanner PC activo para empaque." : "Scanner PC activo para agregar productos.");
  }

  stopPhysicalBarcodeScanner() {
    if (!this.physicalScannerMode()) return;
    this.physicalBarcodeScanner.stop();
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set("");
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set("");
  }

  physicalScannerModeLabel(): string {
    return this.physicalScannerMode() === "packing" ? "Empaque" : "Agregar producto";
  }

  async onPhysicalBarcodeScanned(code: string) {
    const mode = this.physicalScannerMode();
    if (!mode) return;
    this.barcodeScannerMode.set(mode);
    await this.onBarcodeScanned(code);
  }

  async onBarcodeScanned(code: string) {
    const cleanCode = this.barcodeLookup.cleanCode(code);
    const current = this.order();
    if (!cleanCode || !current || this.barcodeScannerBusy()) return;

    this.barcodeScannerBusy.set(true);
    this.barcodeScannerMessage.set(`Buscando ${cleanCode}...`);
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set(cleanCode);
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set("");
    try {
      if (this.barcodeScannerMode() === "packing") {
        await this.handlePackingBarcode(current, cleanCode);
      } else {
        await this.handleAddProductBarcode(current, cleanCode);
      }
    } catch (error: any) {
      this.barcodeScannerMessage.set(error?.message || "No se pudo procesar el codigo.");
    } finally {
      this.barcodeScannerBusy.set(false);
    }
  }

  async onPrintedBarcodeScanned(code: string) {
    const cleanCode = this.barcodeLookup.cleanCode(code);
    const current = this.order();
    const aliasSourceCode = this.barcodePendingCode();
    if (!cleanCode || !current || !aliasSourceCode || this.barcodeScannerBusy()) return;

    this.barcodeScannerBusy.set(true);
    this.barcodeScannerMessage.set(`Buscando numero inferior ${cleanCode}...`);
    this.barcodeMatches.set([]);
    this.barcodePendingCode.set(cleanCode);
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeAliasSourceCode.set(aliasSourceCode);
    try {
      const matches = await this.barcodeLookup.findMatches(cleanCode, this.addProductLookupBusinessId(current));
      if (matches.length === 0) {
        this.barcodeScannerMessage.set(`No encontramos producto con numero ${cleanCode}.`);
        this.showActionToast(`No encontramos producto con numero ${cleanCode}.`);
        return;
      }
      if (this.barcodeMatchesNeedSelection(matches)) {
        this.barcodeMatches.set(matches);
        this.barcodeScannerMessage.set(
          matches.length === 1
            ? "Este código identifica un grupo. Elige la variante correcta."
            : `Encontramos ${matches.length} coincidencias. Elige la variante correcta.`,
        );
        return;
      }

      if (this.barcodeScannerMode() === "packing") {
        await this.handlePackingBarcode(current, cleanCode, matches[0]);
      } else {
        await this.addBarcodeMatchToOrder(current, matches[0], cleanCode);
      }
      await this.saveOcrAliasForMatch(matches[0], aliasSourceCode);
      this.barcodeAliasSourceCode.set("");
    } catch (error: any) {
      this.barcodeScannerMessage.set(error?.message || "No se pudo procesar el numero inferior.");
    } finally {
      this.barcodeScannerBusy.set(false);
    }
  }

  async selectBarcodeMatch(match: BarcodeProductMatch) {
    const current = this.order();
    const code = this.barcodePendingCode();
    if (!current || !code || this.barcodeScannerBusy()) return;
    this.barcodeScannerBusy.set(true);
    try {
      if (this.barcodeScannerMode() === "packing") {
        await this.handlePackingBarcode(current, code, match);
      } else {
        await this.addBarcodeMatchToOrder(current, match, code);
      }
      await this.saveOcrAliasForMatch(match, this.barcodeAliasSourceCode());
      this.barcodeAliasSourceCode.set("");
      this.barcodeMatches.set([]);
    } catch (error: any) {
      this.barcodeScannerMessage.set(error?.message || "No se pudo procesar el codigo.");
    } finally {
      this.barcodeScannerBusy.set(false);
    }
  }

  barcodeMatchTitle(match: BarcodeProductMatch): string {
    if (match.kind === "inventory") return match.item.title;
    if (match.kind === "catalog_product") return match.product.name;
    return match.doc.listing?.title || "Producto BM";
  }

  barcodeMatchMeta(match: BarcodeProductMatch): string {
    if (match.kind === "inventory") {
      return `${match.item.sku || match.item.inventory_id} · Inventario`;
    }
    if (match.kind === "catalog_product") {
      const code = match.product.primary_barcode || match.product.supplier_sku || match.product.sku;
      const identifier = match.matched_identifier;
      const matchedBy = identifier ? `Coincidió por ${catalogProductIdentifierLabel(identifier.type)}: ${identifier.value}` : "Catálogo";
      const variant = [match.product.color, match.product.size].filter(Boolean).join(" · ");
      return [code, variant, matchedBy].filter(Boolean).join(" · ");
    }
    return `${String(match.variant["sku"] || match.code)} · ${String(match.variant["variant_name"] || "Variante")}`;
  }

  private async handleAddProductBarcode(order: Order, code: string) {
    const matches = await this.barcodeLookup.findMatches(code, this.addProductLookupBusinessId(order));
    if (matches.length === 0) {
      const canReadPrintedCode = this.enablePrintedCodeFallback(order, code);
      this.barcodeScannerMessage.set(
        canReadPrintedCode
          ? `No encontramos producto con codigo ${code}. Puedes leer el numero inferior.`
          : `No encontramos producto con codigo ${code}.`,
      );
      this.showActionToast(`No encontramos producto con codigo ${code}.`);
      return;
    }
    this.barcodeOcrFallbackAvailable.set(false);
    if (this.barcodeMatchesNeedSelection(matches)) {
      this.barcodeMatches.set(matches);
      this.barcodeScannerMessage.set(
        matches.length === 1
          ? "Este código identifica un grupo. Elige la variante correcta."
          : `Encontramos ${matches.length} coincidencias. Elige la variante correcta.`,
      );
      return;
    }
    await this.addBarcodeMatchToOrder(order, matches[0], code);
  }

  private async addBarcodeMatchToOrder(order: Order, match: BarcodeProductMatch, code: string) {
    const crossBusinessCatalog = this.crossBusinessCatalogMode();
    this.resetAddItemForm();
    this.addItemMode.set("add");
    this.crossBusinessCatalogMode.set(crossBusinessCatalog);
    this.error.set(null);
    await this.applyBarcodeMatchToForm(match, code);
    if (!this.selectedPreview()) {
      this.barcodeScannerMessage.set(`No se puede agregar ${code}; no hay producto disponible.`);
      return;
    }
    this.newItemQty.set(1);
    await this.addItem(order);
    if (this.error()) {
      this.barcodeScannerMessage.set(this.error());
      return;
    }
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeScannerMessage.set(`Agregado: ${this.barcodeMatchTitle(match)}.`);
    this.showActionToast(`Agregado por codigo ${code}.`);
  }

  private async applyBarcodeMatchToForm(match: BarcodeProductMatch, code: string): Promise<void> {
    if (match.kind === "inventory") {
      await this.pickInventory(match.item);
      this.newItemSku.set(match.item.sku || match.item.inventory_id || code);
      return;
    }
    if (match.kind === "catalog_product") {
      this.pickCatalogProduct(match.product);
      this.newItemSku.set(match.product.primary_barcode || match.product.sku || match.product.supplier_sku || code);
      return;
    }
    this.pickCatalog(match.doc, match.variant, match.color);
    this.newItemSku.set(String(match.variant["sku"] || code).trim() || code);
  }

  private async handlePackingBarcode(order: Order, code: string, selectedMatch?: BarcodeProductMatch) {
    let current = this.orders.getById(order.order_id) || order;
    let item = await this.findOrderItemByBarcode(current, code, selectedMatch);
    if (!item) {
      const canReadPrintedCode = selectedMatch ? false : this.enablePrintedCodeFallback(order, code);
      this.barcodeScannerMessage.set(
        canReadPrintedCode
          ? `No hay producto en este pedido para ${code}. Puedes leer el numero inferior.`
          : `No hay producto en este pedido para ${code}.`,
      );
      this.showActionToast(`Codigo ${code} sin pendiente por empacar.`);
      return;
    }

    await this.ensureItemReadyForPackingScan(current, item);
    current = this.orders.getById(order.order_id) || current;
    item = (current.items || []).find((row) => row.item_id === item?.item_id) || item;
    const row = this.unpackedItems(current).find((entry) => entry.item.item_id === item?.item_id) || null;
    if (!row) {
      this.barcodeScannerMessage.set(`El producto ${code} ya no tiene piezas pendientes.`);
      this.showActionToast("Producto ya empacado completo.");
      return;
    }

    if (!this.activeOpenBox(current)) {
      await this.createPackage(current);
      current = this.orders.getById(order.order_id) || current;
    }

    await this.addItemToOpenBox(current, row, 1);
    this.barcodeOcrFallbackAvailable.set(false);
    this.barcodeScannerMessage.set(`Empacado: ${row.item.title}.`);
  }

  private enablePrintedCodeFallback(order: Order, code: string): boolean {
    if (!this.barcodeScannerOpen() || this.addProductLookupBusinessId(order) !== "catalogo") return false;
    const cleanCode = this.barcodeLookup.cleanCode(code);
    if (!cleanCode) return false;
    this.barcodePendingCode.set(cleanCode);
    this.barcodeOcrFallbackAvailable.set(true);
    return true;
  }

  private addProductLookupBusinessId(order: Order): BusinessId {
    return this.barcodeScannerMode() === "add" && this.crossBusinessCatalogMode()
      ? "catalogo"
      : this.orderBusinessId(order);
  }

  private async saveOcrAliasForMatch(match: BarcodeProductMatch, aliasSourceCode: string): Promise<void> {
    const cleanAlias = this.barcodeLookup.cleanCode(aliasSourceCode);
    if (!cleanAlias || match.kind !== "catalog_product") return;
    const primaryCode = match.product.primary_barcode || match.product.sku;
    if (this.barcodeLookup.normalizeCode(cleanAlias) === this.barcodeLookup.normalizeCode(primaryCode)) return;

    try {
      await this.catalogProducts.saveOcrAlias(match.product.product_id, cleanAlias, "catalogo");
      const aliasMessage = `Guardamos ${cleanAlias} como alias de ${primaryCode}.`;
      const currentMessage = this.barcodeScannerMessage();
      this.barcodeScannerMessage.set(currentMessage ? `${currentMessage} ${aliasMessage}` : aliasMessage);
      this.showActionToast(aliasMessage);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "";
      this.showActionToast(
        message.includes("IDENTIFIER_CONFLICT")
          ? "Ese alias ya pertenece a otro producto; no se guardó."
          : "No se pudo guardar el alias del código.",
      );
    }
  }

  private async findOrderItemByBarcode(order: Order, code: string, selectedMatch?: BarcodeProductMatch): Promise<OrderItem | null> {
    const items = (order.items || []).filter((item) => !this.isItemCancelledOrReturned(item));
    const normalized = this.barcodeLookup.normalizeCode(code);
    const direct = items.find((item) => this.itemBarcodeKeys(item).includes(normalized));
    if (direct) return direct;

    const matches = selectedMatch ? [selectedMatch] : await this.barcodeLookup.findMatches(code, this.orderBusinessId(order));
    for (const match of matches) {
      const found = items.find((item) => this.orderItemMatchesBarcodeMatch(item, match));
      if (found) return found;
    }
    return null;
  }

  private itemBarcodeKeys(item: OrderItem): string[] {
    return [
      item.sku,
      item.inventory_id,
      item.product_id,
    ]
      .map((value) => this.barcodeLookup.normalizeCode(value))
      .filter(Boolean);
  }

  private orderItemMatchesBarcodeMatch(item: OrderItem, match: BarcodeProductMatch): boolean {
    if (match.kind === "inventory") {
      return item.inventory_id === match.item.inventory_id || this.barcodeLookup.normalizeCode(item.sku) === this.barcodeLookup.normalizeCode(match.item.sku || match.item.inventory_id);
    }
    if (match.kind === "catalog_product") {
      const primaryCode = match.product.primary_barcode || match.product.sku;
      return item.product_id === match.product.product_id || this.barcodeLookup.normalizeCode(item.sku) === this.barcodeLookup.normalizeCode(primaryCode);
    }
    return item.product_id === match.doc.normalized_id
      && this.isCompatibleVariant(item.variant, String(match.variant["variant_name"] || ""))
      && this.isCompatibleVariant(item.sku, String(match.variant["sku"] || match.code));
  }

  private barcodeMatchesNeedSelection(matches: BarcodeProductMatch[]): boolean {
    return matches.length > 1 || matches.some((match) => match.selection_required);
  }

  private async ensureItemReadyForPackingScan(order: Order, item: OrderItem): Promise<void> {
    if (this.isItemReadyForPack(order, item)) return;
    const qty = this.itemQuantity(item);

    if (this.isLateAddedItem(item) && !this.isLateArrivalConfirmed(item)) {
      const inventoryId = await this.ensureLateArrivalReservedInInventory(order, item, qty);
      const current = this.orders.getById(order.order_id) || order;
      const nextItems: OrderItem[] = (current.items || []).map((row): OrderItem =>
        row.item_id === item.item_id
          ? {
              ...row,
              confirmation_state: "confirmed",
              confirmed_qty: qty,
              state: row.state === "cancelado" || row.state === "devuelto" ? "recibido_qa" : row.state,
              source: row.source === "inventario" || this.isSupplierManagedItem(row) ? row.source : "inventario",
              inventory_id: inventoryId || row.inventory_id || null,
              late_addition_status: "arrived",
            }
          : row,
      );
      await this.orders.updateItems(order.order_id, nextItems, current.items || []);
      await this.orders.syncDerivedStatus(order.order_id).catch(() => null);
      return;
    }

    if (this.isSupplierManagedItem(item) && !this.isSupplierItemReceived(order, item)) {
      await this.receiveItem(order, item, { silentToast: true });
    }

    const current = this.orders.getById(order.order_id) || order;
    const latest = (current.items || []).find((row) => row.item_id === item.item_id) || item;
    if (latest.confirmation_state !== "confirmed" || this.confirmedQty(latest) <= 0) {
      await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
        confirmation_state: "confirmed",
        confirmed_qty: qty,
      });
    }
  }

  private async refreshAddItemSources(opts?: { force?: boolean; onlyWhenModalOpen?: boolean }): Promise<void> {
    if (opts?.onlyWhenModalOpen && !this.addItemModalOpen()) return;

    const force = Boolean(opts?.force);
    const now = Date.now();
    if (!force && now - this.lastAddItemSourcesRefreshAt < 6000) return;
    if (this.addItemSourcesRefreshPromise) return this.addItemSourcesRefreshPromise;

    this.inventorySourceLoading.set(true);
    this.catalogSourceError.set(null);
    this.inventorySourceError.set(null);
    this.lastAddItemSourcesRefreshAt = 0;
    this.addItemSourcesRefreshPromise = (async () => {
      const orderBusiness = this.orderBusinessId();
      const tasks: Promise<unknown>[] = [
        this.inventory
          .loadFromFirestore({ includeMovements: false })
          .then(() => {
            this.inventoryLoaded.set(true);
            const selectedId = this.newItemInventoryId();
            if (selectedId) {
              this.selectedInventoryItemSnapshot.set(this.inventoryById().get(selectedId) || null);
              this.selectedInventoryAvailableOverride.set(null);
            }
          })
          .catch((error: unknown) => {
            this.inventorySourceError.set("No se pudo actualizar el inventario. Intenta nuevamente.");
            throw error;
          }),
        this.manualHistory.load(orderBusiness),
      ];
      // Una edición de BM necesita las variantes aunque todavía no haya búsqueda.
      const target = this.editTargetItem();
      const needsVariants = target?.source === "catalogo" && target.product_id
        && target.product_ref_type !== "catalog_product";
      if (orderBusiness === "bm" && (needsVariants || this.catalogLocalSearchActive())) {
        tasks.push(this.loadAddItemCatalog());
      } else if (orderBusiness !== "bm") {
        this.catalogRows.set([]);
        this.catalogLoaded.set(true);
      }
      const results = await Promise.allSettled(tasks);
      // La visibilidad y el foco pueden volver juntos. Solo reutilizar una carga completa.
      if (results.every(result => result.status === "fulfilled")) this.lastAddItemSourcesRefreshAt = Date.now();
    })().finally(() => {
      this.inventorySourceLoading.set(false);
      this.addItemSourcesRefreshPromise = null;
    });

    return this.addItemSourcesRefreshPromise;
  }

  retryAddItemInventory(): void {
    void this.refreshAddItemSources({ force: true });
  }

  /**
   * Carga del catalogo BM separada del resto de fuentes: si el inventario o el
   * historial manual se atoran, reintentar el catalogo no debe esperar por ellos.
   */
  private loadAddItemCatalog(): Promise<void> {
    if (this.addItemCatalogLoadPromise) return this.addItemCatalogLoadPromise;
    this.catalogSourceLoading.set(true);
    this.catalogSourceError.set(null);
    this.addItemCatalogLoadPromise = this.catalog
      .loadAllValidated("bm")
      .then((docs) => {
        this.catalogRows.set(docs);
        this.catalogLoaded.set(true);
      })
      .catch((error: unknown) => {
        this.catalogSourceError.set("No se pudo cargar el catalogo. Intenta nuevamente.");
        throw error;
      })
      .finally(() => {
        this.catalogSourceLoading.set(false);
        this.addItemCatalogLoadPromise = null;
      });
    return this.addItemCatalogLoadPromise;
  }

  retryAddItemCatalog(): void {
    this.catalog.invalidateAllValidated("bm");
    void this.loadAddItemCatalog().catch(() => undefined);
  }

  openAddItemModal() {
    this.resetAddItemForm();
    this.addItemMode.set("add");
    this.addItemModalOpen.set(true);
    void this.refreshAddItemSources({ force: true });
    this.focusProductSearchInput();
  }

  openCrossBusinessCatalogModal() {
    const current = this.order();
    if (!current || this.orderBusinessId(current) !== "bm" || !this.canEditItems(current)) return;
    this.closeProductsMenu();
    this.resetAddItemForm();
    this.addItemMode.set("add");
    this.crossBusinessCatalogMode.set(true);
    this.newItemSource.set("catalogo");
    this.addItemModalOpen.set(true);
    this.focusProductSearchInput();
  }

  openConvertItemModal(item: OrderItem) {
    if (item.source !== "manual") return;
    this.resetAddItemForm();
    this.addItemMode.set("convert");
    this.convertTargetItemId.set(item.item_id);
    this.newItemSource.set("catalogo");
    this.newItemTitle.set(item.title || "");
    this.newItemVariant.set(item.variant || "");
    this.newItemColor.set(item.color || "");
    this.newItemQty.set(Math.max(1, this.itemQuantity(item)));
    this.newItemPricePublic.set(item.price_public ?? null);
    this.newItemPriceClienta.set(item.price_clienta ?? null);
    this.newItemPriceCost.set(item.price_cost ?? null);
    this.newItemDiscount.set(item.discount_pct ?? null);
    this.updatePriceDraftFromSignals();
    this.addItemModalOpen.set(true);
    void this.refreshAddItemSources({ force: true });
  }

  openEditItemModal(item: OrderItem) {
    const currentOrder = this.order();
    if (!currentOrder || !this.canEditItems(currentOrder)) return;
    this.closeProductMenus();
    this.resetAddItemForm();
    this.addItemMode.set("edit");
    this.crossBusinessCatalogMode.set(this.isCrossBusinessCatalogItem(item, currentOrder));
    this.editTargetItemId.set(item.item_id);
    this.newItemSource.set(item.source);
    this.newItemTitle.set(item.title || "");
    this.newItemVariant.set(item.variant || "");
    this.newItemColor.set(item.color || "");
    this.newItemQty.set(Math.max(1, this.itemQuantity(item)));
    this.newItemPricePublic.set(item.price_public ?? null);
    this.newItemPriceClienta.set(item.price_clienta ?? null);
    this.newItemPriceCost.set(item.price_cost ?? null);
    this.newItemDiscount.set(item.discount_pct ?? null);
    this.newItemInventoryId.set(item.inventory_id || null);
    this.selectedInventoryItemSnapshot.set(
      item.inventory_id ? this.inventoryById().get(item.inventory_id) || null : null,
    );
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(item.supplier_id || null);
    this.newItemProductId.set(item.product_id || null);
    this.newItemSku.set(item.sku || item.inventory_id || null);
    this.newItemVariantId.set(item.variant_id || null);
    this.catalogPriceTier.set(item.price_selected_tier === "manual" ? "manual" : "clienta");
    this.priceOverrideReason.set(item.price_override_reason || "");
    this.priceOverrideError.set(null);
    this.updatePriceDraftFromSignals();
    this.selectedPreviewHasColorImage.set(Boolean(item.image_url));
    this.selectedPreview.set({
      title: item.title || "Producto",
      variant: item.variant || "",
      color: item.color || "",
      image: item.image_url || null,
      source: item.source === "inventario" ? "Inventario" : item.source === "catalogo" ? "Catalogo" : "Manual",
    });
    this.captureOfficialAddItemOption();
    this.addItemModalOpen.set(true);
    if (item.product_ref_type === "catalog_product" && item.product_id) {
      const requestedItemId = item.item_id;
      void this.catalogProducts.getById(
        item.product_id,
        normalizeBusinessId(item.source_business_id || item.business_id || this.orderBusinessId(currentOrder)),
      )
        .then((product) => {
          if (!product || this.editTargetItemId() !== requestedItemId || !this.addItemModalOpen()) return;
          this.selectedCatalogProduct.set(product);
        })
        .catch(() => undefined);
    }
    void this.refreshAddItemSources({ force: true }).then(() => this.hydrateEditCatalogOptions(item));
  }

  /**
   * En edición se recuperan las tallas y colores del producto de catálogo BM para poder
   * corregirlos (antes solo aparecía el valor actual). No cambia precios ni producto.
   */
  private hydrateEditCatalogOptions(item: OrderItem): void {
    if (!this.addItemModalOpen() || !this.isEditMode() || this.editTargetItemId() !== item.item_id) return;
    if (item.source !== "catalogo" || item.product_ref_type === "catalog_product" || !item.product_id) return;
    const doc = this.catalogById().get(item.product_id);
    if (!doc) return;
    const listing: any = doc.listing || { items: [] };
    const variants: string[] = [...new Set<string>((listing.items || []).map((it: any) => String(it.variant_name || "Sin variante")))];
    const current = (listing.items || []).find((it: any) => (it.variant_name || "") === (item.variant || "")) || listing.items?.[0] || null;
    const colors = current ? this.getVariantColors(current) : [];
    this.selectedCatalogDoc.set(doc);
    this.catalogVariantOptions.set(variants);
    this.catalogColorOptions.set(colors.length ? colors : (item.color ? [item.color] : []));
    void this.loadAddItemCatalogSourceImages(doc);
  }

  closeAddItemModal() {
    if (this.addItemSaving()) return;
    this.resetAddItemForm();
    this.addItemModalOpen.set(false);
  }

  private resetAddItemForm() {
    this.clearCatalogFilters();
    this.catalogFiltersOpen.set(false);
    if (this.catalogSearchTimer) clearTimeout(this.catalogSearchTimer);
    this.catalogSearchTimer = null;
    this.catalogSearchTerm.set("");
    if (this.catalogProductSearchTimer) {
      clearTimeout(this.catalogProductSearchTimer);
      this.catalogProductSearchTimer = null;
    }
    this.addItemMode.set("add");
    this.crossBusinessCatalogMode.set(false);
    this.convertTargetItemId.set(null);
    this.editTargetItemId.set(null);
    this.newItemSource.set("catalogo");
    this.addItemSaving.set(false);
    this.addItemSuccessMessage.set(null);
    this.addItemError.set(null);
    this.clientaDiscountOpen.set(false);
    this.addItemProvisionalOption.set(null);
    this.addItemProvisionalEditorOpen.set(false);
    this.pendingNewItemImageFile.set(null);
    this.selectedCatalogSearchResult.set(null);
    this.officialItemVariant.set("");
    this.officialItemColor.set("");
    this.officialItemImage.set(null);
    this.officialItemVariantId.set(null);
    this.newItemTitle.set("");
    this.newItemVariant.set("");
    this.newItemColor.set("");
    this.newItemQty.set(1);
    this.newItemPricePublic.set(null);
    this.newItemPriceCost.set(null);
    this.newItemCostEdited.set(false);
    this.newItemPriceClienta.set(null);
    this.newItemDiscount.set(null);
    this.priceInputFocused.set(null);
    this.priceInputDraft.set({ final: "", clienta: "", costo: "" });
    this.supplierDiscountPct.set(null);
    this.supplierDiscountLabel.set(null);
    this.newItemSearch.set("");
    this.newItemInventoryId.set(null);
    this.selectedInventoryItemSnapshot.set(null);
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(null);
    this.newItemProductId.set(null);
    this.newItemSku.set(null);
    this.newItemVariantId.set(null);
    this.lockItemFields.set(false);
    this.catalogVariantOptions.set([]);
    this.catalogColorOptions.set([]);
    this.selectedPreview.set(null);
    this.selectedCatalogDoc.set(null);
    this.clearAddItemCatalogSourceImages();
    this.selectedCatalogProduct.set(null);
    this.priceWarningOpen.set(false);
    this.priceWarningProduct.set(null);
    this.priceWarningReason.set(null);
    this.priceWarningLatestImportLabel.set(null);
    this.priceWarningAckReason.set(null);
    this.catalogProductSuggestions.set([]);
    this.catalogProductSearching.set(false);
    this.catalogProductSearchAttempted.set(false);
    this.catalogProductSearchError.set(null);
    this.catalogProductSearchRequest += 1;
    this.catalogPriceTier.set("clienta");
    this.priceOverrideReason.set("");
    this.priceOverrideError.set(null);
    this.manualBelowCostAuthorization.set(null);
    this.selectedPreviewHasColorImage.set(true);
    this.showProductList.set(false);
    this.manualSuggestionsOpen.set(false);
  }

  onNewItemSourceChange(source: string) {
    if (this.isEditMode()) return;
    if (this.isConvertMode() && source === "manual") return;
    const normalized = source === "inventario" || source === "manual" ? source : "catalogo";
    if (normalized === this.newItemSource()) return;
    this.newItemSource.set(normalized);
    this.clearAddItemDraftForSourceChange();
    if (normalized !== "manual") {
      void this.refreshAddItemSources();
    }
    setTimeout(() => {
      if (normalized === "manual") this.manualTitleInput?.nativeElement.focus();
      else this.productSearchInput?.nativeElement.focus();
    }, 0);
  }

  onNewItemSearchChange(value: string): void {
    // Al cambiar de fuente, el campo puede conservar el foco sin emitir otro evento focus.
    if (value.trim()) this.showProductList.set(true);
    this.newItemSearch.set(value);
    this.searchVisibleLimit.set(SEARCH_RESULTS_PAGE);
    if (this.catalogSearchTimer) clearTimeout(this.catalogSearchTimer);
    this.catalogSearchTimer = setTimeout(() => {
      this.catalogSearchTimer = null;
      if (this.newItemSearch() !== value) return;
      this.catalogSearchTerm.set(value);
      if (this.addItemModalOpen() && this.catalogLocalSearchActive()) {
        void this.loadAddItemCatalog().catch(() => undefined);
      }
    }, CATALOG_LOCAL_SEARCH_DEBOUNCE_MS);
    if ((!this.isCatalogoOrder() && !this.crossBusinessCatalogMode()) || this.newItemSource() !== "catalogo") return;
    if (this.catalogProductSearchTimer) clearTimeout(this.catalogProductSearchTimer);
    const term = value.trim();
    if (term.length < 2) {
      this.catalogProductSearchRequest += 1;
      this.catalogProductSuggestions.set([]);
      this.catalogProductSearching.set(false);
      this.catalogProductSearchAttempted.set(false);
      this.catalogProductSearchError.set(null);
      return;
    }
    const requestId = ++this.catalogProductSearchRequest;
    this.catalogProductSuggestions.set([]);
    this.catalogProductSearching.set(true);
    this.catalogProductSearchAttempted.set(false);
    this.catalogProductSearchError.set(null);
    this.catalogSearchFallbackNotice.set(null);
    this.catalogProductSearchTimer = setTimeout(() => {
      this.catalogProducts.searchCatalog(term, {
        businessId: "catalogo",
        types: CATALOG_ORDER_SEARCH_IDENTIFIER_TYPES,
        limit: CATALOG_BACKEND_SEARCH_LIMIT,
        sellableOnly: true,
        onFallback: () => {
          if (requestId !== this.catalogProductSearchRequest) return;
          this.catalogSearchFallbackNotice.set(
            "El buscador del catálogo no respondió. Se muestran solo coincidencias por código; puede haber más productos.",
          );
        },
      })
        .then((rows) => {
          if (requestId !== this.catalogProductSearchRequest) return;
          this.catalogProductSuggestions.set(rows);
          this.catalogProductSearchAttempted.set(true);
        })
        .catch((error: unknown) => {
          if (requestId !== this.catalogProductSearchRequest) return;
          this.catalogProductSuggestions.set([]);
          this.catalogProductSearchAttempted.set(true);
          this.catalogProductSearchError.set(
            error instanceof Error ? error.message : "No se pudo buscar en el catálogo.",
          );
        })
        .finally(() => {
          if (requestId === this.catalogProductSearchRequest) this.catalogProductSearching.set(false);
        });
    }, 180);
  }

  catalogSearchResultTitle(result: CatalogProductSearchResult): string {
    return result.bundle?.name || result.group?.name || result.product?.name || result.variants[0]?.name || "Producto de catálogo";
  }

  catalogSearchResultMeta(result: CatalogProductSearchResult): string {
    const identifier = result.matched_identifier;
    if (result.bundle && !identifier) return `Combo ${result.bundle.code}`;
    if (!identifier) return result.requires_selection ? "Elige color y talla" : "Coincidencia de catálogo";
    const matchedBy = catalogProductIdentifierLabel(identifier.type);
    return `Coincidió por ${matchedBy}: ${identifier.value}`;
  }

  catalogProductDisplayCode(product: CatalogProduct): string {
    return product.primary_barcode || product.supplier_sku || product.sku || "Sin código";
  }

  catalogSearchResultRepresentative(result: CatalogProductSearchResult): CatalogProduct | null {
    return result.product || result.variants[0] || null;
  }

  catalogSearchResultOptionSummary(result: CatalogProductSearchResult): string {
    const colors = new Set(result.variants.map((variant) => String(variant.color || "").trim()).filter(Boolean));
    const sizes = new Set(result.variants.map((variant) => String(variant.size || "").trim()).filter(Boolean));
    return `${colors.size} colores · ${sizes.size} variantes · ${result.variants.length} combinaciones`;
  }

  private clearAddItemDraftForSourceChange() {
    if (this.catalogProductSearchTimer) {
      clearTimeout(this.catalogProductSearchTimer);
      this.catalogProductSearchTimer = null;
    }
    this.newItemTitle.set("");
    this.addItemSuccessMessage.set(null);
    this.addItemError.set(null);
    this.clientaDiscountOpen.set(false);
    this.addItemProvisionalOption.set(null);
    this.addItemProvisionalEditorOpen.set(false);
    this.pendingNewItemImageFile.set(null);
    this.selectedCatalogSearchResult.set(null);
    this.officialItemVariant.set("");
    this.officialItemColor.set("");
    this.officialItemImage.set(null);
    this.officialItemVariantId.set(null);
    this.newItemVariant.set("");
    this.newItemColor.set("");
    this.newItemQty.set(1);
    this.newItemPricePublic.set(null);
    this.newItemPriceCost.set(null);
    this.newItemCostEdited.set(false);
    this.newItemPriceClienta.set(null);
    this.newItemDiscount.set(null);
    this.priceInputFocused.set(null);
    this.priceInputDraft.set({ final: "", clienta: "", costo: "" });
    this.supplierDiscountPct.set(null);
    this.supplierDiscountLabel.set(null);
    this.newItemSearch.set("");
    this.newItemInventoryId.set(null);
    this.selectedInventoryItemSnapshot.set(null);
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(null);
    this.newItemProductId.set(null);
    this.newItemSku.set(null);
    this.newItemVariantId.set(null);
    this.showProductList.set(false);
    this.lockItemFields.set(false);
    this.catalogVariantOptions.set([]);
    this.catalogColorOptions.set([]);
    this.selectedPreview.set(null);
    this.selectedCatalogDoc.set(null);
    this.clearAddItemCatalogSourceImages();
    this.selectedCatalogProduct.set(null);
    this.catalogProductSuggestions.set([]);
    this.catalogProductSearching.set(false);
    this.catalogProductSearchAttempted.set(false);
    this.catalogProductSearchError.set(null);
    this.catalogProductSearchRequest += 1;
    this.catalogPriceTier.set("clienta");
    this.priceOverrideReason.set("");
    this.priceOverrideError.set(null);
    this.manualBelowCostAuthorization.set(null);
    this.selectedPreviewHasColorImage.set(true);
    this.manualSuggestionsOpen.set(false);
  }

  canSubmitNewItem(): boolean {
    if (this.isEditMode()) return !!this.editTargetItem();
    if (this.isConvertMode()) return this.newItemSource() !== "manual" && !!this.selectedPreview();
    return this.isManualSource() || !!this.selectedPreview();
  }

  async submitItemForm(order: Order | null) {
    if (this.addItemSubmitDisabled(order)) return;
    const mode = this.addItemMode();
    const title = this.newItemTitle().trim() || "Producto";
    this.addItemSaving.set(true);
    this.addItemError.set(null);
    this.addItemSuccessMessage.set(null);
    this.error.set(null);
    try {
      if (mode === "edit") {
        await this.updateExistingItem(order);
      } else if (mode === "convert") {
        await this.convertManualItem(order);
      } else {
        await this.addItem(order);
      }
      if (this.error()) {
        this.addItemError.set(this.error());
      } else if (mode === "add" && !this.selectedPreview() && !this.newItemTitle().trim()) {
        this.addItemSuccessMessage.set(`${title} añadido. Puedes agregar otro producto.`);
        this.focusProductSearchInput();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar el producto. Intenta nuevamente.";
      this.error.set(message);
      this.addItemError.set(message);
    } finally {
      this.addItemSaving.set(false);
    }
  }

  packageDisplayLabel(order: Order, pkg: PackageRecord): string {
    if (this.packageStatus(pkg) === "closed") return this.closedBoxTitle(order, pkg);
    return "Caja abierta";
  }

  salesNoteRows(order: Order): SalesNoteRowVm[] {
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

  canGenerateSalesNote(order: Order | null): boolean {
    if (!order) return false;
    // Disponible en cualquier estado desde que hay ítems confirmados con cantidad > 0.
    // No esperamos a empaque ni a ruta — el usuario puede necesitarla al cerrar caja.
    return this.salesNoteRows(order).length > 0;
  }

  async generateSalesNote(order: Order) {
    if (this.generatingSalesNote()) return;
    const rows = this.salesNoteRows(order);
    if (rows.length <= 0) {
      this.actionError.set("No hay productos confirmados para generar nota.");
      return;
    }

    this.generatingSalesNote.set(true);
    try {
      await this.withTimeout(
        this.ensureSalesNoteImageSourcesReady(),
        15000,
        "Tiempo de espera agotado al preparar fuentes de imagen.",
      );
      const fileName = `nota-${order.order_id}-${Date.now()}.png`;
      const blob = await this.withTimeout(
        this.buildSalesNoteImage(order, rows),
        60000,
        "Tiempo de espera agotado al generar la nota.",
      );
      const shared = await this.tryShareSalesNote(blob, fileName, order);
      if (!shared) {
        this.downloadBlob(blob, fileName);
      }
      const subtotal = rows.reduce((sum, row) => sum + row.lineTotal, 0);
      const discount = Math.min(subtotal, this.orderDiscountAmount(order));
      const shippingFee = this.orderShippingFee(order);
      const total = Math.max(0, subtotal - discount + shippingFee);
      await this.orders.logEvent(order.order_id, "SALES_NOTE_GENERATED", "Nota de venta generada", {
        rows: rows.length,
        subtotal,
        discount_amount: discount,
        shipping_fee: shippingFee,
        total,
        shared,
      }).catch(() => null);
      await this.orders.markSalesNoteGenerated(order.order_id).catch(() => null);
      this.showActionToast(shared ? "Nota generada y lista para compartir." : "Nota generada.");
      this.actionError.set(null);
    } catch (error: any) {
      this.actionError.set(error?.message || "No se pudo generar la nota.");
      this.showActionToast("No se pudo generar la nota.");
    } finally {
      this.generatingSalesNote.set(false);
    }
  }

  private async ensureSalesNoteImageSourcesReady(): Promise<void> {
    const tasks: Promise<void>[] = [];

    if (!this.inventoryLoaded() || this.inventory.items().length === 0) {
      tasks.push(
        this.inventory
          .loadFromFirestore({ includeMovements: false })
          .catch(() => undefined)
          .then(() => {
            this.inventoryLoaded.set(true);
          }),
      );
    }

    if (!this.catalogLoaded() || this.catalogRows().length === 0) {
      tasks.push(
        this.catalog
          .loadAllValidated("bm")
          .then((docs) => {
            this.catalogRows.set(docs);
            this.catalogLoaded.set(true);
            this.catalogSourceError.set(null);
          })
          .catch(() => {
            this.catalogSourceError.set("No se pudo cargar el catalogo. Intenta nuevamente.");
          }),
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  private async buildSalesNoteImage(order: Order, rows: SalesNoteRowVm[]): Promise<Blob> {
    const imageResults = await Promise.all(rows.map((row) => this.loadSalesNoteRowImage(row)));
    const missingDownloads = imageResults.filter((result) => result.hasCandidates && !result.image);
    if (missingDownloads.length > 0) {
      const missingTitles = rows
        .filter((row) => missingDownloads.some((missing) => missing.itemId === row.item.item_id))
        .map((row) => row.item.title || "Producto")
        .slice(0, 2)
        .join(", ");
      throw new Error(
        `No se pudieron descargar ${missingDownloads.length} imagen(es) (${missingTitles}). Intenta de nuevo.`,
      );
    }

    const subtotal = rows.reduce((s, r) => s + r.lineTotal, 0);
    const discount = Math.min(subtotal, this.orderDiscountAmount(order));
    const shippingFee = this.orderShippingFee(order);
    const total = Math.max(0, subtotal - discount + shippingFee);
    const balanceDue = this.salesNoteBalanceDue(order, total);

    const imageByItemId = new Map<string, HTMLImageElement | null>();
    for (const result of imageResults) {
      imageByItemId.set(result.itemId, result.image);
    }

    return this.salesNoteRender.buildSalesNoteImage({
      orderDate: salesNoteOrderDate(order),
      orderId: order.order_id,
      businessId: this.orderBusinessId(order),
      customerName: this.customerName(order),
      rows: rows.map((row) => ({
        rowId: row.item.item_id,
        title: row.item.title || "Producto",
        variant: row.item.variant || null,
        color: row.item.color || null,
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
      resolveRowImage: async (row) => imageByItemId.get(row.rowId) ?? null,
    });
  }

  /**
   * Descuento que se persiste junto al articulo. Sale de los precios que se
   * estan guardando, asi el campo no puede quedar viejo cuando se represia por
   * cualquiera de las rutas de edicion. El valor del formulario solo sobrevive
   * cuando no hay precio publico del cual derivar.
   */
  private resolveItemDiscountPct(): number | null {
    const publico = this.newItemPricePublic();
    if (Number(publico) > 0) {
      return computeDiscountPctFromPrices(publico, this.newItemPriceClienta());
    }
    return this.newItemDiscount();
  }

  private salesNoteDiscountPct(rawPct: unknown, finalPrice: number | null, clientaPrice: number): number | null {
    return resolveSalesNoteDiscountPct(rawPct, finalPrice, clientaPrice);
  }

  private toSalesNotePositiveNumber(value: unknown): number | null {
    const n = Number(typeof value === "string" ? value.replace(/,/g, "").trim() : value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Number(n.toFixed(2));
  }

  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    fillStyle: string,
  ) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
    ctx.fillStyle = fillStyle;
  }

  private truncateForNote(ctx: CanvasRenderingContext2D, value: string, maxWidth: number, font: string): string {
    ctx.font = font;
    if (ctx.measureText(value).width <= maxWidth) return value;
    let text = value;
    while (text.length > 0 && ctx.measureText(`${text}…`).width > maxWidth) {
      text = text.slice(0, -1);
    }
    return text ? `${text}…` : "…";
  }

  private drawImageCover(
    ctx: CanvasRenderingContext2D,
    image: CanvasImageSource & { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number },
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) {
    const sourceWidth = Number(image.naturalWidth || image.width || 0);
    const sourceHeight = Number(image.naturalHeight || image.height || 0);
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      ctx.drawImage(image as CanvasImageSource, dx, dy, dw, dh);
      return;
    }

    const scale = Math.max(dw / sourceWidth, dh / sourceHeight);
    const cropWidth = dw / scale;
    const cropHeight = dh / scale;
    const sx = Math.max(0, (sourceWidth - cropWidth) / 2);
    const sy = Math.max(0, (sourceHeight - cropHeight) / 2);

    ctx.drawImage(
      image as CanvasImageSource,
      sx,
      sy,
      cropWidth,
      cropHeight,
      dx,
      dy,
      dw,
      dh,
    );
  }

  private async loadSalesNoteRowImage(row: SalesNoteRowVm): Promise<{
    itemId: string;
    image: HTMLImageElement | null;
    hasCandidates: boolean;
  }> {
    const loadedCardImage = this.getLoadedProductCardImageElement(row.item.item_id);
    if (loadedCardImage) {
      return {
        itemId: row.item.item_id,
        image: loadedCardImage,
        hasCandidates: true,
      };
    }

    const candidates = this.salesNoteImageCandidates(row);
    return {
      itemId: row.item.item_id,
      image: await this.loadSalesNoteImageCandidates(candidates),
      hasCandidates: candidates.length > 0,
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
      if (attempt < attempts) {
        await this.sleep(180 * attempt);
      }
    }
    return null;
  }

  private sleep(ms: number): Promise<void> {
    const waitMs = Math.max(0, Math.trunc(ms || 0));
    return new Promise((resolve) => setTimeout(resolve, waitMs));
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

  private salesNoteImageCandidates(row: SalesNoteRowVm): string[] {
    const item = row.item;
    const loadedCardImageUrl = this.getLoadedProductCardImageUrl(item.item_id);
    const candidates: Array<string | null | undefined> = [
      loadedCardImageUrl,
      row.imageUrl,
      item.image_url,
      this.resolveItemImage(item),
      this.resolveSalesNoteCatalogImage(item),
      this.resolveSalesNoteInventoryImage(item),
      this.resolveSalesNoteImageByLabel(item),
    ];
    return this.uniqueNoteImageCandidates(candidates);
  }

  private getLoadedProductCardImageUrl(itemId: string): string | null {
    const image = this.getLoadedProductCardImageElement(itemId);
    if (!image) return null;
    return image.currentSrc || image.src || null;
  }

  private getLoadedProductCardImageElement(itemId: string): HTMLImageElement | null {
    const cardEl = document.getElementById(`product-card-${itemId}`);
    if (!cardEl) return null;
    const imageEl = cardEl.querySelector(".image-container img") as HTMLImageElement | null;
    if (!imageEl) return null;
    if (!imageEl.complete || imageEl.naturalWidth <= 0 || imageEl.naturalHeight <= 0) return null;
    if (!this.canUseImageOnCanvas(imageEl)) return null;
    return imageEl;
  }

  private canUseImageOnCanvas(image: HTMLImageElement): boolean {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.drawImage(image, 0, 0, 1, 1);
      ctx.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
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
    if (!url) return false;
    return (
      url.startsWith("gs://")
      || url.includes("firebasestorage.googleapis.com/")
      || url.includes("storage.googleapis.com/")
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
          {
            mode: attempt.mode,
            credentials: attempt.credentials,
            cache: "force-cache",
          },
          6500,
        );
        if (!response.ok) continue;
        const blob = await response.blob();
        if (!blob || blob.size <= 0) continue;
        const dataUrl = await this.blobToDataUrl(blob);
        const image = await this.loadImageElement(dataUrl, false);
        if (image) return image;
      } catch {
        // Continue with next strategy.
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
      return await fetch(url, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadImageElement(url: string, withCrossOrigin: boolean, timeoutMs = 6000): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
      const img = new Image();
      let done = false;
      const finish = (value: HTMLImageElement | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), Math.max(1000, timeoutMs));
      if (withCrossOrigin) img.crossOrigin = "anonymous";
      img.onload = () => finish(img);
      img.onerror = () => finish(null);
      img.src = url;
    });
  }

  private async tryShareSalesNote(blob: Blob, fileName: string, order: Order): Promise<boolean> {
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    if (typeof nav.share !== "function") return false;
    const file = new File([blob], fileName, { type: "image/png" });
    const data: ShareData = {
      title: `Nota ${order.order_id}`,
      text: `Nota de venta del pedido ${order.order_id}`,
      files: [file],
    };
    if (typeof nav.canShare === "function" && !nav.canShare({ files: [file] })) return false;
    try {
      await nav.share(data);
      return true;
    } catch (error: any) {
      // User canceled share flow: treat as handled to avoid forced download.
      if (error?.name === "AbortError") return true;
      return false;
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

  async printLabel(order: Order, pkg: PackageRecord) {
    if (this.packingBusy()) return;
    this.packingBusy.set(true);
    try {
      const qrPayload = this.buildLabelQrPayload(order, pkg);
      const pdfBytes = await this.buildPackageLabelPdf(order, pkg, qrPayload);
      const opened = this.openLabelPdf(pdfBytes, `etiqueta-${order.order_id}-${pkg.package_id}.pdf`);
      this.actionError.set(null);
      this.showActionToast(opened ? "Etiqueta PDF 100x150 lista para imprimir." : "Etiqueta PDF descargada.");

      try {
        await this.orders.logEvent(order.order_id, "label_printed", "Etiqueta PDF 100x150 generada", {
          packageId: pkg.package_id,
          qrPayload,
          format: "pdf_100x150mm",
        });
        await this.refreshEvents();
      } catch (error) {
        console.warn("[pedido-detalle] Etiqueta generada sin registrar evento", { orderId: order.order_id, error });
      }
    } catch (error) {
      console.error("[pedido-detalle] No se pudo generar etiqueta PDF", { orderId: order.order_id, packageId: pkg.package_id, error });
      this.actionError.set("No se pudo generar la etiqueta PDF 100x150.");
      this.showActionToast("Error al generar etiqueta.");
    } finally {
      this.packingBusy.set(false);
    }
  }

  private async buildPackageLabelPdf(order: Order, pkg: PackageRecord, qrPayload: string): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const pageWidth = this.mmToPt(100);
    const pageHeight = this.mmToPt(150);
    const marginX = this.mmToPt(5);
    const topMargin = this.mmToPt(5);
    const bottomMargin = this.mmToPt(5);
    const contentWidth = pageWidth - (marginX * 2);
    const ink = rgb(0, 0, 0);
    const secondary = rgb(0.28, 0.28, 0.28);
    const meta = rgb(0.45, 0.45, 0.45);
    const divider = rgb(0.82, 0.82, 0.82);
    const dividerThickness = 1.4;

    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
      color: rgb(1, 1, 1),
    });

    let cursorTop = pageHeight - topMargin;
    const logoSlotWidth = this.mmToPt(31);
    const topSectionHeight = this.mmToPt(18);
    const topSectionBottom = cursorTop - topSectionHeight;
    const logoBytes = await this.loadLabelLogoBytes();
    if (logoBytes) {
      const logoImage = await pdfDoc.embedPng(logoBytes);
      const logoBoxWidth = this.mmToPt(29);
      const logoBoxHeight = this.mmToPt(15.5);
      const fittedLogo = this.fitImage(logoImage.width, logoImage.height, logoBoxWidth, logoBoxHeight);
      page.drawImage(logoImage, {
        x: marginX + ((logoSlotWidth - fittedLogo.width) / 2),
        y: topSectionBottom + ((topSectionHeight - fittedLogo.height) / 2),
        width: fittedLogo.width,
        height: fittedLogo.height,
      });
    } else {
      const fallback = "BM";
      const fallbackSize = 16;
      const fallbackWidth = fontBold.widthOfTextAtSize(fallback, fallbackSize);
      page.drawText(fallback, {
        x: marginX + ((logoSlotWidth - fallbackWidth) / 2),
        y: topSectionBottom + this.mmToPt(6),
        font: fontBold,
        size: fallbackSize,
        color: ink,
      });
    }

    const routeX = marginX + logoSlotWidth + this.mmToPt(2.5);
    const routeWidth = pageWidth - marginX - routeX;
    page.drawText("RUTA", {
      x: routeX,
      y: cursorTop - this.mmToPt(5.2),
      font: fontBold,
      size: 7.2,
      color: meta,
    });
    const routeLines = this.splitTextByWidth((this.routeName(order) || "SIN RUTA").toUpperCase(), routeWidth, fontBold, 16).slice(0, 2);
    let routeY = cursorTop - this.mmToPt(11.4);
    for (const line of routeLines) {
      page.drawText(line, {
        x: routeX,
        y: routeY,
        font: fontBold,
        size: 16,
        color: ink,
      });
      routeY -= this.mmToPt(5.5);
    }

    page.drawLine({
      start: { x: marginX, y: topSectionBottom },
      end: { x: pageWidth - marginX, y: topSectionBottom },
      thickness: dividerThickness,
      color: divider,
    });

    const customerSectionTop = topSectionBottom - this.mmToPt(2.2);
    let customerY = customerSectionTop - this.mmToPt(2.4);
    page.drawText("CLIENTA", {
      x: marginX,
      y: customerY,
      font: fontBold,
      size: 7.2,
      color: meta,
    });
    customerY -= this.mmToPt(5.2);

    const customerLines = this.splitTextByWidth(this.customerName(order), contentWidth, fontBold, 13.6).slice(0, 2);
    for (const line of customerLines) {
      page.drawText(line, {
        x: marginX,
        y: customerY,
        font: fontBold,
        size: 13.6,
        color: ink,
      });
      customerY -= this.mmToPt(5);
    }

    const addressLines = this.customerAddressLines(order);
    for (const line of addressLines.slice(0, 1)) {
      const wrapped = this.splitTextByWidth(line, contentWidth, fontRegular, 8.8).slice(0, 1);
      if (wrapped.length > 0) {
        page.drawText(wrapped[0], {
          x: marginX,
          y: customerY,
          font: fontRegular,
          size: 8.8,
          color: secondary,
        });
        customerY -= this.mmToPt(4.2);
      }
    }

    const packageSectionTop = customerY - this.mmToPt(3.5);
    const packageSectionHeight = this.mmToPt(13.5);
    const packageSectionBottom = packageSectionTop - packageSectionHeight;
    const shortPackageId = this.shortPackageId(pkg);
    const boxCountLabel = this.packageCountLabel(order, pkg);

    page.drawText(shortPackageId, {
      x: marginX,
      y: packageSectionTop - this.mmToPt(5.8),
      font: fontBold,
      size: 11.2,
      color: ink,
    });
    page.drawText(order.order_id, {
      x: marginX,
      y: packageSectionTop - this.mmToPt(10.3),
      font: fontRegular,
      size: 8,
      color: secondary,
    });
    page.drawText("CAJA", {
      x: marginX + (contentWidth * 0.62),
      y: packageSectionTop - this.mmToPt(3.8),
      font: fontBold,
      size: 7,
      color: meta,
    });

    const boxCountSize = 21;
    const boxCountWidth = fontBold.widthOfTextAtSize(boxCountLabel, boxCountSize);
    page.drawText(boxCountLabel, {
      x: pageWidth - marginX - boxCountWidth,
      y: packageSectionTop - this.mmToPt(11.2),
      font: fontBold,
      size: boxCountSize,
      color: ink,
    });

    page.drawLine({
      start: { x: marginX, y: packageSectionBottom },
      end: { x: pageWidth - marginX, y: packageSectionBottom },
      thickness: dividerThickness,
      color: divider,
    });

    const qrTop = packageSectionBottom - this.mmToPt(1.2);
    const qrSize = this.mmToPt(36);
    const qrX = (pageWidth - qrSize) / 2;
    const qrY = qrTop - qrSize;
    const qrDataUrl = await this.buildQrDataUrl(qrPayload);
    const qrImage = await pdfDoc.embedPng(this.dataUrlToBytes(qrDataUrl));
    page.drawImage(qrImage, {
      x: qrX,
      y: qrY,
      width: qrSize,
      height: qrSize,
    });

    const qrCaption = "ESCANEAR PAQUETE";
    const qrCaptionSize = 8.2;
    const qrCaptionWidth = fontBold.widthOfTextAtSize(qrCaption, qrCaptionSize);
    const qrCaptionY = qrY - this.mmToPt(3.2);
    page.drawText(qrCaption, {
      x: (pageWidth - qrCaptionWidth) / 2,
      y: qrCaptionY,
      font: fontBold,
      size: qrCaptionSize,
      color: ink,
    });

    const footerTextY = bottomMargin + this.mmToPt(0.7);
    const footerDividerY = footerTextY + this.mmToPt(5.8);
    page.drawLine({
      start: { x: marginX, y: footerDividerY },
      end: { x: pageWidth - marginX, y: footerDividerY },
      thickness: dividerThickness,
      color: divider,
    });

    const contentTop = qrCaptionY - this.mmToPt(6.2);
    const contentBottom = footerDividerY + this.mmToPt(1.6);
    let contentY = contentTop;
    page.drawText("CONTENIDO", {
      x: marginX,
      y: contentY,
      font: fontBold,
      size: 8.2,
      color: meta,
    });
    contentY -= this.mmToPt(4.8);

    const packageItems = this.packingItemsInBox(order, pkg);
    const totalPieces = packageItems.reduce((sum, row) => sum + Math.max(1, Math.trunc(row.qty || 0)), 0);
    const summary = `${packageItems.length} producto(s) | ${totalPieces} pieza(s)`;
    page.drawText(summary, {
      x: marginX,
      y: contentY,
      font: fontRegular,
      size: 7.5,
      color: secondary,
    });
    contentY -= this.mmToPt(4.2);

    const listFontSize = 7.1;
    const listLineHeight = this.mmToPt(3.4);
    let hiddenProducts = 0;
    for (let index = 0; index < packageItems.length; index += 1) {
      const row = packageItems[index];
      const line = this.truncateTextToWidth(
        `${Math.max(1, Math.trunc(row.qty || 0))} x ${this.itemLabelWithoutPrice(row.item)}`,
        contentWidth,
        fontRegular,
        listFontSize,
      );
      const blockHeight = listLineHeight;
      const remainingAfterCurrent = packageItems.length - (index + 1);
      const reserveOverflow = remainingAfterCurrent > 0 ? (listLineHeight * 0.9) : 0;
      if (contentY - blockHeight < (contentBottom + reserveOverflow)) {
        hiddenProducts = packageItems.length - index;
        break;
      }
      page.drawText(line, {
        x: marginX,
        y: contentY,
        font: fontRegular,
        size: listFontSize,
        color: ink,
      });
      contentY -= listLineHeight;
      contentY -= this.mmToPt(0.2);
    }

    if (packageItems.length === 0 && contentY > contentBottom) {
      page.drawText("Sin productos en este paquete.", {
        x: marginX,
        y: contentY,
        font: fontRegular,
        size: listFontSize,
        color: secondary,
      });
    } else if (hiddenProducts > 0) {
      page.drawText(`+ ${hiddenProducts} productos`, {
        x: marginX,
        y: Math.max(contentBottom, contentY),
        font: fontBold,
        size: 8.2,
        color: secondary,
      });
    }

    const footerMeta = "www.base-mayorista.com   |   Tel. 33 1859 7241";
    const footerMetaSize = 6.2;
    const footerMetaWidth = fontRegular.widthOfTextAtSize(footerMeta, footerMetaSize);
    page.drawText(footerMeta, {
      x: (pageWidth - footerMetaWidth) / 2,
      y: footerTextY,
      font: fontRegular,
      size: footerMetaSize,
      color: secondary,
    });

    return pdfDoc.save();
  }

  private shortPackageId(pkg: PackageRecord): string {
    const normalized = String(pkg.package_id || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const shortCode = (normalized.slice(-4) || normalized || "0000").padStart(4, "0");
    return `PKG-${shortCode}`;
  }

  private packageCountLabel(order: Order, pkg: PackageRecord): string {
    const raw = this.packageStatus(pkg) === "closed" ? this.closedBoxLabel(order, pkg) : "1/1";
    const parts = raw.split("/");
    if (parts.length !== 2) return raw.replace("/", " / ");
    return `${parts[0].trim()} / ${parts[1].trim()}`;
  }

  private customerAddressLines(order: Order): string[] {
    const customer = this.customers.getById(order.customer_id);
    if (!customer) return [];
    const lines: string[] = [];

    const localityId = String(customer.locality_id || "").trim();
    if (localityId) {
      const localityName = this.localities.getById(localityId)?.name || localityId;
      if (localityName) lines.push(localityName);
    }

    const noteRaw = String(customer.notes || order.notes || "").replace(/\s+/g, " ").trim();
    if (noteRaw) {
      lines.push(noteRaw.length > 72 ? `${noteRaw.slice(0, 69).trim()}...` : noteRaw);
    }

    if (lines.length === 0) {
      const fallbackRoute = this.routeName(order);
      if (fallbackRoute) lines.push(fallbackRoute);
    }

    return lines.slice(0, 2);
  }

  private splitTextByWidth(text: string, maxWidth: number, font: PDFFont, fontSize: number): string[] {
    const safe = (text || "").replace(/\s+/g, " ").trim();
    if (!safe) return [];
    const words = safe.split(" ");
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
      }

      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
        continue;
      }

      const chunks = this.breakLongWord(word, maxWidth, font, fontSize);
      if (chunks.length === 0) {
        current = "";
      } else {
        lines.push(...chunks.slice(0, -1));
        current = chunks[chunks.length - 1];
      }
    }

    if (current) lines.push(current);
    return lines;
  }

  private truncateTextToWidth(text: string, maxWidth: number, font: PDFFont, fontSize: number): string {
    const safe = (text || "").replace(/\s+/g, " ").trim();
    if (!safe) return "";
    if (font.widthOfTextAtSize(safe, fontSize) <= maxWidth) return safe;

    const suffix = "...";
    const suffixWidth = font.widthOfTextAtSize(suffix, fontSize);
    if (suffixWidth >= maxWidth) return suffix;

    let output = "";
    for (const char of safe) {
      const candidate = `${output}${char}`;
      if (font.widthOfTextAtSize(candidate, fontSize) + suffixWidth > maxWidth) break;
      output = candidate;
    }

    return `${output.trimEnd()}${suffix}`;
  }

  private breakLongWord(word: string, maxWidth: number, font: PDFFont, fontSize: number): string[] {
    if (!word) return [];
    const chunks: string[] = [];
    let chunk = "";
    for (const char of word) {
      const candidate = `${chunk}${char}`;
      if (chunk && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        chunks.push(chunk);
        chunk = char;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) chunks.push(chunk);
    return chunks;
  }

  private fitImage(sourceWidth: number, sourceHeight: number, boxWidth: number, boxHeight: number): { width: number; height: number } {
    if (!sourceWidth || !sourceHeight) return { width: boxWidth, height: boxHeight };
    const scale = Math.min(boxWidth / sourceWidth, boxHeight / sourceHeight);
    return {
      width: sourceWidth * scale,
      height: sourceHeight * scale,
    };
  }

  private itemLabelWithoutPrice(item: OrderItem): string {
    const title = (item.title || "").trim() || "Producto sin titulo";
    const variant = (item.variant || "").trim();
    const color = (item.color || "").trim();
    return [title, variant, color].filter(Boolean).join(" - ");
  }

  private buildLabelQrPayload(order: Order, pkg: PackageRecord): string {
    const payload = {
      v: 1,
      type: "BM_PACKAGE",
      orderId: order.order_id,
      packageId: pkg.package_id,
      packageLabel: this.packageDisplayLabel(order, pkg),
      packageStatus: this.packageStatus(pkg),
      customerId: order.customer_id,
      customerName: this.customerName(order),
      routeId: order.route_id || null,
      routeName: this.routeName(order),
      qrToken: this.qrPlaceholder(order, pkg),
      createdAt: new Date().toISOString(),
      action: "scan_package",
    };
    return JSON.stringify(payload);
  }

  private async buildQrDataUrl(payload: string): Promise<string> {
    return QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 512,
      color: {
        dark: "#000000",
        light: "#FFFFFF",
      },
    });
  }

  private async loadLabelLogoBytes(): Promise<Uint8Array | null> {
    const candidates = ["/BM%20_BN.png", "/BM _BN.png"];
    for (const assetPath of candidates) {
      try {
        const response = await fetch(assetPath);
        if (!response.ok) continue;
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        // Try next path variant.
      }
    }
    return null;
  }

  private dataUrlToBytes(dataUrl: string): Uint8Array {
    const base64 = String(dataUrl).split(",")[1] || "";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  private openLabelPdf(pdfBytes: Uint8Array, fileName: string): boolean {
    const safeBytes = new Uint8Array(pdfBytes.length);
    safeBytes.set(pdfBytes);
    const blob = new Blob([safeBytes], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, "_blank", "noopener,noreferrer");
    if (win) {
      win.focus();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
      return true;
    }

    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    return false;
  }

  private mmToPt(mm: number): number {
    return (mm * 72) / 25.4;
  }

  async deliverPackage(order: Order, pkg: PackageRecord) {
    if (this.deliveringPackageId()) return;
    const live = this.orders.getById(order.order_id) || order;
    // FIX 03B-1: sin cantidades por artículo no se sabe qué piezas salieron en esta caja.
    // Se bloquea ANTES de escribir, en lugar de descontar el artículo completo.
    const plan = planPackageDelivery(live.packages || [], live.items || [], pkg.package_id);
    if (!plan.ok) {
      await this.showPopupAlert(plan.reason, "No se puede registrar esta caja");
      return;
    }
    this.deliveringPackageId.set(pkg.package_id);
    const startedAt = performance.now();
    try {
      // FIX 03B-1.1: estado de la caja + "inventario pendiente" en una sola escritura; después
      // el ajuste comprobado. Si el ajuste falla, la caja queda entregada y el pedido marcado.
      const inventory = await this.orders.deliverPackage(order.order_id, pkg.package_id);
      await this.orders.logEvent(order.order_id, "PACKAGE_DELIVERED", `Paquete entregado ${pkg.label}`, {
        packageId: pkg.package_id,
        inventory_ok: inventory.ok,
      }).catch(() => undefined);
      this.perf.record("order_detail_action_ms", startedAt, { result: inventory.ok ? "success" : "error", action: "deliver_package" });
      if (!inventory.ok) {
        this.showActionToast(`Caja ${pkg.label} entregada, pero el inventario no se ajustó. Quedó marcado como pendiente.`);
      } else if (inventory.shortfall > 0) {
        this.showActionToast(`Caja ${pkg.label} entregada. ${inventory.shortfall} pieza(s) no estaban apartadas: revisa el inventario.`);
      } else {
        this.showActionToast(`Caja ${pkg.label} entregada.`);
      }
    } catch (error) {
      this.perf.record("order_detail_action_ms", startedAt, { result: "error", action: "deliver_package", error_code: firebaseErrorCode(error) });
      await this.showPopupAlert(
        error instanceof Error ? error.message : "No se pudo registrar la entrega de la caja.",
        "Error al registrar la entrega",
      );
    } finally {
      this.deliveringPackageId.set(null);
      await this.refreshEvents().catch(() => undefined);
    }
  }

  async registerPayment(order: Order) {
    this.closeActionModal();
    const latest = this.orders.getById(order.order_id) || order;
    if (this.collectionTotalDebt(latest) > 0) {
      this.openCollectionReminder(latest, "sales_note");
      return;
    }
    this.openPaymentModal();
  }

  // ── Cierre de pedido ─────────────────────────────────────────────────────

  canRegisterPayment(order: Order | null): boolean {
    if (!order || isFullySettled(order)) return false;
    // Disponible desde que se tiene algo empacado hasta estados de pago pendiente.
    // Excluimos borrador/confirmando (aún no hay productos listos) y terminales (pagado/cancelado).
    const TERMINAL = new Set(["pagado", "cancelado", "devuelto", "closed"]);
    const TOO_EARLY = new Set(["borrador", "confirmando_proveedor", "reservado_inventario", "solicitado_proveedor", "supplier_processing"]);
    return !TERMINAL.has(order.status) && !TOO_EARLY.has(order.status);
  }

  // ── Historial / autocomplete de productos manuales ──────────────────

  /** Rellena todos los campos del formulario con la sugerencia seleccionada */
  applyManualSuggestion(entry: ManualProductEntry): void {
    const cleanTitle = this.cleanDisplayText(entry.title);
    const cleanVariant = this.cleanDisplayText(entry.variant || "");
    const cleanColor = this.cleanDisplayText(entry.color || "");
    this.newItemTitle.set(cleanTitle);
    this.newItemVariant.set(cleanVariant);
    this.newItemColor.set(cleanColor);
    if (entry.price_public != null) {
      this.newItemPricePublic.set(entry.price_public);
      this.priceInputDraft.update(d => ({ ...d, final: String(entry.price_public) }));
    }
    if (entry.price_clienta != null) {
      this.newItemPriceClienta.set(entry.price_clienta);
      this.priceInputDraft.update(d => ({ ...d, clienta: String(entry.price_clienta) }));
    }
    if (entry.price_cost != null) {
      this.newItemPriceCost.set(entry.price_cost);
      this.priceInputDraft.update(d => ({ ...d, costo: String(entry.price_cost) }));
    }
    this.selectedPreviewHasColorImage.set(Boolean(entry.image_url));
    this.selectedPreview.set({
      title: cleanTitle || "Producto",
      variant: cleanVariant,
      color: cleanColor,
      image: entry.image_url || null,
      source: "Manual",
    });
    this.selectedCatalogProduct.set(null);
    this.manualSuggestionsOpen.set(false);
    this.manualSuggestionsStyle.set({});
  }

  onManualTitleFocus(): void {
    this.syncManualSuggestionsVisibility();
  }

  onManualTitleInput(): void {
    this.syncManualSuggestionsVisibility();
  }

  onManualTitleBlur(): void {
    setTimeout(() => {
      this.manualSuggestionsOpen.set(false);
      this.manualSuggestionsStyle.set({});
    }, 120);
  }

  private syncManualSuggestionsVisibility(): void {
    if (!this.isManualSource()) {
      this.manualSuggestionsOpen.set(false);
      this.manualSuggestionsStyle.set({});
      return;
    }
    const term = this.newItemTitle().trim();
    const shouldOpen = term.length >= 2;
    this.manualSuggestionsOpen.set(shouldOpen);
    if (shouldOpen) {
      this.updateManualSuggestionsPosition();
    } else {
      this.manualSuggestionsStyle.set({});
    }
  }

  onAddItemSheetScroll(): void {
    if (!this.manualSuggestionsOpen()) return;
    this.updateManualSuggestionsPosition();
  }

  @HostListener("window:resize")
  onWindowResizeManualSuggestions(): void {
    if (!this.manualSuggestionsOpen()) return;
    this.updateManualSuggestionsPosition();
  }

  @HostListener("window:scroll")
  onWindowScrollManualSuggestions(): void {
    if (!this.manualSuggestionsOpen()) return;
    this.updateManualSuggestionsPosition();
  }

  private updateManualSuggestionsPosition(): void {
    const inputEl = this.manualTitleInput?.nativeElement;
    if (!inputEl) return;

    const rect = inputEl.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const spaceBelow = Math.max(0, viewportH - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const rowEstimate = 56;
    const desiredHeight = Math.max(120, Math.min(280, (this.manualSuggestions().length * rowEstimate) + 8));
    const canOpenAbove = spaceAbove >= 120;
    const openUp = canOpenAbove;
    const maxHeight = openUp
      ? Math.max(120, Math.min(desiredHeight, spaceAbove - 6))
      : Math.max(120, Math.min(desiredHeight, spaceBelow - 6));
    const top = openUp
      ? Math.max(8, rect.top - maxHeight - 6)
      : rect.bottom + 6;

    this.manualSuggestionsStyle.set({
      position: "fixed",
      left: `${Math.max(8, rect.left)}px`,
      top: `${Math.max(8, top)}px`,
      width: `${Math.max(220, rect.width)}px`,
      "max-height": `${maxHeight}px`,
    });
  }

  cleanDisplayText(value: string | null | undefined): string {
    const raw = String(value || "");
    if (!raw) return "";
    return raw
      .replaceAll("Ã¡", "á")
      .replaceAll("Ã©", "é")
      .replaceAll("Ã­", "í")
      .replaceAll("Ã³", "ó")
      .replaceAll("Ãº", "ú")
      .replaceAll("Ã", "Á")
      .replaceAll("Ã‰", "É")
      .replaceAll("Ã", "Í")
      .replaceAll("Ã“", "Ó")
      .replaceAll("Ãš", "Ú")
      .replaceAll("Ã±", "ñ")
      .replaceAll("Ã‘", "Ñ")
      .replaceAll("Ã¼", "ü")
      .replaceAll("Ãœ", "Ü")
      .replaceAll("Â·", "·")
      .replaceAll("Â", "")
      .replaceAll("â€¢", "•")
      .trim();
  }

  manualSuggestionDateLabel(entry: ManualProductEntry): string {
    const rawDate = entry.last_used_at || entry.created_at;
    const date = this.toDateValue(rawDate);
    if (!date) return "Sin fecha";
    return new Intl.DateTimeFormat("es-MX", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
    }).format(date);
  }

  private toDateValue(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    const firestoreDate = (value as any)?.toDate?.();
    if (firestoreDate instanceof Date) return Number.isNaN(firestoreDate.getTime()) ? null : firestoreDate;
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private parseMoneyInput(raw: string): number | null {
    const normalized = String(raw || "").replace(/,/g, "").trim();
    if (!normalized) return 0;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return null;
    return Number(parsed.toFixed(2));
  }

  orderDiscountAmount(order: Order | null): number {
    const value = Number(order?.totals?.discount_amount ?? 0);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Number(value.toFixed(2));
  }

  orderShippingFee(order: Order | null): number {
    const value = Number(order?.totals?.shipping_fee ?? 0);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Number(value.toFixed(2));
  }

  orderSubtotalClienta(): number {
    return Math.max(0, Number(this.totals().totalClienta || 0));
  }

  orderTotalAfterDiscount(order: Order | null): number {
    return order ? calculateOrderFinancials(order).netAmount : 0;
  }

  discountDraftValue(order: Order | null): number {
    const parsed = this.parseMoneyInput(this.discountDraft());
    if (parsed === null) return 0;
    const subtotal = this.orderSubtotalClienta();
    return Number(Math.max(0, Math.min(subtotal, parsed)).toFixed(2));
  }

  discountTotalPreview(order: Order | null): number {
    const subtotal = this.orderSubtotalClienta();
    const discount = this.discountDraftValue(order);
    return Number(Math.max(0, subtotal - discount + this.orderShippingFee(order)).toFixed(2));
  }

  openDiscountModal() {
    const order = this.order();
    if (!order || this.isOrderClosed(order)) return;
    const discount = this.orderDiscountAmount(order);
    this.discountDraft.set(discount > 0 ? String(discount) : "");
    this.discountError.set(null);
    this.discountModalOpen.set(true);
  }

  closeDiscountModal() {
    if (this.discountSaving()) return;
    this.discountModalOpen.set(false);
    this.discountError.set(null);
  }

  async saveOrderDiscount(order: Order) {
    if (this.discountSaving()) return;
    const subtotal = this.orderSubtotalClienta();
    const discountParsed = this.parseMoneyInput(this.discountDraft());
    if (discountParsed === null || discountParsed < 0) {
      this.discountError.set("Ingresa un descuento valido.");
      return;
    }
    if (discountParsed > subtotal) {
      this.discountError.set("El descuento no puede ser mayor al subtotal del pedido.");
      return;
    }
    const discountAmount = Number(discountParsed.toFixed(2));
    const previous = this.orderDiscountAmount(order);
    if (discountAmount === previous) {
      this.closeDiscountModal();
      return;
    }

    this.discountSaving.set(true);
    this.discountError.set(null);
    try {
      await this.orders.setDiscountAmount(order.order_id, discountAmount);
      await this.orders.logEvent(
        order.order_id,
        "ORDER_DISCOUNT_SET",
        discountAmount > 0
          ? `Descuento aplicado: $${discountAmount.toFixed(2)}`
          : "Descuento eliminado",
        { discount_amount: discountAmount, previous_discount_amount: previous },
      );
      this.discountModalOpen.set(false);
      this.showActionToast(
        discountAmount > 0
          ? `Descuento aplicado: $${discountAmount.toFixed(2)}`
          : "Descuento eliminado.",
      );
    } catch (err: any) {
      this.discountError.set(err?.message || "No se pudo guardar el descuento.");
    } finally {
      this.discountSaving.set(false);
    }
  }

  clearOrderDiscount(order: Order) {
    this.discountDraft.set("0");
    void this.saveOrderDiscount(order);
  }

  shippingFeeDraftValue(): number {
    const parsed = this.parseMoneyInput(this.shippingFeeDraft());
    return parsed === null ? 0 : Number(Math.max(0, parsed).toFixed(2));
  }

  shippingFeeTotalPreview(order: Order | null): number {
    const subtotal = this.orderSubtotalClienta();
    const discount = this.orderDiscountAmount(order);
    return Number(Math.max(0, subtotal - discount + this.shippingFeeDraftValue()).toFixed(2));
  }

  openShippingFeeModal() {
    const order = this.order();
    if (!order || this.isOrderClosed(order)) return;
    this.closeProductsMenu();
    const shippingFee = this.orderShippingFee(order);
    this.shippingFeeDraft.set(shippingFee > 0 ? String(shippingFee) : "");
    this.shippingFeeError.set(null);
    this.shippingFeeModalOpen.set(true);
  }

  closeShippingFeeModal() {
    if (this.shippingFeeSaving()) return;
    this.shippingFeeModalOpen.set(false);
    this.shippingFeeError.set(null);
  }

  async saveOrderShippingFee(order: Order) {
    if (this.shippingFeeSaving()) return;
    const parsed = this.parseMoneyInput(this.shippingFeeDraft());
    if (parsed === null || parsed < 0) {
      this.shippingFeeError.set("Ingresa un cargo válido.");
      return;
    }
    const shippingFee = Number(parsed.toFixed(2));
    const previous = this.orderShippingFee(order);
    if (shippingFee === previous) {
      this.closeShippingFeeModal();
      return;
    }

    this.shippingFeeSaving.set(true);
    this.shippingFeeError.set(null);
    try {
      await this.orders.setShippingFee(order.order_id, shippingFee);
      await this.orders.logEvent(
        order.order_id,
        "ORDER_SHIPPING_FEE_SET",
        shippingFee > 0
          ? `Cargo de paquetería aplicado: $${shippingFee.toFixed(2)}`
          : "Cargo de paquetería eliminado",
        { shipping_fee: shippingFee, previous_shipping_fee: previous },
      );
      this.shippingFeeModalOpen.set(false);
      this.showActionToast(
        shippingFee > 0
          ? `Cargo de paquetería aplicado: $${shippingFee.toFixed(2)}`
          : "Cargo de paquetería eliminado.",
      );
    } catch (error) {
      this.shippingFeeError.set(error instanceof Error ? error.message : "No se pudo guardar el cargo de paquetería.");
    } finally {
      this.shippingFeeSaving.set(false);
    }
  }

  clearOrderShippingFee(order: Order) {
    this.shippingFeeDraft.set("0");
    void this.saveOrderShippingFee(order);
  }

  paymentDiscountValue(order: Order | null): number {
    return this.orderDiscountAmount(order);
  }

  paymentTotalWithDiscount(order: Order | null): number {
    return this.orderTotalAfterDiscount(order);
  }

  paymentBalancePreview(order: Order | null): number {
    const total = this.paymentTotalWithDiscount(order);
    const paidParsed = this.parseMoneyInput(this.paymentAmount());
    const paid = (order?.totals?.paid_amount || 0) + (paidParsed === null ? 0 : Math.max(0, paidParsed));
    return Number(Math.max(0, total - paid).toFixed(2));
  }

  openPaymentModal() {
    const order = this.order();
    if (!order) return;
    const balance = Math.max(0, this.paymentTotalWithDiscount(order) - Number(order.totals?.paid_amount || 0));
    this.paymentAmount.set(balance > 0 ? String(balance) : "");
    this.paymentError.set(null);
    this.paymentModalOpen.set(true);
  }

  closePaymentModal() {
    this.paymentModalOpen.set(false);
    this.paymentError.set(null);
  }

  async confirmPayment(order: Order) {
    if (this.paymentSaving()) return;

    const rawAmount = this.paymentAmount().replace(/,/g, "").trim();
    const paidAmount = rawAmount === "" ? 0 : parseFloat(rawAmount);

    if (!Number.isFinite(paidAmount) || paidAmount < 0) {
      this.paymentError.set("Ingresa un monto válido.");
      return;
    }

    const financials = calculateOrderFinancials(order);
    const discountAmount = financials.discountAmount;
    const totalAmount = financials.netAmount;
    const cumulativePaid = Number((Number(order.totals?.paid_amount || 0) + paidAmount).toFixed(2));

    this.paymentSaving.set(true);
    this.paymentError.set(null);
    try {
      await this.orders.closeWithPayment(order.order_id, paidAmount, totalAmount, discountAmount);
      if (cumulativePaid >= totalAmount) {
        await this.followups.completePaymentReminderForOrder(order.order_id).catch(() => null);
      }
      await this.orders.logEvent(
        order.order_id,
        "PAYMENT_REGISTERED",
        `Cobro registrado. Pago: $${paidAmount}. Total: $${totalAmount}. Descuento: $${discountAmount}.`,
        { paid_amount: paidAmount, total_amount: totalAmount, discount_amount: discountAmount },
      );
      this.paymentModalOpen.set(false);
      this.showActionToast(
        cumulativePaid >= totalAmount
          ? "Cobro completo registrado. Falta validar entrega/conciliación si aplica."
          : cumulativePaid > 0
            ? `Pago parcial registrado. Saldo: $${Math.max(0, totalAmount - cumulativePaid).toFixed(2)}`
            : "Pedido marcado con pago pendiente.",
      );
    } catch (err: any) {
      this.paymentError.set(err?.message || "No se pudo registrar el pago.");
    } finally {
      this.paymentSaving.set(false);
    }
  }

  markFullyPaid(order: Order) {
    const total = this.paymentTotalWithDiscount(order);
    this.paymentAmount.set(String(Math.max(0, total - Number(order.totals?.paid_amount || 0))));
    this.confirmPayment(order);
  }

  collectionCustomer(order: Order | null): Customer | null {
    return order?.customer_id ? this.customers.getById(order.customer_id) : null;
  }

  collectionOrderTotal(order: Order | null): number {
    return calculateOrderFinancials(order || { items: [], totals: {} }).netAmount;
  }

  collectionOrderBalance(order: Order | null): number {
    return calculateOrderFinancials(order || { items: [], totals: {} }).balanceDue;
  }

  collectionPreviousDebt(order: Order | null): number {
    if (!order?.customer_id) return 0;
    return this.orders.list()
      .filter((row) => row.customer_id === order.customer_id && row.order_id !== order.order_id && !["cancelado", "devuelto"].includes(row.status))
      .reduce((sum, row) => sum + calculateOrderFinancials(row).balanceDue, 0);
  }

  collectionTotalDebt(order: Order | null): number {
    return this.collectionOrderBalance(order) + this.collectionPreviousDebt(order);
  }

  openCollectionReminder(order: Order, source: "sales_note" | "wa_sales_note"): void {
    if (this.collectionTotalDebt(order) <= 0) return;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    this.collectionSheetOrder.set(order);
    this.collectionSheetSource.set(source);
    this.collectionReminderDate.set(tomorrow.toISOString().slice(0, 10));
    this.collectionReminderNote.set("");
    this.collectionSheetOpen.set(true);
  }

  closeCollectionSheet(): void {
    this.collectionSheetOpen.set(false);
    this.collectionSheetOrder.set(null);
    this.collectionReminderNote.set("");
  }

  collectionChargeNow(): void {
    this.closeCollectionSheet();
    this.openPaymentModal();
  }

  async collectionLeavePending(): Promise<void> {
    const order = this.collectionSheetOrder();
    if (!order || this.collectionReminderSaving()) return;
    await this.saveCollectionDecision(order, "pending", new Date().toISOString().slice(0, 10));
  }

  async collectionMarkPaid(): Promise<void> {
    const order = this.collectionSheetOrder();
    if (!order || this.collectionReminderSaving()) return;
    this.collectionReminderSaving.set(true);
    try {
      await this.orders.updateCollectionState(order.order_id, {
        collection_status: "paid",
        collection_reminder_at: null,
        collection_note: this.collectionReminderNote() || "Cobro marcado como resuelto al generar nota.",
      });
      await this.followups.completePaymentReminderForOrder(order.order_id).catch(() => null);
      this.showActionToast("Cobro marcado como resuelto.");
      this.closeCollectionSheet();
    } finally {
      this.collectionReminderSaving.set(false);
    }
  }

  async collectionRemindLater(): Promise<void> {
    const order = this.collectionSheetOrder();
    if (!order || this.collectionReminderSaving()) return;
    const dueAt = this.collectionReminderDate() || new Date().toISOString().slice(0, 10);
    await this.saveCollectionDecision(order, "remind_later", dueAt);
  }

  private async saveCollectionDecision(order: Order, status: "pending" | "remind_later", dueAt: string): Promise<void> {
    this.collectionReminderSaving.set(true);
    try {
      const amountDue = this.collectionOrderBalance(order) > 0 ? this.collectionOrderBalance(order) : this.collectionTotalDebt(order);
      await this.orders.updateCollectionState(order.order_id, {
        collection_status: status,
        collection_reminder_at: dueAt,
        collection_note: this.collectionReminderNote() || null,
      });
      if (amountDue > 0) {
        await this.followups.createPaymentReminder({
          businessId: order.business_id,
          customerId: order.customer_id,
          orderId: order.order_id,
          amountDue,
          dueAt,
          note: this.collectionReminderNote() || null,
          source: this.collectionSheetSource(),
        });
      }
      this.showActionToast(status === "pending" ? "Cobro dejado pendiente." : "Recordatorio de cobro creado.");
      this.closeCollectionSheet();
    } finally {
      this.collectionReminderSaving.set(false);
    }
  }

  waProgressStepIcon(step: WaProgressStep): string {
    if (step.state === "failed") return "error";
    if (step.state === "done") return "check_circle";
    if (step.state === "active") return "sync";
    return "radio_button_unchecked";
  }

  waProgressConnectorDone(index: number): boolean {
    const steps = this.waProgressSteps();
    const next = steps[index + 1];
    return !!next && next.state !== "pending";
  }

  private createInitialWaProgressSteps(): WaProgressStep[] {
    return [
      { id: "prepare", label: "Preparando mensaje", state: "pending", detail: null },
      { id: "free", label: "Mensaje libre", state: "pending", detail: null },
      { id: "template", label: "Plantilla", state: "pending", detail: null },
    ];
  }

  private resetWaProgress(): void {
    this.setWaProgressRunState("idle");
    this.waProgressSteps.set(this.createInitialWaProgressSteps());
  }

  private beginWaProgress(): void {
    this.setWaProgressRunState("running");
    this.waProgressSteps.set(this.createInitialWaProgressSteps());
    this.setWaProgressStep("prepare", "active", "Preparando nota de venta.");
  }

  private setWaProgressRunState(state: WaProgressRunState, autoHideMs = 0): void {
    if (this.waProgressTimer) {
      clearTimeout(this.waProgressTimer);
      this.waProgressTimer = null;
    }

    this.waProgressState.set(state);

    if (state === "success" && autoHideMs > 0) {
      this.waProgressTimer = setTimeout(() => {
        this.waProgressState.set("idle");
        this.waProgressSteps.set(this.createInitialWaProgressSteps());
        this.waProgressTimer = null;
      }, autoHideMs);
    }
  }

  private setWaProgressStep(stepId: WaProgressStepId, state: WaProgressStepState, detail?: string | null): void {
    this.waProgressSteps.update((steps) =>
      steps.map((step) => {
        if (step.id !== stepId) return step;
        if (detail === undefined) return { ...step, state };
        return { ...step, state, detail };
      }),
    );
  }

  private getWaProgressStepState(stepId: WaProgressStepId): WaProgressStepState | null {
    const step = this.waProgressSteps().find((candidate) => candidate.id === stepId);
    return step?.state || null;
  }

  private markCurrentWaProgressFailed(detail: string): void {
    const steps = this.waProgressSteps();
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].state === "active") {
        this.setWaProgressStep(steps[i].id, "failed", detail);
        this.setWaProgressRunState("error");
        return;
      }
    }
    this.setWaProgressStep("prepare", "failed", detail);
    this.setWaProgressRunState("error");
  }

  async sendSalesNoteWa(order: Order): Promise<void> {
    if (this.sendingWaNote()) return;
    this.resetWaProgress();
    const customerId = order.customer_id;
    if (!customerId) {
      this.waNoteSent.set({ ok: false, msg: "El pedido no tiene clienta asignada." });
      return;
    }

    const customer = this.customers.getById(customerId);
    const whatsappRaw = String(customer?.whatsapp || "").trim();
    const whatsappDigits = this.normalizeWhatsappDigits(whatsappRaw);
    if (!whatsappDigits) {
      this.waNoteSent.set({ ok: false, msg: "La clienta no tiene WhatsApp configurado." });
      return;
    }
    if (whatsappDigits.length < 10) {
      this.waNoteSent.set({ ok: false, msg: "El WhatsApp de la clienta parece incompleto. Revísalo en Clientas." });
      return;
    }
    const rows = this.salesNoteRows(order);
    const subtotal = rows.reduce((s, r) => s + r.lineTotal, 0);
    const discountAmount = Math.min(subtotal, this.orderDiscountAmount(order));
    const shippingFee = this.orderShippingFee(order);
    const computedTotal = Math.max(0, subtotal - discountAmount + shippingFee);
    const totalAmount = rows.length > 0 ? computedTotal : Number(order.totals?.total_amount ?? 0);
    const balanceDue = this.salesNoteBalanceDue(order, totalAmount);
    const lastInboundCustomerMessageAt = this.resolveLastInboundCustomerMessageAt(order);
    const waOrderItems = rows.map((r) => ({
      title: r.item.title || "Producto",
      quantity: Math.max(0, Math.trunc(Number(r.qty || 0))),
    }));
    const itemCount = waOrderItems.reduce((sum, item) => sum + item.quantity, 0);
    const pollSeq = ++this.waStatusPollSeq;

    this.sendingWaNote.set(true);
    if (this.waNoteTimer) {
      clearTimeout(this.waNoteTimer);
      this.waNoteTimer = null;
    }
    this.waNoteSent.set(null);
    this.beginWaProgress();
    try {
      // Generamos la imagen en el frontend; si falla enviamos solo payload minimo.
      let notaImageBase64: string | undefined;
      let imageReady = false;
      try {
        await this.withTimeout(
          this.ensureSalesNoteImageSourcesReady(),
          12000,
          "Tiempo de espera al preparar imágenes.",
        );
        const pngBlob = await this.withTimeout(
          this.buildSalesNoteImage(order, rows),
          45000,
          "Tiempo de espera al generar la nota.",
        );
        notaImageBase64 = await this.blobToJpegBase64(pngBlob, 0.88);
        imageReady = true;
      } catch {
        // No bloqueamos el envio si no se pudo crear la imagen local.
        imageReady = false;
      }

      this.setWaProgressStep(
        "prepare",
        "done",
        imageReady ? "Nota lista para envio." : "Continuando sin imagen local.",
      );
      this.setWaProgressStep("free", "active", "Intentando mensaje libre.");

      const payload: Record<string, unknown> = {
        customer_id: customerId,
        itemCount,
        item_count: itemCount,
        lastInboundCustomerMessageAt,
        last_inbound_customer_message_at: lastInboundCustomerMessageAt,
        ...(notaImageBase64 ? { nota_image_base64: notaImageBase64 } : {}),
        order: {
          order_id: order.order_id,
          created_at: order.created_at || new Date().toISOString(),
          totals: {
            total_amount: totalAmount,
            balance_due: balanceDue,
            discount_amount: discountAmount,
            shipping_fee: shippingFee,
          },
          items: waOrderItems,
        },
      };

      const response = await this.withTimeout(
        lastValueFrom(this.api.post<Record<string, unknown>>("/api/wa/send-sales-note", payload)),
        30000,
        "No se pudo conectar, intenta de nuevo",
      );
      this.assertWaSendAccepted(response);
      const sendResult = response as Record<string, unknown>;
      const statusQueryPath = this.resolveWaStatusQueryPath(sendResult);
      const attemptId = this.resolveWaAttemptId(sendResult);
      const immediateMsg = this.resolveWaAcceptedMessage(sendResult);
      const deliveryMode = String(sendResult["delivery_mode"] || "").trim().toLowerCase();
      const fallbackToTemplate = sendResult["fallback_to_template"] === true;
      const pendingUserReply = sendResult["pending_user_reply"] === true;

      if (deliveryMode === "template") {
        if (fallbackToTemplate) {
          this.setWaProgressStep("free", "failed", "Mensaje libre fuera de ventana de 24h.");
        } else {
          this.setWaProgressStep("free", "done", "Se envio con plantilla.");
        }
        this.setWaProgressStep(
          "template",
          "done",
          pendingUserReply ? "Plantilla enviada. En espera de respuesta de la clienta." : "Plantilla enviada.",
        );
        this.setWaProgressRunState("success", 7000);
      } else {
        this.setWaProgressStep("free", "done", "Mensaje aceptado por WhatsApp.");
        this.setWaProgressStep("template", "pending", "Se usara plantilla solo si falla el mensaje libre.");
      }

      this.logWaSendSupport({
        customerId,
        orderId: order.order_id,
        status: 200,
        reason: String(sendResult["delivery_mode"] || "accepted_by_meta"),
        attemptId,
      });
      this.setWaNoteStatus(true, immediateMsg, statusQueryPath ? 0 : 7000);
      this.showActionToast(immediateMsg);
      await this.orders.markSalesNoteGenerated(order.order_id).catch(() => null);
      if (statusQueryPath) {
        void this.pollWaDeliveryStatus(statusQueryPath, pollSeq, customerId, order.order_id, attemptId);
      } else if (deliveryMode !== "template") {
        this.setWaProgressStep("template", "done", "No fue necesario usar plantilla.");
        this.setWaProgressRunState("success", 7000);
      }
    } catch (error: unknown) {
      const mapped = await this.mapWaSendError(error, customerId, order.order_id);
      this.markCurrentWaProgressFailed(mapped.message);
      this.setWaNoteStatus(false, "No enviado", 7000);
      this.showActionToast("No enviado");
    } finally {
      this.sendingWaNote.set(false);
    }
  }

  private resolveWaStatusQueryPath(payload: Record<string, unknown>): string | null {
    const raw = typeof payload["status_query_path"] === "string" ? payload["status_query_path"].trim() : "";
    return raw || null;
  }

  private resolveWaAttemptId(payload: Record<string, unknown>): string | null {
    const raw = typeof payload["attempt_id"] === "string" ? payload["attempt_id"].trim() : "";
    return raw || null;
  }

  private resolveWaAcceptedMessage(payload: Record<string, unknown>): string {
    const deliveryMode = String(payload["delivery_mode"] || "").trim().toLowerCase();
    const pendingUserReply = payload["pending_user_reply"] === true;
    const fallbackToTemplate = payload["fallback_to_template"] === true;
    if (deliveryMode === "template" && fallbackToTemplate) {
      return "Reenganche enviado";
    }
    if (deliveryMode === "template" && pendingUserReply) {
      return "Esperando respuesta";
    }
    return "Validando entrega";
  }

  private setWaNoteStatus(ok: boolean, msg: string, autoClearMs = 0): void {
    if (this.waNoteTimer) {
      clearTimeout(this.waNoteTimer);
      this.waNoteTimer = null;
    }
    this.waNoteSent.set({ ok, msg });
    if (autoClearMs > 0) {
      this.waNoteTimer = setTimeout(() => {
        this.waNoteSent.set(null);
        this.waNoteTimer = null;
      }, autoClearMs);
    }
  }

  private async pollWaDeliveryStatus(
    statusQueryPath: string,
    pollSeq: number,
    customerId: string,
    orderId: string,
    attemptId: string | null,
  ): Promise<void> {
    const maxAttempts = 15;
    const intervalMs = 2500;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (pollSeq !== this.waStatusPollSeq) return;
      try {
        const statusResponse = await lastValueFrom(this.api.get<Record<string, unknown>>(statusQueryPath));
        const status = String(statusResponse?.["status"] || "").trim().toLowerCase();
        if (status === "delivered") {
          if (this.getWaProgressStepState("template") === "done" || this.getWaProgressStepState("template") === "active") {
            this.setWaProgressStep("template", "done", "Plantilla enviada. En espera de respuesta de la clienta.");
          } else {
            this.setWaProgressStep("template", "done", "No fue necesario usar plantilla.");
          }
          this.setWaProgressRunState("success", 7000);
          this.logWaSendSupport({ customerId, orderId, status: 200, reason: "delivered" });
          this.setWaNoteStatus(true, "Entregado", 7000);
          this.showActionToast("Entregado");
          return;
        }
        if (status === "read") {
          if (this.getWaProgressStepState("template") === "done" || this.getWaProgressStepState("template") === "active") {
            this.setWaProgressStep("template", "done", "Plantilla enviada. En espera de respuesta de la clienta.");
          } else {
            this.setWaProgressStep("template", "done", "No fue necesario usar plantilla.");
          }
          this.setWaProgressRunState("success", 7000);
          this.logWaSendSupport({ customerId, orderId, status: 200, reason: "read" });
          this.setWaNoteStatus(true, "Leido", 7000);
          this.showActionToast("Leido");
          return;
        }
        if (status === "failed") {
          const details = this.extractWaSendMessage(statusResponse);
          const windowClosedFailure = this.isWaWindowClosedStatusFailure(statusResponse);
          if (windowClosedFailure && attemptId) {
            this.setWaProgressStep("free", "failed", "Mensaje libre fuera de ventana de 24h.");
            this.setWaProgressStep("template", "active", "Intentando plantilla de reenganche.");
            const attemptInfo = await this.fetchWaSendAttempt(attemptId);
            const retryState = this.resolveAttemptRetryState(attemptInfo);
            if (retryState === "sent") {
              this.setWaProgressStep("template", "done", "Plantilla enviada. En espera de respuesta de la clienta.");
              this.setWaProgressRunState("success", 7000);
              this.logWaSendSupport({
                customerId,
                orderId,
                status: 200,
                reason: "template_retry_sent",
                attemptId,
              });
              this.setWaNoteStatus(true, "Esperando respuesta", 7000);
              this.showActionToast("Esperando respuesta");
              return;
            }
            if (retryState === "in_progress") {
              await this.sleep(intervalMs);
              continue;
            }
            if (retryState === "failed") {
              this.setWaProgressStep("template", "failed", "La plantilla no pudo enviarse.");
              this.setWaProgressRunState("error");
            }
          }

          this.setWaProgressStep("free", "failed", details || "WhatsApp reporto error de envio.");
          this.setWaProgressRunState("error");
          this.logWaSendSupport({
            customerId,
            orderId,
            status: 500,
            reason: details || "failed",
            attemptId,
          });
          this.setWaNoteStatus(false, "No enviado", 7000);
          this.showActionToast("No enviado");
          return;
        }
        // "sent" or unknown: seguimos esperando callback real.
      } catch (error: unknown) {
        const http = this.httpErrorInfo(error);
        const notFoundPending = http.status === 404 && http.body?.["found"] === false;
        if (!notFoundPending) {
          this.setWaProgressStep("free", "failed", "No se pudo validar el estado del envio.");
          this.setWaProgressRunState("error");
          this.logWaSendSupport({
            customerId,
            orderId,
            status: http.status,
            reason: "status_check_error",
          });
          return;
        }
      }
      await this.sleep(intervalMs);
    }
  }

  private isWaWindowClosedStatusFailure(payload: Record<string, unknown>): boolean {
    const errorValue =
      payload && typeof payload["error"] === "object" && payload["error"] !== null
        ? (payload["error"] as Record<string, unknown>)
        : null;
    const code = Number(errorValue?.["code"]);
    if (Number.isFinite(code) && code === 131047) return true;

    const details = String(errorValue?.["details"] || "").toLowerCase();
    if (!details) return false;
    return details.includes("24 hours") || details.includes("24h") || details.includes("re-engagement");
  }

  private async fetchWaSendAttempt(attemptId: string): Promise<Record<string, unknown> | null> {
    const safeAttemptId = String(attemptId || "").trim();
    if (!safeAttemptId) return null;
    try {
      const response = await lastValueFrom(
        this.api.get<Record<string, unknown>>(`/api/wa/send-attempts/${encodeURIComponent(safeAttemptId)}`),
      );
      if (!response || typeof response !== "object") return null;
      const attempt =
        response["attempt"] && typeof response["attempt"] === "object"
          ? (response["attempt"] as Record<string, unknown>)
          : null;
      return attempt;
    } catch {
      return null;
    }
  }

  private resolveAttemptRetryState(attempt: Record<string, unknown> | null): "in_progress" | "sent" | "failed" | null {
    if (!attempt) return null;
    const retryObj =
      attempt["autoTemplateRetry"] && typeof attempt["autoTemplateRetry"] === "object"
        ? (attempt["autoTemplateRetry"] as Record<string, unknown>)
        : null;
    const state = String(retryObj?.["state"] || "").trim().toLowerCase();
    if (state === "in_progress" || state === "sent" || state === "failed") {
      return state;
    }
    return null;
  }

  private normalizeWhatsappDigits(value: string): string {
    return String(value || "").replace(/\D/g, "");
  }

  private resolveLastInboundCustomerMessageAt(order: Order): string {
    const fromEvents = this.findLastInboundCustomerMessageAtFromEvents();
    if (fromEvents) return fromEvents;
    return this.coerceIsoDate(order.last_event_at) || this.coerceIsoDate(order.updated_at) || new Date().toISOString();
  }

  private findLastInboundCustomerMessageAtFromEvents(): string | null {
    let latestAt: string | null = null;
    let latestTs = -1;

    for (const event of this.events()) {
      const isInboundEvent = this.looksLikeInboundCustomerWaEvent(event);
      const meta = (event.meta && typeof event.meta === "object") ? (event.meta as Record<string, unknown>) : null;
      const candidates = [
        meta?.["lastInboundCustomerMessageAt"],
        meta?.["last_inbound_customer_message_at"],
        meta?.["inboundAt"],
        meta?.["inbound_at"],
        meta?.["customerMessageAt"],
        meta?.["customer_message_at"],
        isInboundEvent ? event.createdAt : null,
      ];

      for (const candidate of candidates) {
        const iso = this.coerceIsoDate(candidate);
        if (!iso) continue;
        const ts = Date.parse(iso);
        if (!Number.isFinite(ts)) continue;
        if (ts > latestTs) {
          latestTs = ts;
          latestAt = iso;
        }
      }
    }

    return latestAt;
  }

  private looksLikeInboundCustomerWaEvent(event: OrderEvent): boolean {
    const type = String(event.type || "").toLowerCase();
    const message = String(event.message || "").toLowerCase();
    if (type.includes("wa_inbound") || type.includes("whatsapp_inbound")) return true;
    if (type.includes("customer_message") && type.includes("inbound")) return true;
    if (message.includes("mensaje entrante") && message.includes("whatsapp")) return true;
    return false;
  }

  private coerceIsoDate(value: unknown): string | null {
    if (!value) return null;
    if (typeof value === "string") {
      const iso = value.trim();
      if (!iso) return null;
      const parsed = Date.parse(iso);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    }
    if (value instanceof Date) {
      const parsed = value.getTime();
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    }
    if (typeof value === "number") {
      return Number.isFinite(value) ? new Date(value).toISOString() : null;
    }
    return null;
  }

  private assertWaSendAccepted(response: unknown): void {
    if (!response || typeof response !== "object") {
      throw new Error("Respuesta invalida del servicio de WhatsApp.");
    }
    const payload = response as Record<string, unknown>;
    const status = String(payload["status"] || "").trim().toLowerCase();
    const sent = payload["sent"] === true;
    const ok = payload["ok"] === true;
    const explicitFailure =
      payload["ok"] === false ||
      payload["sent"] === false ||
      payload["queued"] === false ||
      status === "error" ||
      status === "failed";
    if (explicitFailure) {
      throw new Error(this.extractWaSendMessage(payload) || "No se pudo enviar la nota por WhatsApp.");
    }
    if (!sent && !ok) {
      throw new Error(this.extractWaSendMessage(payload) || "El servicio no confirmo el envio de la nota.");
    }
  }

  private extractWaSendMessage(payload: Record<string, unknown>): string | null {
    const candidates = [payload["message"], payload["error"], payload["detail"], payload["reason"], payload["statusText"]];
    for (const candidate of candidates) {
      if (typeof candidate !== "string") continue;
      const message = candidate.trim();
      if (message) return message;
    }
    return null;
  }

  /** UserAdminApiService envuelve los errores HTTP en ApiError (status/body ya extraídos
   * del JSON del backend); esto los normaliza junto con el HttpErrorResponse crudo, por
   * si el error viene de una llamada que no pasa por ese servicio. */
  private httpErrorInfo(error: unknown): { status: number | null; body: Record<string, unknown> | null } {
    if (error instanceof ApiError) {
      return { status: error.status, body: error.body && typeof error.body === "object" ? (error.body as Record<string, unknown>) : null };
    }
    if (error instanceof HttpErrorResponse) {
      return { status: error.status, body: error.error && typeof error.error === "object" ? (error.error as Record<string, unknown>) : null };
    }
    return { status: null, body: null };
  }

  private async mapWaSendError(
    error: unknown,
    customerId: string,
    orderId: string,
  ): Promise<{ message: string; isNetwork: boolean }> {
    const http = this.httpErrorInfo(error);
    const status = http.status;
    const payload = http.body;
    const reason =
      (typeof payload?.["reason"] === "string" ? payload["reason"] : null) ||
      (typeof payload?.["code"] === "string" ? payload["code"] : null) ||
      null;
    const attemptId =
      typeof payload?.["attempt_id"] === "string" ? String(payload["attempt_id"]).trim() : null;
    const backendMessage = this.extractWaSendMessage(payload || {});

    this.logWaSendSupport({
      customerId,
      orderId,
      status,
      reason,
      attemptId,
    });

    if (status === 401) {
      await this.auth.logout().catch(() => null);
      await this.router.navigateByUrl("/login?reason=UNAUTHENTICATED").catch(() => null);
      return { message: "Tu sesión expiró. Inicia sesión de nuevo.", isNetwork: false };
    }
    if (status === 400) {
      return { message: backendMessage || "Solicitud inválida. Revisa los datos de la nota.", isNetwork: false };
    }
    if (status === 422) {
      return { message: this.mapWaBusinessReason(reason, backendMessage), isNetwork: false };
    }
    if (status === 409) {
      return { message: this.mapWaBusinessReason(reason, backendMessage), isNetwork: false };
    }
    if (status !== null && status >= 500) {
      return { message: "Error interno al enviar la nota. Intenta de nuevo.", isNetwork: false };
    }
    if (status === 0 || /conectar|timeout|tiempo de espera/i.test(String((error as any)?.message || ""))) {
      return { message: "No se pudo conectar, intenta de nuevo", isNetwork: true };
    }

    const fallback = backendMessage || (typeof (error as any)?.message === "string" ? (error as any).message : "");
    return { message: fallback || "No se pudo enviar la nota por WhatsApp.", isNetwork: false };
  }

  private mapWaBusinessReason(reason: string | null, backendMessage: string | null): string {
    const normalized = String(reason || "").trim().toLowerCase();
    if (normalized === "no_phone") return "La clienta no tiene WhatsApp registrado.";
    if (normalized === "customer_not_found") return "No se encontró la clienta.";
    if (normalized === "opted_out") return "La clienta no tiene notificaciones activadas.";
    if (normalized === "window_closed_template_required" || normalized === "window_closed") {
      return "La ventana de 24 horas está cerrada. Debes usar una plantilla.";
    }
    return backendMessage || "No se pudo enviar la nota por WhatsApp.";
  }

  private logWaSendSupport(input: {
    customerId: string;
    orderId: string;
    status: number | null;
    reason: string | null;
    attemptId?: string | null;
  }): void {
    console.info("[WA_NOTE_SEND]", {
      customer_id: input.customerId,
      order_id: input.orderId,
      status: input.status,
      reason: input.reason,
      attempt_id: input.attemptId || null,
    });
  }

  /**
   * Convierte un PNG Blob al string base64 de un JPEG (sin el prefijo data URL).
   * El JPEG reducido es ideal para enviar en payloads HTTP.
   */
  private blobToJpegBase64(pngBlob: Blob, quality = 0.88): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(pngBlob);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const canvas = document.createElement("canvas");
        canvas.width  = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) { reject(new Error("No canvas context")); return; }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve(dataUrl.split(",")[1] ?? "");
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("Failed to load PNG blob"));
      };
      img.src = objectUrl;
    });
  }

  // ─────────────────────────────────────────────────────────────────────────

  private dispatchOverrideItems(order: Order): OrderItem[] {
    const packedMap = this.packedQtyByItem(order);
    return this.confirmedItems(order).filter((item) => {
      if ((packedMap.get(item.item_id) || 0) <= 0) return false;
      if (this.isSupplierManagedItem(item) && !this.isSupplierItemReceived(order, item)) return true;
      if (item.source === "inventario" && this.hasInsufficientStock(item)) return true;
      return false;
    });
  }

  private async registerDispatchOverrideWarning(order: Order, overrideItems: OrderItem[]) {
    if (overrideItems.length === 0) return;
    const listed = overrideItems.slice(0, 3).map((item) => item.title).join(", ");
    const extra = overrideItems.length > 3 ? ` +${overrideItems.length - 3} más` : "";
    const reason = `Salida con pendientes para ${overrideItems.length} item(s): ${listed}${extra}.`;

    await this.createIncidentAndRefresh(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: null,
      type: "DISPATCH_OVERRIDE",
      title: "Salida con pendientes",
      severity: "medium",
      reason,
      evidenceUrls: [],
      createdBy: "admin",
    });
    await this.orders.logEvent(order.order_id, "DISPATCH_OVERRIDE", "Termino de empaque con pendientes", {
      items: overrideItems.map((item) => item.item_id),
      qty: overrideItems.length,
      reason,
    });
    this.showActionToast(`Aviso: ${overrideItems.length} item(s) saldran con pendientes.`);
  }

  async dispatchOrder(order: Order) {
    if (this.actionSaving()) return;
    if (!this.canDispatch(order)) {
      await this.createIncidentAndRefresh(order.order_id, {
        orderId: order.order_id,
        packageId: null,
        itemId: null,
        type: "DISPATCH_BLOCKED",
        title: "Bloqueo de salida",
        severity: "high",
        reason: "Existen cajas abiertas, cajas vacias o productos sin empacar.",
        evidenceUrls: [],
        createdBy: "admin",
      });
      await this.orders.logEvent(order.order_id, "DISPATCH_BLOCKED", "Salida bloqueada por precondiciones", {});
      this.actionError.set("No se puede terminar empaque/preparar salida: hay cajas abiertas, cajas vacias o productos sin empacar.");
      return;
    }
    const overrideItems = this.dispatchOverrideItems(order);
    if (overrideItems.length > 0) {
      this.actionError.set(`Aviso: terminaras empaque con pendientes para ${overrideItems.length} item(s). Se registrara incidencia.`);
    }
    this.actionSaving.set(true);
    try {
      if (overrideItems.length > 0) {
        await this.registerDispatchOverrideWarning(order, overrideItems).catch((error) => {
          console.warn("[pedido-detalle] No se pudo registrar aviso de pendientes", { orderId: order.order_id, error });
        });
      }
      const packagesCount = this.closedPackagesCount(order);
      await this.orders.markReadyForRoute(order.order_id, packagesCount);
      await this.orders.logEvent(order.order_id, "DISPATCH_READY", "Pedido listo para ruta", {
        packages_count: packagesCount,
      });
      if (overrideItems.length <= 0) this.actionError.set(null);
      this.closeActionModal();
      const latest = this.orders.getById(order.order_id) || order;
      await this.openReadyForRouteSheet(latest);
    } catch (error: any) {
      this.actionError.set(error?.message || "No se pudo terminar el empaquetado.");
    } finally {
      this.actionSaving.set(false);
    }
  }

  async openReadyForRouteSheet(order: Order) {
    this.readyForRouteSheetOpen.set(true);
    this.readyForRouteLoading.set(true);
    this.readyForRouteRun.set(null);
    this.readyForRouteError.set(null);
    try {
      const allRuns = await this.routeRuns.listRuns();
      const now = new Date();
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      const end = new Date(now);
      end.setHours(23, 59, 59, 999);
      const run = allRuns
        .filter((row) =>
          row.route_id === order.route_id
          && (row.status === "draft" || row.status === "scheduled")
          && new Date(row.scheduled_at).getTime() >= start.getTime()
          && new Date(row.scheduled_at).getTime() <= end.getTime(),
        )
        .sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1))[0] || null;
      this.readyForRouteRun.set(run);
    } catch (error: any) {
      this.readyForRouteError.set(error?.message || "No se pudo consultar salidas.");
    } finally {
      this.readyForRouteLoading.set(false);
    }
  }

  closeReadyForRouteSheet() {
    this.readyForRouteSheetOpen.set(false);
    this.readyForRouteError.set(null);
    this.readyForRouteRun.set(null);
  }

  async requestDispatchFromSheet(order: Order) {
    const actor = this.currentRunActor();
    if (!actor) return;
    this.readyForRouteLoading.set(true);
    this.readyForRouteError.set(null);
    try {
      await this.routeRuns.requestDispatch(order.order_id, actor);
      await this.orders.logEvent(order.order_id, "dispatch_requested", "Solicitud de salida enviada", {});
      this.showActionToast("Solicitud de salida enviada.");
      this.closeReadyForRouteSheet();
    } catch (error: any) {
      this.readyForRouteError.set(error?.message || "No se pudo solicitar salida.");
    } finally {
      this.readyForRouteLoading.set(false);
    }
  }

  async acceptDispatchFromSheet(order: Order) {
    const actor = this.currentRunActor();
    if (!actor) return;
    this.readyForRouteLoading.set(true);
    this.readyForRouteError.set(null);
    try {
      const runId = await this.routeRuns.acceptDispatchRequest({
        order: this.toDispatchOrder(order),
        routeName: this.routeName(order),
        customerName: this.customerName(order),
        actor,
      });
      await this.orders.logEvent(order.order_id, "dispatch_accepted", "Pedido agregado a salida", { runId });
      this.showActionToast("Pedido agregado a salida.");
      this.closeReadyForRouteSheet();
      await this.router.navigateByUrl(`/main/salidas/${runId}`);
    } catch (error: any) {
      this.readyForRouteError.set(error?.message || "No se pudo agregar a salida.");
    } finally {
      this.readyForRouteLoading.set(false);
    }
  }

  goToSalidas(order: Order) {
    const route = order.route_id || "sin_ruta";
    this.router.navigateByUrl(`/main/salidas?route=${encodeURIComponent(route)}`);
  }

  private toDispatchOrder(order: Order): DispatchOrderRow {
    return {
      order_id: order.order_id,
      business_id: order.business_id || "bm",
      customer_id: order.customer_id,
      route_id: order.route_id,
      status: order.status,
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
        total_amount: Number(order.totals?.total_amount ?? this.orderTotalAfterDiscount(order)),
        paid_amount: Number(order.totals?.paid_amount ?? 0),
        balance_due: Number(order.totals?.balance_due ?? this.orderBalanceDue(order)),
      },
      updated_at: order.updated_at,
    };
  }

  private currentRunActor(): { uid: string; name: string } | null {
    const user = this.authz.currentUserSig();
    if (!user) {
      this.readyForRouteError.set("No hay usuario activo.");
      return null;
    }
    return {
      uid: user.uid,
      name: user.displayName || user.email || "Usuario",
    };
  }

  async requestLateChange(order: Order) {
    await this.createIncidentAndRefresh(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: null,
      type: "LATE_CHANGE",
      title: "Cambio tardío",
      severity: "medium",
      reason: "Solicitud de cambio tardío en ruta.",
      evidenceUrls: [],
      createdBy: "admin",
    });
    await this.orders.logEvent(order.order_id, "LATE_CHANGE_REQUESTED", "Cambio tardío solicitado", {});
    this.lateChangeApproved.set(true);
  }

  async createSupplierRequest(order: Order) {
    const confirmed = this.confirmedItems(order);
    if (confirmed.length === 0) {
      this.actionError.set("No hay items confirmados para solicitar.");
      return;
    }
    const missingSupplier = this.missingSupplierCount(order);
    if (missingSupplier > 0) {
      this.actionError.set(`Falta proveedor en catálogo para ${missingSupplier} items.`);
      return;
    }
    if (this.actionSaving()) return;
    this.actionSaving.set(true);
    const eta = this.supplierEta().trim() || null;
    const grouped = new Map<string, OrderItem[]>();
    for (const item of confirmed) {
      const supplierId = item.supplier_id as string;
      const list = grouped.get(supplierId) || [];
      list.push(item);
      grouped.set(supplierId, list);
    }
    const groups = Array.from(grouped.entries()).map(([supplierId, items]) => ({
      supplierId,
      supplierName: this.supplierNameById(supplierId),
      eta,
      items: items.map((item) => ({
        orderItemId: item.item_id,
        productId: item.product_id || null,
        qty: item.quantity,
        variant: item.variant || null,
        color: item.color || null,
      })),
    }));
    try {
      await this.orders.createSupplierOrders(order.order_id, groups, "admin");
      await this.orders.logEvent(order.order_id, "PROCUREMENT_CREATED", "Solicitudes creadas", {
        supplierOrderCount: groups.length,
        eta,
      });
      await this.refreshEvents();
      this.actionError.set(null);
      this.closeActionModal();
    } finally {
      this.actionSaving.set(false);
    }
  }

  async markInTransit(order: Order) {
    const eta = this.supplierEta().trim() || null;
    const supplierOrders = await this.orders.listSupplierOrders(order.order_id).catch(() => []);
    const hasSupplierOrders = supplierOrders.length > 0;
    const hasConfirmedSupplierItems = this.confirmedItems(order).some((item) => item.supplier_id);
    if (!hasSupplierOrders && !hasConfirmedSupplierItems) {
      this.actionError.set("No hay solicitudes a proveedor ni items confirmados con proveedor.");
      return;
    }
    if (this.actionSaving()) return;
    this.actionSaving.set(true);
    try {
      await this.supplierOperations.upsertFromConfirmedOrder(order, this.customerName(order));
      const pendingOps = this.supplierOperations
        .rows()
        .filter(
          (row) =>
            row.order_id === order.order_id
            && row.reserved_for_order_id === order.order_id
            && (row.status === "por_levantar" || row.status === "levantado"),
        );

      if (pendingOps.length === 0) {
        this.actionError.set("No hay lineas pendientes para marcar en transito.");
        return;
      }

      await Promise.all(
        pendingOps.map((row) =>
          this.supplierOperations.updateLineState(row.op_id, "en_camino", undefined, { reload: false }),
        ),
      );
      await this.supplierOperations.loadFromFirestore();
      await this.orders.syncDerivedStatus(order.order_id);
      await this.orders.logEvent(order.order_id, "MARKED_INBOUND", "Pedido marcado en tránsito", {
        eta,
        updatedSupplierOps: pendingOps.length,
      });
      await this.refreshEvents();
      this.actionError.set(null);
      this.closeActionModal();
    } finally {
      this.actionSaving.set(false);
    }
  }

  openTransitConfirm() {
    this.transitConfirmOpen.set(true);
  }

  closeTransitConfirm() {
    this.transitConfirmOpen.set(false);
  }

  supplierTransitCandidatesCount(order: Order): number {
    return this.confirmedItems(order).filter((item) => {
      if (item.source === "inventario" || !(item.supplier_id || "").trim()) return false;
      const op = this.supplierOperationForItem(order, item);
      if (!op) return true;
      return op.status === "por_levantar" || op.status === "levantado";
    }).length;
  }

  async confirmMarkInTransit(order: Order) {
    if (this.actionSaving()) return;
    this.transitConfirmOpen.set(false);
    await this.markInTransit(order);
  }

  async confirmExistences(order: Order) {
    if (!this.allItemsResolved(order)) {
      this.actionError.set("Aún hay items sin resolver.");
      return;
    }
    const missingSupplier = this.missingSupplierCount(order);
    if (missingSupplier > 0) {
      this.actionError.set(`Falta proveedor en catálogo para ${missingSupplier} items confirmados.`);
      return;
    }
    if (this.actionSaving()) return;
    this.actionSaving.set(true);
    try {
      const hasConfirmedSupplierItems = this.confirmedItems(order).some(
        (item) => item.source === "catalogo" && !!(item.supplier_id || "").trim(),
      );
      const createdOps = await this.supplierOperations.upsertFromConfirmedOrder(order, this.customerName(order));
      let nextStatus = await this.orders.syncDerivedStatus(order.order_id, { allowFromDraft: true });
      const refreshed = this.orders.getById(order.order_id);
      const stillConfirmPhase = this.phaseAction(refreshed || order)?.actionId === "confirm_items";
      if (stillConfirmPhase && !hasConfirmedSupplierItems) {
        nextStatus = "recibido_qa";
        await this.orders.updateStatus(order.order_id, nextStatus);
      }
      await this.orders.logEvent(order.order_id, "EXISTENCES_CONFIRMED", "Existencias confirmadas", {
        items: order.items.length,
        supplierOperations: createdOps,
        nextStatus: nextStatus || "recibido_qa",
      });
      await this.refreshEvents();
      this.actionError.set(null);
      this.closeActionModal();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error desconocido al confirmar existencias.";
      this.actionError.set(`No se pudo confirmar existencias: ${message}`);
    } finally {
      this.actionSaving.set(false);
    }
  }

  openImagePreview(url: string) {
    this.openImageViewer([url], 0, "Producto");
  }

  /** Abre el visor sin seleccionar el resultado ni tocar el formulario. */
  openImageViewer(images: ReadonlyArray<string | null | undefined>, startIndex = 0, label = "Producto", event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const unique = [...new Set(images.map((url) => String(url || "").trim()).filter(Boolean))];
    if (unique.length === 0) return;
    this.imageViewer.set({ images: unique, index: Math.min(Math.max(0, startIndex), unique.length - 1), label });
  }

  closeImageViewer(): void {
    this.imageViewer.set(null);
  }

  /** Fotos de un resultado de catálogo BM: la del color primero, luego las del producto. */
  catalogResultImages(match: { doc: NormalizedListingDoc; variant: any; image: string | null }): string[] {
    const doc = match.doc;
    return [
      match.image,
      ...(doc.product_colors || []).map((color) => color.image_url),
      match.variant?.image_url,
      ...(doc.cover_images || []),
      doc.preview_image_url,
    ].filter((url): url is string => !!url);
  }

  catalogProductResultImages(result: CatalogProductSearchResult, product: CatalogProduct): string[] {
    return [product.image_url, ...result.variants.map((variant) => variant.image_url)].filter((url): url is string => !!url);
  }

  closeImagePreview() {
    this.imagePreviewUrl.set(null);
    this.imagePreviewLoading.set(false);
  }

  onPreviewImageLoaded() {
    this.imagePreviewLoading.set(false);
  }

  onPreviewImageError() {
    this.imagePreviewLoading.set(false);
  }

  onConfirmExistencesClick(order: Order) {
    const pending = this.pendingPieces(order);
    if (pending > 0) {
      this.actionError.set(`Tienes que solucionar las piezas pendientes (${pending}).`);
      return;
    }
    void this.confirmExistences(order);
  }

  openIncidentModal() {
    this.incidentType.set("GENERAL");
    this.incidentSeverity.set("medium");
    this.incidentTitle.set("Incidencia general");
    this.incidentReason.set("");
    this.incidentAssignee.set("");
    this.incidentModalOpen.set(true);
  }

  closeIncidentModal() {
    this.incidentModalOpen.set(false);
  }

  async createIncident() {
    const order = this.order();
    if (!order) return;
    const reason = this.incidentReason().trim();
    if (!reason) return;
    this.incidentSaving.set(true);
    try {
      await this.createIncidentAndRefresh(order.order_id, {
        orderId: order.order_id,
        packageId: null,
        itemId: null,
        type: this.incidentType(),
        severity: this.incidentSeverity(),
        title: this.incidentTitle().trim() || this.incidentType(),
        reason,
        assigneeId: this.incidentAssignee().trim() || null,
        evidenceUrls: [],
        createdBy: "admin",
      });
      await this.refreshEvents();
      this.incidentModalOpen.set(false);
    } finally {
      this.incidentSaving.set(false);
    }
  }

  openResolveModal(incident: Incident) {
    this.resolveTarget.set(incident);
    this.resolveNote.set("");
    this.resolveModalOpen.set(true);
  }

  closeResolveModal() {
    this.resolveModalOpen.set(false);
  }

  async confirmResolve() {
    const order = this.order();
    const incident = this.resolveTarget();
    if (!order || !incident) return;
    await this.orders.resolveIncident(order.order_id, incident.id, this.resolveNote().trim(), "admin");
    await this.loadIncidents();
    await this.refreshEvents();
    this.resolveModalOpen.set(false);
  }

  async attachEvidence(incident: Incident, event: Event) {
    const order = this.order();
    if (!order) return;
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    this.uploadingEvidence.update((current) => ({ ...current, [incident.id]: true }));
    try {
      await this.orders.uploadIncidentEvidence(order.order_id, incident.id, file, "admin");
      await this.loadIncidents();
      await this.refreshEvents();
    } finally {
      this.uploadingEvidence.update((current) => ({ ...current, [incident.id]: false }));
      input.value = "";
    }
  }

  isUploadingItemImage(item: OrderItem): boolean {
    return !!this.uploadingItemImage()[item.item_id];
  }

  async attachItemImage(order: Order | null, item: OrderItem, event: Event) {
    if (!order) return;
    if (!this.canEditItems(order)) return;
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    if (!file.type.startsWith("image/")) {
      await this.showPopupAlert("Solo puedes cargar archivos de imagen.", "Archivo invalido");
      input.value = "";
      return;
    }
    this.uploadingItemImage.update((current) => ({ ...current, [item.item_id]: true }));
    try {
      const imageUrl = await this.orders.uploadOrderItemImage(order.order_id, item.item_id, file, "admin");
      if (item.source === "manual") {
        void this.manualHistory.record({
          title: item.title,
          variant: item.variant || "",
          color: item.color || "",
          image_url: imageUrl,
          price_public: item.price_public ?? null,
          price_clienta: item.price_clienta ?? null,
          price_cost: item.price_cost ?? null,
        }, order.business_id);
      }
      this.showActionToast("Imagen cargada.");
    } catch {
      await this.showPopupAlert("No se pudo cargar la imagen. Intenta de nuevo.", "Error al cargar imagen");
    } finally {
      this.uploadingItemImage.update((current) => ({ ...current, [item.item_id]: false }));
      input.value = "";
    }
  }

  openAssignModal(incident: Incident) {
    this.assignTarget.set(incident);
    this.incidentAssignee.set(incident.assigneeId || "");
    this.assignModalOpen.set(true);
  }

  closeAssignModal() {
    this.assignModalOpen.set(false);
  }

  async confirmAssign() {
    const order = this.order();
    const incident = this.assignTarget();
    if (!order || !incident) return;
    const assignee = this.incidentAssignee().trim();
    if (!assignee) return;
    await this.orders.updateIncident(order.order_id, incident.id, {
      assigneeId: assignee,
    }, "admin");
    await this.loadIncidents();
    await this.refreshEvents();
    this.assignModalOpen.set(false);
  }

  scrollToTimeline() {
    this.timelineSection?.nativeElement.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  @HostListener("window:scroll")
  onWindowScroll() {
    const scrollTop =
      window.scrollY ||
      document.documentElement.scrollTop ||
      document.body.scrollTop ||
      0;
    this.updateStickyByScroll(scrollTop);
  }

  @HostListener("document:click", ["$event"])
  onDocumentClick(event: Event) {
    const target = event.target as HTMLElement | null;
    if (this.orderHeadMenuOpen() && !target?.closest(".order-head-menu")) {
      this.orderHeadMenuOpen.set(false);
    }
    if (this.productsMenuOpen() && !target?.closest(".products-more-wrap")) {
      this.productsMenuOpen.set(false);
    }
    if (this.clientaDiscountOpen()
      && !target?.closest(".field-clienta-price")
      && !target?.closest(".add-item-discount-dialog")) {
      this.clientaDiscountOpen.set(false);
    }
    if (this.quickDiscountItemId() && !target?.closest(".price-stack")) {
      this.quickDiscountItemId.set(null);
    }
  }

  onPageScroll(event: Event) {
    const target = event.target as HTMLElement | null;
    const scrollTop = target?.scrollTop || 0;
    this.updateStickyByScroll(scrollTop);
  }

  private updateStickyByScroll(scrollTop: number) {
    this.showStickyFooter.set(scrollTop > 260);
    const headBottom = this.pageHead?.nativeElement?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY;
    const topbarBottom = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;
    const shouldShowTopHeader = headBottom <= (topbarBottom + 8);
    this.showStickyHeader.set(shouldShowTopHeader);
    this.showStockFab.set(window.innerWidth <= 640 && scrollTop > 360);
  }

  async copyOrderId(orderId: string) {
    const value = (orderId || "").trim();
    if (!value) return;
    await navigator.clipboard.writeText(value).catch(() => null);
    this.copiedOrderId.set(true);
    setTimeout(() => this.copiedOrderId.set(false), 1200);
  }

  toggleOrderHeadMenu(event?: Event) {
    event?.stopPropagation();
    this.orderHeadMenuOpen.update((current) => !current);
  }

  closeOrderHeadMenu() {
    this.orderHeadMenuOpen.set(false);
  }

  /** En movil, "Mas acciones" concentra todo lo que en desktop ya tiene boton
   * propio (Registrar cobro, Generar nota, Nota por WA) mas el menu kebab, para
   * no tener dos entradas distintas al mismo menu (ver order-head-menu). */
  openMoreActionsSheet() {
    this.moreActionsSheetOpen.set(true);
  }

  closeMoreActionsSheet() {
    this.moreActionsSheetOpen.set(false);
  }

  canChangeCustomer(order: Order | null): boolean {
    if (!order) return false;
    if (this.userRole() === "viewer") return false;
    if (!this.canCap("cap.orders.edit")) return false;
    return !this.isOrderClosed(order);
  }

  canDeleteOrder(order: Order | null): boolean {
    if (!order) return false;
    if (this.userRole() === "viewer") return false;
    if (!this.canCap("cap.orders.delete")) return false;
    return true;
  }

  openChangeCustomerModal(order: Order | null) {
    if (!order) return;
    if (!this.canChangeCustomer(order)) return;
    this.closeOrderHeadMenu();
    this.changeCustomerError.set(null);
    this.changeCustomerQuery.set("");
    this.changeCustomerSelectedId.set(order.customer_id || null);
    this.changeCustomerModalOpen.set(true);
  }

  closeChangeCustomerModal() {
    if (this.changeCustomerSaving()) return;
    this.changeCustomerModalOpen.set(false);
    this.changeCustomerError.set(null);
    this.changeCustomerQuery.set("");
    this.changeCustomerSelectedId.set(null);
  }

  selectChangeCustomer(customerId: string) {
    this.changeCustomerSelectedId.set(customerId);
  }

  canApplyCustomerChange(order: Order | null): boolean {
    if (!order) return false;
    if (this.changeCustomerSaving()) return false;
    const selectedId = String(this.changeCustomerSelectedId() || "").trim();
    if (!selectedId) return false;
    if (selectedId === order.customer_id) return false;
    return !!this.customers.getById(selectedId);
  }

  async applyCustomerChange(order: Order | null) {
    if (!order) return;
    if (!this.canApplyCustomerChange(order)) return;

    const selectedCustomerId = String(this.changeCustomerSelectedId() || "").trim();
    const selectedCustomer = this.customers.getById(selectedCustomerId);
    if (!selectedCustomer) {
      this.changeCustomerError.set("No se encontro la clienta seleccionada.");
      return;
    }

    const previousCustomerId = order.customer_id;
    const previousCustomerName = this.customerName(order);
    const nextCustomerName = this.fullCustomerName(selectedCustomer);
    const nextRouteId = selectedCustomer.route_id || order.route_id || null;

    this.changeCustomerSaving.set(true);
    this.changeCustomerError.set(null);
    try {
      await this.orders.updateCustomer(order.order_id, selectedCustomerId, nextRouteId);
      await this.orders.logEvent(
        order.order_id,
        "ORDER_CUSTOMER_CHANGED",
        `Clienta cambiada: ${previousCustomerName} -> ${nextCustomerName}`,
        {
          previousCustomerId,
          nextCustomerId: selectedCustomerId,
          previousRouteId: order.route_id ?? null,
          nextRouteId,
        },
      ).catch(() => null);
      await this.refreshEvents().catch(() => null);
      this.changeCustomerModalOpen.set(false);
      this.changeCustomerQuery.set("");
      this.changeCustomerSelectedId.set(null);
      this.showActionToast("Clienta actualizada.");
    } catch (error) {
      this.changeCustomerError.set("No se pudo cambiar la clienta. Intenta de nuevo.");
    } finally {
      this.changeCustomerSaving.set(false);
    }
  }

  async requestDeleteOrder(order: Order | null) {
    if (!order) return;
    this.closeOrderHeadMenu();
    if (!this.canDeleteOrder(order)) {
      await this.showPopupAlert("No tienes permiso para eliminar pedidos.", "Permiso requerido");
      return;
    }
    const confirmed = await this.showPopupConfirm(
      `Vas a eliminar el pedido ${order.order_id}. Esta accion no se puede deshacer.`,
      {
        title: "Eliminar pedido",
        confirmLabel: "Eliminar pedido",
        cancelLabel: "Cancelar",
        danger: true,
      },
    );
    if (!confirmed) return;

    this.deletingOrder.set(true);
    try {
      await this.orders.deleteOrder(order.order_id);
      this.showActionToast("Pedido eliminado.");
      this.backToList();
    } catch (error) {
      await this.showPopupAlert("No se pudo eliminar el pedido. Intenta nuevamente.", "Error al eliminar");
    } finally {
      this.deletingOrder.set(false);
    }
  }

  isConfirmItemsPhase(order: Order | null): boolean {
    return this.phaseAction(order)?.actionId === "confirm_items";
  }

  isOperationalConfirmPhase(order: Order | null): boolean {
    return !!order && order.status !== "borrador" && this.isConfirmItemsPhase(order);
  }

  canUseStockMenuActions(order: Order | null): boolean {
    if (!order) return false;
    if (!this.canEditItems(order)) return false;
    if (this.isOrderClosed(order)) return false;
    return this.isConfirmItemsPhase(order);
  }

  canUsePackingMenuActions(order: Order | null): boolean {
    if (!order) return false;
    if (!this.canEditItems(order)) return false;
    if (this.isOrderClosed(order)) return false;
    return this.isPackingWorkflowPhase(order);
  }

  isLateAddedItem(item: OrderItem): boolean {
    return item.late_addition === true || !!String(item.late_addition_note || "").trim();
  }

  lateAdditionStatus(item: OrderItem): "pending" | "arrived" | "missing" | "damaged" | null {
    const raw = String(item.late_addition_status || "").trim().toLowerCase();
    if (raw === "pending" || raw === "arrived" || raw === "missing" || raw === "damaged") return raw;
    if (this.isItemCancelledOrReturned(item)) return "missing";
    return null;
  }

  isLateArrivalConfirmed(item: OrderItem): boolean {
    return this.lateAdditionStatus(item) === "arrived";
  }

  hasLateAdditionNote(item: OrderItem): boolean {
    return !!String(item.late_addition_note || "").trim();
  }

  canConfirmLateArrival(order: Order | null, item: OrderItem): boolean {
    if (!this.canUsePackingMenuActions(order)) return false;
    if (!this.isLateAddedItem(item)) return false;
    if (this.isItemCancelledOrReturned(item)) return false;
    return !this.isLateArrivalConfirmed(item);
  }

  private normalizedItemState(item: OrderItem): string {
    return String(item.state || "").trim().toLowerCase();
  }

  isItemCancelledOrReturned(item: OrderItem): boolean {
    const state = this.normalizedItemState(item);
    return state === "cancelado" || state === "devuelto";
  }

  async viewLateAdditionNote(item: OrderItem) {
    const note = String(item.late_addition_note || "").trim();
    if (!note) return;
    await this.showPopupAlert(note, "Nota de excepción");
  }

  isProductMenuOpen(itemId: string): boolean {
    return this.openProductMenuId() === itemId;
  }

  toggleProductMenu(itemId: string) {
    this.openProductMenuId.update((current) => (current === itemId ? null : itemId));
  }

  closeProductMenus() {
    this.openProductMenuId.set(null);
  }

  @HostListener("document:keydown.escape")
  onDocumentEscape() {
    if (this.productsMenuOpen()) this.closeProductsMenu();
  }

  toggleProductsMenu(event?: Event) {
    event?.stopPropagation();
    this.productsMenuOpen.update((current) => !current);
  }

  closeProductsMenu() {
    this.productsMenuOpen.set(false);
  }

  async markItemAvailableFromMenu(order: Order, item: OrderItem) {
    if (!this.canUseStockMenuActions(order)) return;
    const qty = this.itemQuantity(item);
    await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
      confirmation_state: "confirmed",
      confirmed_qty: qty,
    });
    if (["cancelado", "devuelto"].includes(item.state)) {
      const nextState: OrderItemState = item.source === "inventario" ? "reservado_inventario" : "confirmando_proveedor";
      await this.orders.updateItemState(order.order_id, item.item_id, nextState);
    }
    await this.orders.logEvent(order.order_id, "ITEM_MARKED_AVAILABLE", `Disponible (menu): ${item.title}`, {
      itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
      itemId: item.item_id,
      confirmedQty: qty,
    });
    this.closeProductMenus();
    this.showActionToast(`"${item.title}" marcado como disponible.`);
  }

  async markItemOutOfStockFromMenu(order: Order, item: OrderItem) {
    if (!this.canUseStockMenuActions(order)) return;
    const packedQty = this.itemPackedQty(order, item.item_id);
    if (packedQty > 0) {
      this.closeProductMenus();
      const ok = await this.showPopupConfirm(
        `"${item.title}" tiene ${packedQty} pza en cajas. Se sacarán antes de marcar agotado. ¿Continuar?`,
        {
          title: "Confirmar agotado",
          confirmLabel: "Si, marcar agotado",
          cancelLabel: "Cancelar",
        },
      );
      if (!ok) return;
      await this.detachItemFromPackages(order, item, "mark_out_of_stock");
    }
    await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
      confirmation_state: "out_of_stock",
      confirmed_qty: 0,
    });
    await this.orders.logEvent(order.order_id, "ITEM_MARKED_OUT_OF_STOCK", `Agotado (menu): ${item.title}`, {
      itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
      itemId: item.item_id,
      packedQtyRemoved: packedQty,
    });
    this.closeProductMenus();
    this.showActionToast(`"${item.title}" marcado como agotado.`);
  }

  async confirmLateArrivalFromMenu(order: Order, item: OrderItem) {
    if (!this.canConfirmLateArrival(order, item)) return;
    this.closeProductMenus();
    const ok = await this.showPopupConfirm(
      `Confirmar llegada manual de "${item.title}"?\n\nSe registrará recepción y se apartará en inventario para este pedido.`,
      {
        title: "Confirmar llegada manual",
        confirmLabel: "Confirmar llegada",
        cancelLabel: "Cancelar",
      },
    );
    if (!ok) return;

    const qty = this.itemQuantity(item);
    const inventoryId = await this.ensureLateArrivalReservedInInventory(order, item, qty);
    const current = this.orders.getById(order.order_id) || order;
    const nextItems: OrderItem[] = (current.items || []).map((row): OrderItem => {
      if (row.item_id !== item.item_id) return row;
      return {
        ...row,
        confirmation_state: "confirmed" as const,
        confirmed_qty: qty,
        state: row.state === "cancelado" || row.state === "devuelto" ? "recibido_qa" : row.state,
        source: row.source === "inventario" || this.isSupplierManagedItem(row) ? row.source : "inventario",
        inventory_id: inventoryId || row.inventory_id || null,
        late_addition_status: "arrived",
      };
    });
    await this.orders.updateItems(order.order_id, nextItems, current.items || []);
    await this.orders.syncDerivedStatus(order.order_id).catch(() => null);
    await this.orders.logEvent(order.order_id, "ITEM_LATE_ARRIVAL_CONFIRMED", `Llegada manual confirmada: ${item.title}`, {
      itemId: item.item_id,
      qty,
      inventoryId,
      lateNote: item.late_addition_note || null,
    });
    this.showActionToast(`"${item.title}" confirmado y apartado en inventario.`);
  }

  async forcePackWithoutStock(order: Order, item: OrderItem) {
    if (!this.canUsePackingMenuActions(order)) return;
    if (this.isItemCancelledOrReturned(item)) return;
    this.closeProductMenus();
    const ok = await this.showPopupConfirm(
      `Se confirmara "${item.title}" para empaque sin confirmar llegada del proveedor. Se registrara aviso. ¿Continuar?`,
      {
        title: "Confirmar empaque sin llegada",
        confirmLabel: "Si, confirmar",
        cancelLabel: "Cancelar",
      },
    );
    if (!ok) return;
    const qty = this.itemQuantity(item);
    await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
      confirmation_state: "confirmed",
      confirmed_qty: qty,
    });
    await this.orders.updateItemState(order.order_id, item.item_id, "empaque");
    await this.createIncidentAndRefresh(order.order_id, {
      orderId: order.order_id,
      packageId: null,
      itemId: item.item_id,
      type: "PACK_OVERRIDE_ITEM",
      title: "Empaque sin llegada confirmada",
      severity: "medium",
      reason: `Empaque sin confirmar llegada del proveedor: ${item.title}`,
      evidenceUrls: [],
      createdBy: "admin",
    });
    await this.orders.logEvent(order.order_id, "ITEM_PACK_OVERRIDE", `Empaque sin llegada confirmada: ${item.title}`, {
      itemId: item.item_id,
      qty,
    });
    this.closeProductMenus();
    this.showActionToast(`"${item.title}" se confirmo para empaque sin llegada.`);
  }

  async revertItemToPending(order: Order, item: OrderItem) {
    if (!this.canUseStockMenuActions(order)) return;
    const packedQty = this.itemPackedQty(order, item.item_id);
    const prompt = packedQty > 0
      ? `Regresar "${item.title}" a pendiente?\n\nSe removerán ${packedQty} pza de cajas antes de continuar.`
      : `Regresar "${item.title}" a pendiente?`;
    this.closeProductMenus();
    const ok = await this.showPopupConfirm(prompt, {
      title: "Regresar a pendiente",
      confirmLabel: "Si, regresar",
      cancelLabel: "Cancelar",
    });
    if (!ok) return;

    if (packedQty > 0) {
      await this.detachItemFromPackages(order, item, "revert_pending");
    }
    await this.orders.updateItemConfirmation(order.order_id, item.item_id, {
      confirmation_state: "pending",
      confirmed_qty: null,
    });
    const nextState: OrderItemState = item.source === "inventario" ? "reservado_inventario" : "confirmando_proveedor";
    await this.orders.updateItemState(order.order_id, item.item_id, nextState);
    await this.orders.logEvent(order.order_id, "ITEM_REVERTED_PENDING", `Regresado a pendiente: ${item.title}`, {
      itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
      itemId: item.item_id,
      packedQtyRemoved: packedQty,
    });
    this.closeProductMenus();
    this.showActionToast(`"${item.title}" regresó a pendiente.`);
  }

  async markMissingFromMenu(order: Order, item: OrderItem) {
    if (!this.canUsePackingMenuActions(order)) return;
    if (this.isItemCancelledOrReturned(item)) return;
    this.closeProductMenus();
    const ok = await this.showPopupConfirm(`Marcar "${item.title}" como faltante?`, {
      title: "Confirmar faltante",
      confirmLabel: "Si, marcar faltante",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!ok) return;
    await this.patchLateAdditionStatus(order, item, "missing");
    await this.markMissing(order, item);
  }

  async markDamagedFromMenu(order: Order, item: OrderItem) {
    if (!this.canUsePackingMenuActions(order)) return;
    if (this.isItemCancelledOrReturned(item)) return;
    this.closeProductMenus();
    const ok = await this.showPopupConfirm(`Marcar "${item.title}" como dañado?`, {
      title: "Confirmar dañado",
      confirmLabel: "Si, marcar dañado",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!ok) return;
    await this.patchLateAdditionStatus(order, item, "damaged");
    await this.markDamaged(order, item);
  }

  async removeItemFromMenu(order: Order, item: OrderItem) {
    this.closeProductMenus();
    await this.removeItem(order, item);
  }

  canRegisterReturn(order: Order | null, item: OrderItem): boolean {
    if (!order) return false;
    if (!this.canCap("cap.returns.create")) return false;
    const allowed = new Set([
      "empaque", "ready_for_route", "assigned_to_run", "en_ruta",
      "entregado", "entregado_parcial", "pago_pendiente", "pagado_parcial", "pagado", "closed",
    ]);
    return allowed.has(String(order.status || "")) && availableReturnQty(item) > 0;
  }

  remainingReturnQty(item: OrderItem): number {
    return availableReturnQty(item);
  }

  returnsForItem(item: OrderItem): ReturnRecord[] {
    const orderId = this.order()?.order_id;
    return this.returnsService.returns().filter((row) => row.order_id === orderId && row.order_item_id === item.item_id);
  }

  /** `created_at` de una devolución llega como Timestamp de Firestore; el pipe `date` no lo acepta. */
  returnRowDate(row: ReturnRecord): Date | null {
    return this.toDate(row.created_at) || this.toDate(row.occurred_at);
  }

  returnDestination(row: ReturnRecord): string {
    if (row.status === "inventory_unverified") return "Sin ingreso a inventario (pendiente de conteo)";
    if (row.status === "damaged" || row.disposition === "damaged") return "Dañada";
    if (row.status === "pending_review") return "Por revisar";
    return "Disponible en stock";
  }

  openReturnModal(order: Order, item: OrderItem) {
    if (!this.canRegisterReturn(order, item)) return;
    this.closeProductMenus();
    const remaining = availableReturnQty(item);
    this.returnTargetItem.set(item);
    this.returnQty.set(remaining);
    this.returnDisposition.set("available");
    this.returnReason.set("");
    this.returnPaymentResolution.set("not_required");
    this.returnRefundAccountId.set(this.defaultReturnRefundAccount()?.account_id || "");
    this.returnRefundMethod.set("");
    this.returnRefundReference.set("");
    this.returnAttemptId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.returnModalOpen.set(true);
  }

  closeReturnModal() {
    if (this.returnSaving()) return;
    this.returnModalOpen.set(false);
    this.returnTargetItem.set(null);
    this.returnQty.set(1);
    this.returnDisposition.set("available");
    this.returnReason.set("");
    this.returnPaymentResolution.set("not_required");
    this.returnRefundAccountId.set("");
    this.returnRefundMethod.set("");
    this.returnRefundReference.set("");
  }

  returnResolutionAmount(order: Order | null, item: OrderItem | null): number {
    if (!order || !item) return 0;
    const qty = Math.max(1, Math.min(Math.trunc(Number(this.returnQty()) || 1), availableReturnQty(item)));
    const before = calculateOrderFinancials(order);
    const items = (order.items || []).map((row) => row.item_id === item.item_id
      ? { ...row, returned_qty: Number(row.returned_qty || 0) + qty }
      : row);
    const after = calculateOrderFinancials({ ...order, items });
    return Math.max(0, Number((after.overpaymentAmount - before.overpaymentAmount).toFixed(2)));
  }

  setReturnPaymentResolution(value: unknown) {
    const resolution: ReturnPaymentResolution = value === "credit" || value === "refund"
      ? value
      : "not_required";
    this.returnPaymentResolution.set(resolution);
    if (resolution !== "refund") return;

    const selectedAccountExists = this.financeAccounts().some(
      (account) => account.account_id === this.returnRefundAccountId(),
    );
    if (!selectedAccountExists) {
      this.returnRefundAccountId.set(this.defaultReturnRefundAccount()?.account_id || "");
    }
  }

  returnRefundBalanceAfter(): number | null {
    const account = this.selectedReturnRefundAccount();
    if (!account) return null;
    return Number((account.balance - this.returnResolutionAmount(this.order(), this.returnTargetItem())).toFixed(2));
  }

  private isGeneralFinanceAccount(account: FinanceAccount): boolean {
    const accountId = String(account.account_id || "").trim().toLocaleLowerCase("es-MX");
    const name = String(account.name || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase("es-MX");
    return accountId === "acc_caja_general"
      || accountId === "acc_catalogo_general"
      || name === "general"
      || name === "caja general";
  }

  async confirmReturn(order: Order | null) {
    // Un segundo toque mientras se guarda no registra otra devolución.
    if (this.returnSaving()) return;
    const item = this.returnTargetItem();
    if (!order || !item || !this.canRegisterReturn(order, item)) return;
    const qty = Math.max(1, Math.min(Math.trunc(Number(this.returnQty()) || 1), availableReturnQty(item)));
    const resolutionAmount = this.returnResolutionAmount(order, item);
    if (resolutionAmount > 0 && this.returnPaymentResolution() === "not_required") {
      await this.showPopupAlert("Elige si el monto pagado de más quedará como saldo a favor o se devolverá.", "Resolver saldo");
      return;
    }
    if (resolutionAmount > 0 && this.returnPaymentResolution() === "refund" && (!this.returnRefundAccountId() || !this.returnRefundMethod().trim())) {
      await this.showPopupAlert("Selecciona cuenta y método para registrar la devolución de dinero.", "Datos incompletos");
      return;
    }
    this.returnSaving.set(true);
    const startedAt = performance.now();
    const request = {
      order,
      item,
      qty,
      disposition: this.returnDisposition(),
      reason: this.returnReason(),
      createdBy: this.currentActorName(),
      paymentResolution: this.returnPaymentResolution(),
      refundAccountId: this.returnRefundAccountId() || null,
      refundMethod: this.returnRefundMethod() || null,
      refundReference: this.returnRefundReference() || null,
      packageId: this.returnPackageId(order, item),
      attemptId: this.returnAttemptId,
    };
    try {
      let record: ReturnRecord;
      try {
        record = await this.returnsService.registerReturn(request);
      } catch (error) {
        if (!(error instanceof ReturnInventoryUnverifiedError)) throw error;
        // FIX 03B-1: no hay evidencia de dónde estaba la pieza. No se crea existencia por
        // suposición: la persona decide registrar la devolución sin ingreso y resolverla
        // después con un conteo físico (Inventario → Devoluciones sin ingreso).
        this.returnSaving.set(false);
        const confirmed = await this.showPopupConfirm(
          `${error.message} Para no duplicar inventario, la devolución se puede registrar sin ingresar la pieza; quedará en Inventario como «Sin ingreso, pendiente de conteo».`,
          {
            title: "Inventario sin comprobar",
            confirmLabel: "Registrar sin ingreso",
            cancelLabel: "Volver",
          },
        );
        if (!confirmed) return;
        this.returnSaving.set(true);
        record = await this.returnsService.registerReturn({ ...request, inventoryMode: "hold_unverified" });
      }
      this.perf.record("order_detail_action_ms", startedAt, { result: "success", action: "register_return" });
      const inventoryNote = record.status === "inventory_unverified" ? " Sin ingreso a inventario: pendiente de conteo." : "";
      this.showActionToast(
        (record.payment_resolution === "credit" ? "Devolución registrada y saldo a favor creado." : "Devolución registrada.") + inventoryNote,
      );
      this.returnSaving.set(false);
      this.closeReturnModal();
      await this.refreshEvents();
    } catch (error: any) {
      this.perf.record("order_detail_action_ms", startedAt, { result: "error", action: "register_return", error_code: firebaseErrorCode(error) });
      // El formulario sigue abierto con lo capturado; el mismo intento se puede reintentar.
      await this.showPopupAlert(error?.message || "No se pudo registrar la devolución.", "Error en devolución");
    } finally {
      this.returnSaving.set(false);
    }
  }

  private returnPackageId(order: Order, item: OrderItem): string | null {
    return (order.packages || []).find((pkg) =>
      pkg.state !== "entregado"
      && ((pkg.item_ids || []).includes(item.item_id) || (pkg.items || []).some((entry) => entry.orderItemId === item.item_id && Number(entry.qty || 0) > 0)),
    )?.package_id || null;
  }

  editItemFromMenu(item: OrderItem) {
    this.openEditItemModal(item);
  }

  /** Atajo desde la tarjeta de la lista (boton "..." junto al precio):
   * abre un popover ligero anclado a la tarjeta, sin entrar al modal
   * completo de edicion, prellenado con el % de descuento real del item
   * actual. Aplicar guarda directo el price_clienta del item. */
  openQuickDiscount(item: OrderItem, anchor?: HTMLElement) {
    if (this.quickDiscountItemId() === item.item_id) {
      this.closeQuickDiscount();
      return;
    }
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const estimatedPopoverHeight = 300;
      this.quickDiscountUpward.set(window.innerHeight - rect.bottom < estimatedPopoverHeight);
      // El popover (280px) suele ser mas ancho que la tarjeta angosta del
      // listado: si no cabe abriendo hacia la derecha del boton, se alinea
      // hacia la izquierda en su lugar, para nunca desbordar bajo el sidebar.
      const estimatedPopoverWidth = 296;
      this.quickDiscountLeftAlign.set(window.innerWidth - rect.left >= estimatedPopoverWidth);
    }
    const pub = item.price_public;
    const clienta = item.price_clienta;
    if (pub && pub > 0 && clienta !== null && clienta !== undefined && clienta < pub) {
      const pct = Math.round(((pub - clienta) / pub) * 100);
      this.quickDiscountMode.set("pct");
      this.quickDiscountPct.set(Math.max(0, Math.min(100, pct)));
    } else {
      this.quickDiscountMode.set("pct");
      this.quickDiscountPct.set(25);
    }
    this.quickDiscountFixed.set(0);
    this.quickDiscountItemId.set(item.item_id);
  }

  closeQuickDiscount() {
    this.quickDiscountItemId.set(null);
  }

  setQuickDiscountMode(mode: "pct" | "fixed") {
    this.quickDiscountMode.set(mode);
  }

  setQuickDiscountPct(value: number) {
    this.quickDiscountPct.set(Math.max(0, Math.min(100, Number(value) || 0)));
  }

  setQuickDiscountFixed(value: number) {
    this.quickDiscountFixed.set(Math.max(0, Number(value) || 0));
  }

  previewQuickDiscount(item: OrderItem): number | null {
    const final = item.price_public;
    if (final === null || final === undefined) return null;
    const result =
      this.quickDiscountMode() === "pct"
        ? final * (1 - this.quickDiscountPct() / 100)
        : final - this.quickDiscountFixed();
    return Number(Math.max(0, result).toFixed(2));
  }

  async applyQuickDiscount(item: OrderItem) {
    const order = this.order();
    if (!order || !this.canEditItems(order)) return;
    const value = this.previewQuickDiscount(item);
    if (value === null) return;
    this.quickDiscountSaving.set(true);
    try {
      const live = this.orders.getById(order.order_id) || order;
      const target = (live.items || []).find((row) => row.item_id === item.item_id);
      if (!target) return;
      const previousClienta = target.price_clienta ?? null;
      const nextItems = (live.items || []).map((row) =>
        row.item_id === item.item_id ? { ...row, price_clienta: value } : row,
      );
      await this.orders.updateItems(order.order_id, nextItems, live.items || []);
      await this.orders.logEvent(order.order_id, "ITEM_UPDATED", `Descuento actualizado: ${target.title}`, {
        itemId: target.item_id,
        itemTitle: target.title,
        previousClientaPrice: previousClienta,
        nextClientaPrice: value,
      });
      this.showActionToast("Descuento aplicado.");
      this.closeQuickDiscount();
    } catch (error: any) {
      this.showActionToast(error?.message || "No se pudo aplicar el descuento.");
    } finally {
      this.quickDiscountSaving.set(false);
    }
  }

  scrollToSection(sectionId: "incidencias" | "productos" | "paquetes" | "bitacora") {
    this.setActiveTab(sectionId);
  }

  setActiveTab(tab: "incidencias" | "productos" | "paquetes" | "bitacora") {
    this.activeTab.set(tab);
  }

  applyFocus(focus: string) {
    if (focus === "incidents" || focus === "incidents:new") {
      this.setActiveTab("incidencias");
      if (focus === "incidents:new") this.openIncidentModal();
    } else if (focus === "packages") {
      this.setActiveTab("paquetes");
    }
  }

  packageCode(order: Order, pkg: PackageRecord): string {
    const qr = this.qrPlaceholder(order, pkg);
    return JSON.stringify(
      {
        orderId: order.order_id,
        packageId: pkg.package_id,
        status: this.packageStatus(pkg),
        label: this.packageDisplayLabel(order, pkg),
        qr,
        amountDue: pkg.amount_due,
      },
      null,
      0,
    );
  }

  qrPlaceholder(order: Order, pkg: PackageRecord): string {
    const existing = String((pkg as any).label_qr || "").trim();
    if (existing) return existing;
    return `QR:${order.order_id}:${pkg.package_id}`;
  }

  async copyQr(value: string) {
    const text = (value || "").trim();
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => null);
    this.showActionToast("Copiado.");
  }

  backToList() {
    const fromQuery = String(this.route.snapshot.queryParamMap.get("from") || "").trim();
    if (fromQuery === "proveedores-operaciones") {
      const supplierId = String(this.route.snapshot.queryParamMap.get("supplierId") || "").trim();
      const groupKey = String(this.route.snapshot.queryParamMap.get("groupKey") || "").trim();
      this.router.navigate(["/main/proveedores-operaciones"], {
        queryParams: {
          from: "proveedores-operaciones",
          ...(supplierId ? { supplierId } : {}),
          ...(groupKey ? { groupKey } : {}),
          openGroup: 1,
        },
      });
      return;
    }

    const navState = (history.state || {}) as {
      from?: string;
      routeId?: string | null;
      scope?: string | null;
      drilldown?: string | null;
    };
    if (navState.from === "administracion") {
      const scope = String(navState.scope || "").trim();
      const drilldown = String(navState.drilldown || "").trim();
      this.router.navigate(["/main/administracion"], {
        queryParams: {
          ...(scope ? { scope } : {}),
          ...(drilldown ? { drilldown } : {}),
        },
      });
      return;
    }
    if (navState.from === "salidas") {
      const routeId = String(navState.routeId || "").trim();
      this.router.navigate(["/main/salidas"], {
        queryParams: {
          ...(routeId ? { routeId } : {}),
          openRoute: 1,
        },
      });
      return;
    }
    this.router.navigate(["/main/pedidos"], {
      state: { preservePrimaryFilters: true },
    });
  }

  async addItem(order: Order | null) {
    if (!order) return;
    if (!this.canEditItems(order)) return;
    if (!this.isManualSource() && !this.selectedPreview()) {
      this.error.set("Selecciona un producto del catalogo o inventario, o usa captura manual.");
      return;
    }
    const title = this.newItemTitle().trim();
    if (!title) {
      this.error.set("Escribe el nombre del producto");
      return;
    }
    const qty = this.normalizedNewItemQty();
    const source = this.newItemSource();
    const crossBusinessCatalog = this.crossBusinessCatalogMode();
    if (source === "inventario" && this.newItemInventoryQuantityError()) {
      this.error.set(this.newItemInventoryQuantityError());
      return;
    }
    if (!(await this.confirmPriceOverrideIfNeeded())) return;
    const needsLateNote = this.requiresLateAdditionNote(order);
    const lateNote = needsLateNote ? await this.requestLateAdditionNote(order) : null;
    if (needsLateNote && !lateNote) return;

    if (source === "catalogo" && this.selectedCatalogProduct()) {
      const ok = await this.confirmCatalogPriceWarningIfNeeded();
      if (!ok) return;
    }
    if (source === "catalogo") {
      await this.ensureSelectedCatalogProductImage();
    }
    const itemId = `item-${Date.now()}`;
    await this.prepareProvisionalItemImage(order.order_id, itemId);
    const state: OrderItemState = source === "inventario" ? "reservado_inventario" : "confirmando_proveedor";
    const lateMeta: Partial<OrderItem> | undefined = lateNote
      ? {
          late_addition: true,
          late_addition_note: lateNote,
          late_addition_status: "pending",
          late_addition_added_at: new Date().toISOString(),
          late_addition_added_in_status: order.status,
          late_addition_added_by: "admin",
        }
      : undefined;
    const item: OrderItem = this.buildOrderItemFromForm(itemId, source, state, lateMeta);
    const existingMatch = (order.items || []).find((row) => this.isSamePendingProduct(row, item) && this.canMergeIntoExistingRow(order, row));
    const canMergeExisting = !!existingMatch && this.canMergeIntoExistingRow(order, existingMatch) && !lateNote;
    // El alta y la reserva deben confirmarse antes de liberar el formulario.
    // La bitácora usa otro canal y puede esperar la sincronización entre pestañas.
    const audit: Promise<void>[] = [];
    const record = (...args: Parameters<PedidoDetallePage["logOrderEventBestEffort"]>) => {
      audit.push(this.logOrderEventBestEffort(...args));
    };
    if (existingMatch && canMergeExisting) {
      const nextItems = order.items.map((row) => {
        if (row.item_id !== existingMatch.item_id) return row;
        return {
          ...row,
          quantity: this.itemQuantity(row) + qty,
        };
      });
      const reservation = await this.commitOrderMutationWithInventoryReservation({
        orderId: order.order_id,
        orderItemId: existingMatch.item_id,
        inventoryId: item.source === "inventario" ? item.inventory_id || null : null,
        itemTitle: item.title,
        qty,
        mutateOrder: () => this.orders.updateItems(order.order_id, nextItems, order.items),
      });
      record(order.order_id, "ITEM_MERGED_QTY", `Cantidad actualizada: ${item.title}`, {
        itemId: existingMatch.item_id,
        addedQty: qty,
        ...this.orderItemPriceAuditMeta(item),
      });
      if (reservation) {
        record(order.order_id, "INVENTORY_RESERVED", `Reserva inventario: ${item.title}`, {
          inventoryId: reservation.inventoryId,
          qty,
          idempotencyKey: reservation.reserveKey,
        });
      }
    } else {
      const reservation = await this.commitOrderMutationWithInventoryReservation({
        orderId: order.order_id,
        orderItemId: item.item_id,
        inventoryId: item.source === "inventario" ? item.inventory_id || null : null,
        itemTitle: item.title,
        qty,
        mutateOrder: () => this.orders.addItem(order.order_id, item),
      });
      if (lateNote) {
        record(order.order_id, "ITEM_ADDED_LATE", `Item agregado fuera de flujo: ${item.title}`, {
          itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
          itemId: item.item_id,
          source: item.source,
          note: lateNote,
          orderStatus: order.status,
        });
      } else {
        record(order.order_id, crossBusinessCatalog ? "CROSS_BUSINESS_ITEM_ADDED" : "ITEM_ADDED", `Item agregado: ${item.title}`, {
          itemId: item.item_id,
          source: item.source,
          sourceBusinessId: item.source_business_id || item.business_id || order.business_id,
          ...this.orderItemPriceAuditMeta(item),
        });
      }
      if (reservation) {
        record(order.order_id, "INVENTORY_RESERVED", `Reserva inventario: ${item.title}`, {
          inventoryId: reservation.inventoryId,
          qty,
          idempotencyKey: reservation.reserveKey,
        });
      }
    }
    // Guardar al historial si es un item manual
    if (source === "manual") {
      void this.manualHistory.record({
        title: item.title,
        variant: item.variant || "",
        color: item.color || "",
        image_url: item.image_url ?? this.selectedPreview()?.image ?? null,
        price_public: item.price_public ?? null,
        price_clienta: item.price_clienta ?? null,
        price_cost: item.price_cost ?? null,
      }, order.business_id);
    }

    this.resetAddItemForm();
    if (lateNote || crossBusinessCatalog) {
      this.addItemModalOpen.set(false);
    }
    void Promise.all(audit).then(() => {
      if (!this.destroyRef.destroyed && this.orderId() === order.order_id) return this.refreshEvents();
      return;
    }).catch(() => undefined);
    if (crossBusinessCatalog) this.showActionToast("Producto de Catálogo agregado al pedido BM.");
  }

  async convertManualItem(order: Order | null) {
    if (!order) return;
    if (!this.canEditItems(order)) return;
    const targetId = this.convertTargetItemId();
    if (!targetId) return;
    const target = (order.items || []).find((item) => item.item_id === targetId) || null;
    if (!target) {
      this.error.set("No encontramos el item manual a convertir.");
      return;
    }
    if (target.source !== "manual") {
      this.error.set("Solo se pueden convertir items manuales.");
      return;
    }
    if (!this.selectedPreview()) {
      this.error.set("Selecciona un producto de catalogo o inventario para convertir.");
      return;
    }
    const source = this.newItemSource();
    if (source === "manual") {
      this.error.set("El destino de conversion debe ser catalogo o inventario.");
      return;
    }
    const title = this.newItemTitle().trim();
    if (!title) {
      this.error.set("Escribe el nombre del producto");
      return;
    }
    const qty = this.normalizedNewItemQty();
    if (source === "inventario" && this.newItemInventoryQuantityError()) {
      this.error.set(this.newItemInventoryQuantityError());
      return;
    }
    if (!(await this.confirmPriceOverrideIfNeeded())) return;
    const state: OrderItemState = source === "inventario" ? "reservado_inventario" : "confirmando_proveedor";
    if (source === "catalogo" && this.selectedCatalogProduct()) {
      const ok = await this.confirmCatalogPriceWarningIfNeeded();
      if (!ok) return;
    }
    if (source === "catalogo") {
      await this.ensureSelectedCatalogProductImage();
    }
    await this.prepareProvisionalItemImage(order.order_id, target.item_id);
    const converted = this.buildOrderItemFromForm(target.item_id, source, state);
    const nextItems = (order.items || []).map((item) => (item.item_id === target.item_id ? converted : item));
    const reservation = await this.commitOrderMutationWithInventoryReservation({
      orderId: order.order_id,
      orderItemId: converted.item_id,
      inventoryId: converted.source === "inventario" ? converted.inventory_id || null : null,
      itemTitle: converted.title,
      qty,
      mutateOrder: () => this.orders.updateItems(order.order_id, nextItems, order.items || []),
    });
    if (reservation) {
      await this.logOrderEventBestEffort(order.order_id, "INVENTORY_RESERVED", `Reserva inventario: ${converted.title}`, {
        inventoryId: reservation.inventoryId,
        qty,
        idempotencyKey: reservation.reserveKey,
      });
    }
    await this.logOrderEventBestEffort(order.order_id, "ITEM_CONVERTED", `Item convertido: ${target.title}`, {
      itemId: target.item_id,
      from: "manual",
      to: converted.source,
      title: converted.title,
      ...this.orderItemPriceAuditMeta(converted),
    });
    this.resetAddItemForm();
    this.addItemModalOpen.set(false);
    await this.refreshEvents().catch(() => undefined);
    this.showActionToast("Item convertido.");
  }

  async updateExistingItem(order: Order | null) {
    if (!order) return;
    if (!this.canEditItems(order)) return;
    const targetId = this.editTargetItemId();
    if (!targetId) return;
    const live = this.orders.getById(order.order_id) || order;
    const target = (live.items || []).find((item) => item.item_id === targetId) || null;
    if (!target) {
      this.error.set("No encontramos el item a editar.");
      return;
    }

    const title = this.newItemTitle().trim();
    if (!title) {
      this.error.set("Escribe el nombre del producto.");
      return;
    }
    if (this.newItemSource() === "inventario" && this.newItemInventoryQuantityError()) {
      this.error.set(this.newItemInventoryQuantityError());
      return;
    }
    if (!(await this.confirmPriceOverrideIfNeeded())) return;
    if (this.newItemSource() === "catalogo" && this.selectedCatalogProduct()) {
      const ok = await this.confirmCatalogPriceWarningIfNeeded();
      if (!ok) return;
    }
    if (this.newItemSource() === "catalogo") {
      await this.ensureSelectedCatalogProductImage();
    }
    await this.prepareProvisionalItemImage(order.order_id, target.item_id);

    const nextQty = this.normalizedNewItemQty();
    const packedQty = this.itemPackedQty(live, target.item_id);
    if (nextQty < packedQty) {
      this.error.set(`No puedes dejar ${nextQty} pieza(s): hay ${packedQty} ya empacada(s).`);
      return;
    }

    const nextState = target.confirmation_state || "pending";
    const nextConfirmedQty =
      nextState === "confirmed"
        ? Math.max(0, Math.min(nextQty, Number(target.confirmed_qty ?? nextQty)))
        : nextState === "out_of_stock"
          ? 0
          : null;
    const refreshPriceAudit = this.selectedCatalogProduct() || this.isManualGift()
      || (target.source === "manual" && target.price_override_reason === "Regalo sin cargo");
    const priceAudit: OrderItemPriceAudit = refreshPriceAudit
      ? this.catalogPriceAudit()
      : {
          price_selected_tier: target.price_selected_tier || null,
          price_override_reason: target.price_override_reason || null,
          price_override_by: target.price_override_by || null,
          price_override_at: target.price_override_at || null,
          price_override_from: target.price_override_from ?? null,
          price_override_to: target.price_override_to ?? null,
          price_override_below_cost: target.price_override_below_cost ?? null,
        };

    const updated: OrderItem = {
      ...target,
      title,
      variant: this.newItemVariant().trim() || null,
      color: this.newItemColor().trim() || null,
      quantity: nextQty,
      price_public: this.newItemPricePublic(),
      price_clienta: this.newItemPriceClienta(),
      price_cost: this.newItemPriceCost(),
      price_cost_override: this.newItemCostEdited(),
      price_source_import_id: this.selectedCatalogProduct()?.last_price_import_id || this.selectedCatalogProduct()?.last_import_id || target.price_source_import_id || null,
      price_source_imported_at: this.selectedCatalogProduct()?.last_price_imported_at || this.selectedCatalogProduct()?.last_imported_at || target.price_source_imported_at || null,
      price_warning_ack_at: this.priceWarningAckReason() ? new Date().toISOString() : target.price_warning_ack_at || null,
      price_warning_reason: this.priceWarningAckReason() || target.price_warning_reason || null,
      ...priceAudit,
      discount_pct: this.resolveItemDiscountPct(),
      confirmed_qty: nextConfirmedQty,
      image_url: this.selectedPreview()?.image || target.image_url || null,
      ...(this.newItemSource() === "catalogo"
        ? this.catalogProvisionalOrderItemMeta(target.product_id || null, target)
        : {}),
    };

    const editedItems = (live.items || []).map((item) => (item.item_id === target.item_id ? updated : item));
    const protectedIds = new Set((live.items || []).filter(item => !this.canMergeIntoExistingRow(live, item)).map(item => item.item_id));
    const merge = mergeEditedOrderItem(editedItems, target.item_id, live.business_id, protectedIds);
    const nextItems = merge.items;
    const inventoryId = target.source === "inventario" ? target.inventory_id || null : null;
    const delta = inventoryId ? nextQty - this.itemQuantity(target) : 0;
    if (inventoryId && delta > 0) {
      const reservation = await this.commitOrderMutationWithInventoryReservation({
        orderId: order.order_id,
        orderItemId: target.item_id,
        inventoryId,
        itemTitle: updated.title,
        qty: delta,
        mutateOrder: () => this.orders.updateItems(order.order_id, nextItems, live.items || []),
      });
      if (reservation) {
        await this.logOrderEventBestEffort(order.order_id, "INVENTORY_RESERVED", `Reserva inventario: ${updated.title}`, {
          inventoryId,
          qty: delta,
          idempotencyKey: reservation.reserveKey,
        });
      }
    } else {
      await this.orders.updateItems(order.order_id, nextItems, live.items || []);
      if (inventoryId && delta < 0) {
        const releaseQty = Math.abs(delta);
        const mutationToken = this.nextInventoryMutationToken();
        const releaseKey = this.buildInventoryMutationKey(
          "release",
          order.order_id,
          target.item_id,
          inventoryId,
          releaseQty,
          mutationToken,
        );
        try {
          await this.inventory.releaseReservation({
            sku: inventoryId,
            qty: releaseQty,
            orderId: order.order_id,
            orderItemId: target.item_id,
            idempotencyKey: releaseKey,
          });
        } catch (releaseError) {
          try {
            await this.orders.updateItems(order.order_id, live.items || [], nextItems);
          } catch {
            throw new Error(
              "La cantidad del pedido cambió, pero no se pudo liberar el inventario. Revisa este artículo antes de continuar.",
            );
          }
          throw releaseError;
        }
        await this.logOrderEventBestEffort(order.order_id, "INVENTORY_RESERVATION_RELEASED", `Liberación inventario: ${updated.title}`, {
          inventoryId,
          qty: releaseQty,
          idempotencyKey: releaseKey,
        });
      }
    }

    await this.logOrderEventBestEffort(order.order_id, "ITEM_UPDATED", `Item editado: ${updated.title}`, {
      itemId: target.item_id,
      prevVariant: target.variant ?? null,
      prevColor: target.color ?? null,
      prevQty: this.itemQuantity(target),
      nextQty,
      mergedItemIds: merge.mergedItemIds,
      mergedQuantity: merge.addedQuantity,
      savedQty: nextItems.find(item => item.item_id === target.item_id)?.quantity ?? nextQty,
      previousClientaPrice: target.price_clienta ?? null,
      nextClientaPrice: updated.price_clienta ?? null,
      ...this.orderItemPriceAuditMeta(updated),
    });

    if (updated.source === "manual") {
      void this.manualHistory.record({
        title: updated.title,
        variant: updated.variant || "",
        color: updated.color || "",
        image_url: updated.image_url ?? this.selectedPreview()?.image ?? null,
        price_public: updated.price_public ?? null,
        price_clienta: updated.price_clienta ?? null,
        price_cost: updated.price_cost ?? null,
      }, order.business_id);
    }

    this.resetAddItemForm();
    this.addItemModalOpen.set(false);
    await this.refreshEvents().catch(() => undefined);
    this.showActionToast(merge.mergedItemIds.length ? "Producto actualizado y cantidades sumadas." : "Producto actualizado.");
  }

  private buildOrderItemFromForm(
    itemId: string,
    source: "catalogo" | "inventario" | "manual",
    state: OrderItemState,
    extra?: Partial<OrderItem>,
  ): OrderItem {
    const businessId = this.orderBusinessId();
    const sourceBusinessId: BusinessId = this.crossBusinessCatalogMode() ? "catalogo" : businessId;
    const selectedImportedProduct = source === "catalogo" ? this.selectedCatalogProduct() : null;
    const warningReason = selectedImportedProduct ? this.priceWarningAckReason() : null;
    const priceAudit = selectedImportedProduct || this.isManualGift() || (this.isManualBelowCost() && this.manualBelowCostAuthorized())
      ? this.catalogPriceAudit()
      : null;
    const productRefType =
      source === "manual"
        ? "manual"
        : source === "inventario"
          ? "inventory_item"
          : sourceBusinessId === "catalogo"
            ? "catalog_product"
            : "normalized_listing";
    const base: OrderItem = {
      item_id: itemId,
      business_id: businessId,
      source_business_id: this.crossBusinessCatalogMode() ? "catalogo" : null,
      title: this.newItemTitle().trim(),
      variant: this.newItemVariant().trim() || null,
      color: this.newItemColor().trim() || null,
      quantity: this.normalizedNewItemQty(),
      source,
      product_ref_type: productRefType,
      state,
      confirmation_state: "pending",
      confirmed_qty: null,
      supplier_id: source === "manual" ? null : this.newItemSupplierId(),
      product_id: source === "manual" ? null : this.newItemProductId(),
      variant_id: source === "manual" ? null : this.newItemVariantId(),
      sku: source === "manual" ? null : this.newItemSku(),
      price_clienta: this.newItemPriceClienta(),
      price_public: this.newItemPricePublic(),
      price_cost: this.newItemPriceCost(),
      price_cost_override: this.newItemCostEdited(),
      price_source_import_id: selectedImportedProduct?.last_price_import_id || selectedImportedProduct?.last_import_id || null,
      price_source_imported_at: selectedImportedProduct?.last_price_imported_at || selectedImportedProduct?.last_imported_at || null,
      price_warning_ack_at: warningReason ? new Date().toISOString() : null,
      price_warning_reason: warningReason,
      ...(priceAudit || {}),
      discount_pct: this.resolveItemDiscountPct(),
      inventory_id: source === "inventario" ? this.newItemInventoryId() : null,
      image_url: this.selectedPreview()?.image || null,
      ...(source === "catalogo"
        ? this.catalogProvisionalOrderItemMeta(selectedImportedProduct?.product_id || this.newItemProductId())
        : {}),
    };
    return { ...base, ...(extra || {}) };
  }

  private async prepareProvisionalItemImage(orderId: string, itemId: string): Promise<void> {
    const file = this.pendingNewItemImageFile();
    if (!file || !this.addItemProvisionalOption()) return;
    const imageUrl = await this.orders.uploadOrderItemDraftImage(orderId, itemId, file);
    this.selectedPreview.update((preview) => preview ? { ...preview, image: imageUrl } : preview);
    this.addItemProvisionalOption.update((option) => option ? { ...option, imageUrl, uploadedFile: null } : option);
    this.pendingNewItemImageFile.set(null);
  }

  private catalogProvisionalOrderItemMeta(baseProductId: string | null, existing?: OrderItem): Partial<OrderItem> {
    const option = this.addItemProvisionalOption();
    if (!option) {
      if (existing?.catalog_option_status !== "pending_review") return {};
      return {
        catalog_option_status: "pending_review",
        catalog_option_base_product_id: existing?.catalog_option_base_product_id || null,
        catalog_option_image_source: existing?.catalog_option_image_source || null,
        catalog_option_requested_at: existing?.catalog_option_requested_at || null,
      };
    }
    return {
      catalog_option_status: "pending_review",
      catalog_option_base_product_id: baseProductId,
      catalog_option_image_source: option.uploadedFileName ? "upload" : "catalog",
      catalog_option_requested_at: new Date().toISOString(),
    };
  }

  private orderItemPriceAuditMeta(item: OrderItem): Record<string, unknown> {
    const snapshot = { itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null };
    if (!item.price_selected_tier) return snapshot;
    return {
      ...snapshot,
      priceSelectedTier: item.price_selected_tier,
      priceOverrideReason: item.price_override_reason || null,
      priceOverrideBy: item.price_override_by || null,
      priceOverrideAt: item.price_override_at || null,
      priceOverrideFrom: item.price_override_from ?? null,
      priceOverrideTo: item.price_override_to ?? item.price_clienta ?? null,
      priceOverrideBelowCost: Boolean(item.price_override_below_cost),
    };
  }

  private async ensureSelectedCatalogProductImage(): Promise<string | null> {
    return this.ensureCatalogProductImage(this.selectedCatalogProduct());
  }

  private async ensureCatalogProductImage(product: CatalogProduct | null): Promise<string | null> {
    if (!product || this.orderBusinessId() !== "catalogo") return this.selectedPreview()?.image || null;
    const currentImage = (this.selectedPreview()?.image || product.image_url || "").trim();
    if (currentImage) return currentImage;
    const provider = this.catalogProductImageProvider(product);
    if (!provider) return null;
    const providerLabel = provider === "cklass" ? "CKLASS" : "Impuls";

    try {
      const result = provider === "cklass"
        ? await this.catalogProducts.resolveCklassImage(product)
        : await this.catalogProducts.resolveImpulsImage(product);
      const imageUrl = String(result.image_url || result.images?.[0] || "").trim();
      if (!imageUrl) {
        this.showActionToast("No se encontró imagen para este producto, pero se agregó al pedido.");
        return null;
      }

      const updated: CatalogProduct = {
        ...product,
        image_url: imageUrl,
        image_storage_path: result.image_storage_path || product.image_storage_path,
        image_status: "FETCHED",
        image_provider: provider === "cklass" ? "CKLASS" : "impuls",
      };
      this.selectedCatalogProduct.set(updated);
      this.selectedPreview.update((preview) => preview ? { ...preview, image: imageUrl } : preview);
      this.selectedPreviewHasColorImage.set(true);
      return imageUrl;
    } catch (error) {
      this.showActionToast(`No se pudo obtener imagen de ${providerLabel}; se agregara sin imagen.`);
      return null;
    }
  }

  private catalogProductImageProvider(product: CatalogProduct): "impuls" | "cklass" | null {
    const providerText = [
      product.supplier_name,
      product.supplier_id,
      product.image_provider,
      product.brand_name,
    ].map((value) => this.compactProviderText(value)).join(" ");
    if (providerText.includes("cklass") || product.image_key?.startsWith("CKLASS|") || product.cklass_model) return "cklass";
    if (providerText.includes("impuls") || product.impuls_product_id) return "impuls";
    return null;
  }

  private compactProviderText(value: unknown): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  private canMergeIntoExistingRow(order: Order, existing: OrderItem): boolean {
    if (!canMergePendingOrderItem(existing)) return false;
    // Sin las líneas de proveedor no se puede saber si el renglón ya se pidió: no fusionar.
    if (!this.supplierOpsReady()) return false;
    if (this.itemPackedQty(order, existing.item_id) > 0) return false;
    if (this.supplierOperations.rows().some(row => row.order_id === order.order_id && row.order_item_id === existing.item_id)) return false;
    return true;
  }

  private isSamePendingProduct(existing: OrderItem, incoming: OrderItem): boolean {
    return canMergePendingOrderItem(existing) && sameOrderItemProduct(existing, incoming, this.orderBusinessId());
  }

  private normalizeText(value: string | null | undefined): string {
    return (value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();
  }

  private isCompatibleVariant(left: string | null | undefined, right: string | null | undefined): boolean {
    const a = this.normalizeText(left);
    const b = this.normalizeText(right);
    return a === b || !a || !b;
  }

  private async patchLateAdditionStatus(
    order: Order,
    item: OrderItem,
    status: "pending" | "arrived" | "missing" | "damaged",
  ): Promise<void> {
    if (!this.isLateAddedItem(item)) return;
    const live = this.orders.getById(order.order_id) || order;
    const nextItems = (live.items || []).map((row) =>
      row.item_id === item.item_id ? { ...row, late_addition_status: status } : row,
    );
    await this.orders.updateItems(order.order_id, nextItems, live.items || []);
  }

  private async ensureManualItemReservedInInventory(order: Order, item: OrderItem, qty: number): Promise<string> {
    const inventoryId = (item.inventory_id || "").trim() || this.buildManualOrderInventoryId(item);
    const inboundKey = `manual_inbound_${order.order_id}_${item.item_id}_${inventoryId}_${qty}`;
    const reserveKey = this.buildInventoryMutationKey("reserve", order.order_id, item.item_id, inventoryId, qty);
    // Entrada y reserva en una sola transacción (FIX 03B-1): ninguna otra sesión puede
    // apartar estas piezas para otro pedido entre ambos pasos.
    await this.inventory.receiveInbound({
      sku: inventoryId,
      qty,
      unit_price: item.price_cost ?? null,
      supplierOperationId: `manual-${order.order_id}-${item.item_id}`,
      lineId: item.item_id,
      idempotencyKey: inboundKey,
      title: item.title,
      supplier_id: null,
      variant_name: item.variant || null,
      color_name: item.color || null,
      image_url: item.image_url || null,
      notes: `Alta automática desde artículo manual del pedido ${order.order_id}.`,
      receipt_reason: `Alta desde pedido manual ${order.order_id}`,
      reserveFor: {
        orderId: order.order_id,
        orderItemId: item.item_id,
        qty,
        idempotencyKey: reserveKey,
        allocation: { source: "manual_item" },
      },
    });
    await this.orders.logEvent(order.order_id, "INVENTORY_RESERVED", `Artículo manual registrado y reservado: ${item.title}`, {
      itemId: item.item_id,
      inventoryId,
      qty,
      idempotencyKey: reserveKey,
    });
    return inventoryId;
  }

  private linkManualItemToInventory(item: OrderItem, inventoryId: string, qty: number): OrderItem {
    return {
      ...item,
      source: "inventario",
      product_ref_type: "inventory_item",
      inventory_id: inventoryId,
      sku: item.sku || inventoryId,
      state: "reservado_inventario",
      confirmation_state: "confirmed",
      confirmed_qty: qty,
    };
  }

  private buildManualOrderInventoryId(item: OrderItem): string {
    const seed = [
      item.title || "producto",
      item.variant || "",
      item.color || "",
    ].join("-");
    const slug = this.slugifyForInventory(seed || item.item_id).slice(0, 54) || "producto";
    return `inv-manual-${slug}`;
  }

  private async ensureLateArrivalReservedInInventory(order: Order, item: OrderItem, qty: number): Promise<string | null> {
    if (qty <= 0) return item.inventory_id || null;
    if (item.source === "inventario" && item.inventory_id) {
      return item.inventory_id;
    }

    if (this.isSupplierManagedItem(item)) {
      const current = this.orders.getById(order.order_id) || order;
      const withConfirmed: OrderItem[] = (current.items || []).map((row): OrderItem =>
        row.item_id === item.item_id
          ? { ...row, confirmation_state: "confirmed" as const, confirmed_qty: qty }
          : row,
      );
      await this.orders.updateItems(order.order_id, withConfirmed, current.items || []);
      const refreshed = this.orders.getById(order.order_id) || { ...order, items: withConfirmed };
      await this.supplierOperations.upsertFromConfirmedOrder(refreshed, this.customerName(refreshed));
      await this.supplierOperations.updateStatus(this.supplierOpId(order, item), "recibido");
      const latestOp = this.supplierOperationForItem(order, item);
      return latestOp?.inventory_item_id || item.inventory_id || null;
    }

    const inventoryId = (item.inventory_id || "").trim() || this.buildLateArrivalInventoryId(item);
    const inboundKey = `late_inbound_${order.order_id}_${item.item_id}_${inventoryId}_${qty}`;
    const reserveKey = this.buildInventoryMutationKey("reserve", order.order_id, item.item_id, inventoryId, qty);
    await this.inventory.receiveInbound({
      sku: inventoryId,
      qty,
      unit_price: item.price_cost ?? null,
      supplierOperationId: `late-${order.order_id}-${item.item_id}`,
      lineId: item.item_id,
      idempotencyKey: inboundKey,
      title: item.title,
      supplier_id: item.supplier_id ?? null,
      variant_name: item.variant || null,
      color_name: item.color || null,
      image_url: item.image_url || null,
      reserveFor: {
        orderId: order.order_id,
        orderItemId: item.item_id,
        qty,
        idempotencyKey: reserveKey,
        allocation: { source: "late_arrival", supplierId: item.supplier_id ?? null },
      },
    });
    await this.orders.logEvent(order.order_id, "INVENTORY_RESERVED", `Reserva inventario (llegada manual): ${item.title}`, {
      itemId: item.item_id,
      inventoryId,
      qty,
      idempotencyKey: reserveKey,
    });
    return inventoryId;
  }

  private buildLateArrivalInventoryId(item: OrderItem): string {
    const seed = [
      item.supplier_id || "manual",
      item.product_id || item.title || "producto",
      item.variant || "",
      item.color || "",
    ].join("-");
    const slug = this.slugifyForInventory(seed || item.item_id).slice(0, 54) || "producto";
    return `inv-late-${slug}`;
  }

  private slugifyForInventory(value: string): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  private async reconcileSupplierOperationOnItemRemoval(order: Order, item: OrderItem): Promise<void> {
    const row = await this.supplierOperations.getByOrderItem(order.order_id, item.item_id);
    if (!row) return;

    const supplierName = row.supplier_name || this.supplierNameById(row.supplier_id) || "proveedor";
    const productName = item.title || row.title || "Este producto";

    if (row.status === "por_levantar") {
      await this.supplierOperations.deleteLine(row.op_id, { releaseReservation: true });
      return;
    }

    if (row.status === "levantado") {
      const canCancel = await this.showPopupConfirm(
        `"${productName}" ya esta solicitado con ${supplierName}.\n\n` +
        `¿Pudiste cancelarlo con proveedor?\n\n` +
        `Aceptar: Cancelar orden con proveedor.\n` +
        `Cancelar: No se pudo cancelar; cuando llegue entrara a inventario sin apartarse para este pedido.`,
        {
          title: "Confirmar cancelacion con proveedor",
          confirmLabel: "Si, se cancelo",
          cancelLabel: "No, sigue en camino",
        },
      );
      if (canCancel) {
        await this.supplierOperations.deleteLine(row.op_id, { releaseReservation: true });
      } else {
        await this.supplierOperations.detachLineFromOrder(row.op_id, { releaseReservation: true });
      }
      return;
    }

    if (row.status === "en_camino") {
      const willArrive = await this.showPopupConfirm(
        `"${productName}" esta marcado EN CAMINO con ${supplierName}.\n\n` +
        `¿Confirmas que si va a llegar?`,
        {
          title: "Producto en camino",
          confirmLabel: "Si, si llegara",
          cancelLabel: "No, cancelar con proveedor",
        },
      );
      if (willArrive) {
        await this.supplierOperations.detachLineFromOrder(row.op_id, { releaseReservation: true });
      } else {
        await this.supplierOperations.deleteLine(row.op_id, { releaseReservation: true });
      }
      return;
    }

    if (row.status === "recibido") {
      const wasReceived = await this.showPopupConfirm(
        `"${productName}" esta marcado como RECIBIDO en bodega.\n\n` +
        `¿Se recibio exitosamente?\n\n` +
        `Aceptar: Fue recibido.\n` +
        `Cancelar: Nunca se recibio; se revertira inventario si esta dado de alta por esta recepcion.`,
        {
          title: "Producto recibido en bodega",
          confirmLabel: "Si, fue recibido",
          cancelLabel: "No, revertir recepcion",
        },
      );
      if (wasReceived) {
        await this.supplierOperations.detachLineFromOrder(row.op_id, { releaseReservation: true });
      } else {
        await this.supplierOperations.deleteLine(row.op_id, {
          releaseReservation: true,
          rollbackReceivedInventory: true,
        });
      }
      return;
    }

    await this.supplierOperations.detachLineFromOrder(row.op_id, { releaseReservation: true });
  }

  async removeItem(order: Order | null, item: OrderItem) {
    if (!order) return;
    if (!this.canEditItems(order)) return;
    const packedQty = this.itemPackedQty(order, item.item_id);
    const prompt = packedQty > 0
      ? `Quitar "${item.title}" del pedido?\n\nSe sacarán ${packedQty} pieza(s) de las cajas antes de eliminarlo.`
      : `Quitar "${item.title}" del pedido?`;
    const ok = await this.showPopupConfirm(prompt, {
      title: "Quitar producto",
      confirmLabel: "Quitar",
      cancelLabel: "Cancelar",
      danger: true,
    });
    if (!ok) return;
    this.closeProductMenus();

    if (packedQty > 0) {
      await this.detachItemFromPackages(order, item, "PRODUCT_REMOVED");
    }

    await this.reconcileSupplierOperationOnItemRemoval(order, item);

    if (item.source === "inventario" && item.inventory_id) {
      const releaseKey = this.buildInventoryMutationKey("release", order.order_id, item.item_id, item.inventory_id, item.quantity);
      await this.inventory.releaseReservation({
        sku: item.inventory_id,
        qty: item.quantity,
        orderId: order.order_id,
        orderItemId: item.item_id,
        idempotencyKey: releaseKey,
      });
      await this.orders.logEvent(order.order_id, "INVENTORY_RESERVATION_RELEASED", `Liberación inventario: ${item.title}`, {
        inventoryId: item.inventory_id,
        qty: item.quantity,
        idempotencyKey: releaseKey,
      });
    }

    const live = this.orders.getById(order.order_id) || order;
    const nextItems = (live.items || []).filter((row) => row.item_id !== item.item_id);
    await this.orders.updateItems(order.order_id, nextItems, live.items || []);
    await this.orders.syncDerivedStatus(order.order_id).catch(() => null);
    await this.orders.logEvent(order.order_id, "ITEM_REMOVED", `Item removido: ${item.title}`, {
      itemTitle: item.title, variant: item.variant ?? null, color: item.color ?? null,
      itemId: item.item_id,
    });
    this.showActionToast(`"${item.title}" eliminado del pedido.`);
  }

  private async detachItemFromPackages(order: Order, item: OrderItem, reason: string): Promise<void> {
    const packedQty = this.itemPackedQty(order, item.item_id);
    if (packedQty <= 0) return;

    const nextPackages = (order.packages || [])
      .map((pkg) => {
        const nextEntries = this.packageItems(pkg).filter((entry) => entry.orderItemId !== item.item_id);
        return this.patchPackage(pkg, { items: nextEntries, item_ids: nextEntries.map((entry) => entry.orderItemId) });
      })
      .filter((pkg) => this.packageHasItems(pkg));

    await this.orders.updatePackages(order.order_id, nextPackages);
    this.syncActiveOpenBoxAfterPackages(nextPackages, this.activeOpenBoxId());
    await this.orders.logEvent(order.order_id, "ITEM_REMOVED_FROM_PACKAGES", `Producto removido de cajas: ${item.title}`, {
      itemId: item.item_id,
      packedQty,
      reason,
    });
  }

  async pickInventory(item: InventoryItem) {
    if (this.inventoryAvailableQty(item) <= 0) {
      await this.showInventoryBlockedAlert(item);
      this.selectedPreview.set(null);
      this.newItemInventoryId.set(null);
      this.selectedInventoryItemSnapshot.set(null);
      this.selectedInventoryAvailableOverride.set(null);
      this.lockItemFields.set(false);
      this.showProductList.set(true);
      this.focusProductSearchInput();
      return;
    }
    const image = item.image_urls?.[0] || null;
    const costo = item.unit_price || null;
    const final = costo !== null ? Number((costo * 2).toFixed(2)) : null;
    this.newItemTitle.set(item.title);
    this.newItemVariant.set(item.variant_name || item.size_label || "");
    this.newItemColor.set(item.color_name || "");
    this.newItemPricePublic.set(final);
    this.newItemPriceClienta.set(this.computeClientaPrice(final));
    this.newItemPriceCost.set(costo);
    this.newItemDiscount.set(computeDiscountPctFromPrices(final, this.newItemPriceClienta()));
    this.updatePriceDraftFromSignals();
    this.newItemSource.set("inventario");
    this.newItemSearch.set("");
    this.newItemInventoryId.set(item.inventory_id);
    this.selectedInventoryItemSnapshot.set(item);
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(item.supplier_id || null);
    this.newItemProductId.set(item.inventory_id || null);
    this.newItemSku.set(item.sku || item.inventory_id || null);
    this.newItemVariantId.set(item.variant_id || null);
    this.showProductList.set(false);
    this.lockItemFields.set(true);
    this.catalogVariantOptions.set([]);
    this.catalogColorOptions.set([]);
    this.supplierDiscountPct.set(null);
    this.supplierDiscountLabel.set(null);
    this.selectedPreviewHasColorImage.set(Boolean(image));
    this.selectedPreview.set({
      title: item.title,
      variant: this.newItemVariant(),
      color: this.newItemColor(),
      image,
      source: "Inventario",
    });
    this.selectedCatalogDoc.set(null);
    this.clearAddItemCatalogSourceImages();
    this.selectedCatalogProduct.set(null);
    this.selectedCatalogSearchResult.set(null);
    this.captureOfficialAddItemOption();
    this.focusSelectedProductOptions();
  }

  pickCatalog(doc: NormalizedListingDoc, variant: any, color: string) {
    const listing = doc.listing || { items: [] } as any;
    const variants = (listing.items || []).map((it: any) => it.variant_name || "Sin variante");
    const colors = this.getVariantColors(variant);
    const selectedColor = color || colors[0] || "";
    const prices = this.getVariantPriceSet(variant);
    const colorImage = this.resolveColorImage(doc, selectedColor);
    const image = colorImage || variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
    this.newItemTitle.set(listing.title || "Producto sin nombre");
    this.newItemVariant.set(variant?.variant_name || variants[0] || "");
    this.newItemColor.set(selectedColor);
    this.newItemPricePublic.set(prices.final);
    this.newItemPriceClienta.set(this.computeClientaPrice(prices.final));
    this.newItemPriceCost.set(prices.costo);
    this.newItemDiscount.set(computeDiscountPctFromPrices(prices.final, this.newItemPriceClienta()));
    this.updatePriceDraftFromSignals();
    this.newItemSource.set("catalogo");
    this.newItemSearch.set("");
    this.newItemInventoryId.set(null);
    this.selectedInventoryItemSnapshot.set(null);
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(doc.supplier_id || null);
    this.newItemProductId.set(doc.normalized_id || null);
    this.newItemSku.set(String(variant?.sku || "").trim() || null);
    this.newItemVariantId.set(String(variant?.variant_id || "").trim() || null);
    this.showProductList.set(false);
    this.lockItemFields.set(true);
    this.catalogVariantOptions.set([...new Set(variants)]);
    this.catalogColorOptions.set(colors);
    this.supplierDiscountPct.set(null);
    this.supplierDiscountLabel.set(null);
    this.selectedPreviewHasColorImage.set(Boolean(colorImage));
    this.selectedPreview.set({
      title: this.newItemTitle(),
      variant: this.newItemVariant(),
      color: this.newItemColor(),
      image,
      source: "Catálogo",
    });
    this.selectedCatalogDoc.set(doc);
    void this.loadAddItemCatalogSourceImages(doc);
    this.selectedCatalogProduct.set(null);
    this.selectedCatalogSearchResult.set(null);
    this.captureOfficialAddItemOption();
    this.focusSelectedProductOptions();
  }

  pickCatalogProduct(product: CatalogProduct, result: CatalogProductSearchResult | null = null) {
    this.applyCatalogProductSelection(product, result);
  }

  private applyCatalogProductSelection(
    product: CatalogProduct,
    result: CatalogProductSearchResult | null = null,
    focusOptions = true,
  ) {
    const clientaPrice = product.prices.clienta ?? product.price_clienta;
    const costPrice = product.prices.cost ?? product.price_cost;
    const defaultTier: CatalogPriceTier = clientaPrice !== null && clientaPrice !== undefined
      ? "clienta"
      : "manual";
    this.newItemTitle.set(product.name || product.primary_barcode || product.sku || "Producto sin nombre");
    this.newItemVariant.set(product.size || "");
    this.newItemColor.set(product.color || "");
    this.newItemPricePublic.set(null);
    this.newItemPriceClienta.set(clientaPrice);
    this.newItemPriceCost.set(costPrice);
    this.newItemDiscount.set(null);
    this.catalogPriceTier.set(defaultTier);
    this.priceOverrideReason.set("");
    this.priceOverrideError.set(null);
    this.updatePriceDraftFromSignals();
    this.newItemSource.set("catalogo");
    this.newItemSearch.set("");
    this.newItemInventoryId.set(null);
    this.selectedInventoryItemSnapshot.set(null);
    this.selectedInventoryAvailableOverride.set(null);
    this.newItemSupplierId.set(product.supplier_id || null);
    this.newItemProductId.set(product.product_id);
    this.newItemSku.set(product.primary_barcode || product.sku || product.supplier_sku || null);
    this.newItemVariantId.set(null);
    this.showProductList.set(false);
    this.lockItemFields.set(true);
    this.catalogVariantOptions.set([]);
    this.catalogColorOptions.set([]);
    this.supplierDiscountPct.set(null);
    this.supplierDiscountLabel.set(null);
    this.selectedPreviewHasColorImage.set(Boolean(product.image_url));
    this.selectedPreview.set({
      title: this.newItemTitle(),
      variant: this.newItemVariant(),
      color: this.newItemColor(),
      image: product.image_url || null,
      source: "Catálogo",
    });
    this.selectedCatalogDoc.set(null);
    this.clearAddItemCatalogSourceImages();
    this.selectedCatalogProduct.set(product);
    this.selectedCatalogSearchResult.set(result);
    this.catalogProductSuggestions.set([]);
    const reason = this.catalogProductPriceWarningReason(product);
    this.priceWarningAckReason.set(null);
    this.priceWarningReason.set(reason);
    this.priceWarningLatestImportLabel.set(this.latestSupplierImportLabel(product));
    this.captureOfficialAddItemOption();
    if (focusOptions) this.focusSelectedProductOptions();
  }

  private focusSelectedProductOptions(): void {
    setTimeout(() => this.addItemProductSelection?.focusOptionPicker(), 0);
  }

  private captureOfficialAddItemOption(): void {
    this.addItemProvisionalOption.set(null);
    this.addItemProvisionalEditorOpen.set(false);
    this.pendingNewItemImageFile.set(null);
    this.officialItemVariant.set(this.newItemVariant());
    this.officialItemColor.set(this.newItemColor());
    this.officialItemImage.set(this.selectedPreview()?.image || null);
    this.officialItemVariantId.set(this.newItemVariantId());
  }

  private sameText(left: string | null | undefined, right: string | null | undefined): boolean {
    return String(left || "").trim().toLocaleLowerCase("es-MX") === String(right || "").trim().toLocaleLowerCase("es-MX");
  }

  private catalogProductPriceWarningReason(product: CatalogProduct | null): string | null {
    if (!product) return null;
    if (product.reverted_from_import_id) return "Este producto viene de una importacion revertida.";
    const cost = product.prices.cost ?? product.price_cost;
    if (cost === null || cost <= 0) return "Este producto no tiene un costo válido.";
    const clienta = product.prices.clienta ?? product.price_clienta;
    if (clienta === null) return "Este producto no tiene precio clienta.";
    if (product.needs_price_review || product.price_health_flags?.includes("large_price_change") || product.last_import_status === "price_review") {
      return "Este producto tuvo un cambio fuerte de precio en su ultima importacion.";
    }
    const latest = this.latestCompletedFullImportForSupplier(product.supplier_id);
    const productImportId = product.last_price_import_id || product.last_import_id || null;
    if (latest && productImportId && latest.job_id !== productImportId) {
      return "Este producto no se actualizo en la ultima importacion completa del proveedor.";
    }
    if (latest && !productImportId) return "Este producto no tiene historial de importacion de precio.";
    return null;
  }

  private latestCompletedFullImportForSupplier(supplierId: string | null | undefined) {
    if (!supplierId) return null;
    return this.catalogImportJobs.completedJobs()
      .filter((job) => job.supplier_id === supplierId && job.import_mode === "full" && job.rollback_status !== "completed")
      .sort((a, b) => this.toMillis(b.completed_at || b.updated_at) - this.toMillis(a.completed_at || a.updated_at))[0] || null;
  }

  private latestSupplierImportLabel(product: CatalogProduct | null): string | null {
    const latest = this.latestCompletedFullImportForSupplier(product?.supplier_id);
    if (!latest) return null;
    return `${latest.file_name} · ${this.dateShort(latest.completed_at || latest.updated_at)}`;
  }

  private async confirmCatalogPriceWarningIfNeeded(): Promise<boolean> {
    const product = this.selectedCatalogProduct();
    const reason = this.catalogProductPriceWarningReason(product);
    if (!product || !reason || this.priceWarningAckReason() === reason) return true;
    this.priceWarningProduct.set(product);
    this.priceWarningReason.set(reason);
    this.priceWarningLatestImportLabel.set(this.latestSupplierImportLabel(product));
    this.priceWarningOpen.set(true);
    const decision = await new Promise<"review" | "use" | "cancel">((resolve) => {
      this.priceWarningResolver = resolve;
    });
    this.priceWarningResolver = null;
    this.priceWarningOpen.set(false);
    if (decision === "use") {
      this.priceWarningAckReason.set(reason);
      return true;
    }
    return false;
  }

  resolvePriceWarning(decision: "review" | "use" | "cancel"): void {
    this.priceWarningResolver?.(decision);
    this.priceWarningResolver = null;
    this.priceWarningOpen.set(false);
  }

  closeProductListSoon() {
    if (this.suppressProductBlur()) {
      this.suppressProductBlur.set(false);
      return;
    }
    setTimeout(() => this.showProductList.set(false), 120);
  }

  beginProductPick() {
    this.suppressProductBlur.set(true);
  }

  onVariantChange(value: string) {
    this.newItemVariant.set(value);
    const doc = this.selectedCatalogDoc();
    if (!doc) return;
    const listing: any = doc.listing || { items: [] };
    const variant = (listing.items || []).find((it: any) => it.variant_name === value) || null;
    if (!variant) return;
    this.newItemVariantId.set(String(variant?.variant_id || "").trim() || null);
    // Al EDITAR un artículo, cambiar talla no reescribe sus precios: son los pactados en
    // el pedido. Solo al agregar se toman los precios de la variante del catálogo.
    if (!this.isEditMode()) {
      const prices = this.getVariantPriceSet(variant);
      this.newItemPricePublic.set(prices.final);
      this.newItemPriceClienta.set(this.computeClientaPrice(prices.final));
      this.newItemPriceCost.set(prices.costo);
      this.updatePriceDraftFromSignals();
    }

    const colors = this.getVariantColors(variant);
    this.catalogColorOptions.set(colors);
    const currentColor = this.newItemColor().trim();
    if (colors.length > 0) {
      const nextColor = colors.find((c: string) => c.toLowerCase() === currentColor.toLowerCase()) || colors[0];
      this.newItemColor.set(nextColor);
    }
    const selectedColor = this.newItemColor().trim();
    const colorImage = this.resolveColorImage(doc, selectedColor);
    const image = colorImage || variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
    const hasColorImage = Boolean(colorImage);
    this.selectedPreviewHasColorImage.set(hasColorImage);
    this.selectedPreview.update((prev) =>
      prev
        ? {
            ...prev,
            variant: value,
            color: selectedColor,
            image,
          }
        : prev
    );
  }

  onColorChange(value: string) {
    this.newItemColor.set(value);
    const doc = this.selectedCatalogDoc();
    if (!doc) return;
    const listing: any = doc.listing || { items: [] };
    const variant = (listing.items || []).find((it: any) => (it.variant_name || "") === this.newItemVariant()) || null;
    const colorImage = this.resolveColorImage(doc, value);
    const image = colorImage || variant?.image_url || doc.cover_images?.[0] || doc.preview_image_url || null;
    const hasColorImage = Boolean(colorImage);
    this.selectedPreviewHasColorImage.set(hasColorImage);
    this.selectedPreview.update((prev) =>
      prev
        ? {
            ...prev,
            color: value,
            image,
          }
        : prev
    );
  }

  private getVariantColors(variant: any): string[] {
    const fromColorStock = (variant?.color_stock || []).map((entry: any) => entry?.color_name);
    const fromColorNames = Array.isArray(variant?.color_names) ? variant.color_names : [];
    const fromLegacy = Array.isArray(variant?.colors) ? variant.colors : [];
    const all = [...fromColorStock, ...fromColorNames, ...fromLegacy, variant?.color]
      .map((value) => (typeof value === "string" ? value.trim() : ""))
      .filter(Boolean);
    return Array.from(new Set(all));
  }

  private resolveColorImage(doc: NormalizedListingDoc, colorName: string | null | undefined): string | null {
    const target = (colorName || "").trim().toLowerCase();
    if (!target) return null;
    return (
      (doc.product_colors || []).find((c) => (c.name || "").trim().toLowerCase() === target)?.image_url || null
    );
  }

  private async loadAddItemCatalogSourceImages(doc: NormalizedListingDoc): Promise<void> {
    const request = ++this.catalogSourceImagesRequest;
    this.selectedCatalogSourceImages.set([]);

    try {
      const sourceUrls = await this.catalog.getRawPostImageUrls(doc.raw_post_id || "");
      if (
        request !== this.catalogSourceImagesRequest
        || this.selectedCatalogDoc()?.normalized_id !== doc.normalized_id
      ) return;

      const excludedUrls = new Set(
        (doc.review?.excluded_image_urls || [])
          .map((url) => String(url || "").trim())
          .filter(Boolean),
      );
      this.selectedCatalogSourceImages.set(
        Array.from(new Set(sourceUrls.map((url) => url.trim()).filter((url) => url && !excludedUrls.has(url)))),
      );
    } catch {
      if (request === this.catalogSourceImagesRequest) this.selectedCatalogSourceImages.set([]);
    }
  }

  private clearAddItemCatalogSourceImages(): void {
    this.catalogSourceImagesRequest += 1;
    this.selectedCatalogSourceImages.set([]);
  }

  private getVariantPriceSet(variant: any): { final: number | null; clienta: number | null; costo: number | null } {
    const prices = variant?.prices;
    if (Array.isArray(prices)) {
      const amount = prices[0]?.amount;
      return {
        final: typeof amount === "number" ? amount : null,
        clienta: null,
        costo: null,
      };
    }
    if (prices && typeof prices === "object") {
      return {
        final: typeof prices.precio_final === "number" ? prices.precio_final : null,
        clienta: typeof prices.precio_clienta === "number" ? prices.precio_clienta : null,
        costo: typeof prices.precio_costo === "number" ? prices.precio_costo : null,
      };
    }
    return { final: null, clienta: null, costo: null };
  }

  catalogBasePrice(tier: "clienta"): number | null {
    const product = this.selectedCatalogProduct();
    if (!product) return null;
    return product.prices.clienta ?? product.price_clienta;
  }

  catalogPriceMarginLabel(): string {
    const price = this.newItemPriceClienta();
    const cost = this.newItemPriceCost();
    if (price === null || cost === null || cost <= 0) return "Margen no disponible";
    const amount = Number((price - cost).toFixed(2));
    const percent = Number(((amount / cost) * 100).toFixed(1));
    const sign = percent > 0 ? "+" : "";
    return `Margen: ${sign}${percent}% (${this.formatCurrency(amount)})`;
  }

  priceOverrideNeedsReason(): boolean {
    return !!this.selectedCatalogProduct()
      && ((!this.crossBusinessCatalogMode() && this.catalogPriceTier() === "manual") || this.isClientaBelowCosto());
  }

  canAuthorizeBelowCost(): boolean {
    return this.authz.canCap("cap.orders.price_below_cost");
  }

  isManualBelowCost(): boolean {
    const clientaPrice = this.newItemPriceClienta();
    const costPrice = this.newItemPriceCost();
    // Al editar un item existente sin producto de catalogo cargado (inventario,
    // catalogo sin resolver) no hay otro flujo de autorizacion: se usa este.
    const usesManualAuthorization = this.isManualSource()
      || (this.isEditMode() && !this.selectedCatalogProduct());
    return usesManualAuthorization
      && clientaPrice !== null
      && clientaPrice > 0
      && costPrice !== null
      && Number.isFinite(costPrice)
      && costPrice > 0
      && clientaPrice < costPrice;
  }

  manualBelowCostAuthorizationInput(): ManualBelowCostAuthorizationInput {
    return {
      title: this.newItemTitle().trim(),
      clientaPrice: this.newItemPriceClienta() ?? 0,
      costPrice: this.newItemPriceCost() ?? 0,
      quantity: this.normalizedNewItemQty(),
      reason: this.priceOverrideReason().trim(),
    };
  }

  manualBelowCostAuthorized(): boolean {
    return this.isManualBelowCost()
      && this.priceOverrideReason().trim().length >= 8
      && this.manualBelowCostAuthorization() === JSON.stringify(this.manualBelowCostAuthorizationInput());
  }

  manualBelowCostApprovalDisabled(): boolean {
    return !this.canAuthorizeBelowCost()
      || !this.isManualBelowCost()
      || !this.newItemTitle().trim()
      || this.priceOverrideReason().trim().length < 8
      || this.manualBelowCostAuthorized()
      || this.addItemSaving();
  }

  manualBelowCostRecoveryLabel(): string {
    const input = this.manualBelowCostAuthorizationInput();
    return this.formatCurrency(Number((input.clientaPrice * input.quantity).toFixed(2)));
  }

  manualBelowCostLossLabel(): string {
    const input = this.manualBelowCostAuthorizationInput();
    return this.formatCurrency(Number(((input.costPrice - input.clientaPrice) * input.quantity).toFixed(2)));
  }

  async authorizeManualBelowCost(): Promise<void> {
    this.priceOverrideError.set(null);
    if (!this.isManualBelowCost()) return;
    if (!this.canAuthorizeBelowCost()) {
      this.priceOverrideError.set("Tu usuario no puede autorizar ventas por debajo del costo.");
      return;
    }

    const input = this.manualBelowCostAuthorizationInput();
    if (!input.title) {
      this.priceOverrideError.set("Escribe el nombre del producto antes de autorizar el precio.");
      return;
    }
    if (input.reason.length < 8) {
      this.priceOverrideError.set("Explica el motivo de la liquidación (mínimo 8 caracteres).");
      return;
    }

    const approved = await this.showPopupConfirm(
      `Cobrarás ${this.formatCurrency(input.clientaPrice * input.quantity)}. El costo no recuperado será ${this.formatCurrency((input.costPrice - input.clientaPrice) * input.quantity)} en ${input.quantity} pieza(s). Motivo: ${input.reason}.`,
      {
        title: "Autorizar venta por debajo del costo",
        confirmLabel: "Autorizar pérdida",
        cancelLabel: "Revisar",
        danger: true,
      },
    );
    if (!approved) return;
    this.manualBelowCostAuthorization.set(JSON.stringify(input));
    this.priceOverrideError.set(null);
  }

  isManualGift(): boolean {
    const cost = this.newItemPriceCost();
    return this.isManualSource()
      && this.newItemPriceClienta() === 0
      && cost !== null
      && Number.isFinite(cost)
      && cost > 0;
  }

  manualGiftCostLabel(): string {
    return this.formatCurrency(Number(((this.newItemPriceCost() ?? 0) * this.normalizedNewItemQty()).toFixed(2)));
  }

  private async confirmPriceOverrideIfNeeded(): Promise<boolean> {
    this.priceOverrideError.set(null);
    this.error.set(null);
    const costError = this.newItemCostError();
    if (costError) {
      this.priceOverrideError.set(costError);
      this.error.set(costError);
      return false;
    }
    if (this.isManualGift()) {
      return this.showPopupConfirm(
        `Se registrará "${this.newItemTitle().trim()}" como regalo sin cobrar a la clienta. El costo total de ${this.manualGiftCostLabel()} reducirá la utilidad del pedido cuando se confirmen las piezas.`,
        {
          title: "Confirmar regalo sin cargo",
          confirmLabel: "Guardar regalo",
          cancelLabel: "Revisar",
        },
      );
    }
    if (this.isManualBelowCost()) {
      if (!this.canAuthorizeBelowCost()) {
        this.priceOverrideError.set("Tu usuario no puede autorizar ventas por debajo del costo.");
        return false;
      }
      if (!this.manualBelowCostAuthorized()) {
        this.priceOverrideError.set("Autoriza y confirma la pérdida antes de añadir este producto.");
        return false;
      }
      return true;
    }
    const selectedProduct = this.selectedCatalogProduct();
    const cost = this.newItemPriceCost();
    if (selectedProduct && (!selectedProduct.sellable || cost === null || cost <= 0)) {
      const message = !selectedProduct.sellable
        ? "Esta variante es provisional y todavía no está disponible para venta."
        : "Esta variante no tiene un costo válido y no puede agregarse al pedido.";
      this.priceOverrideError.set(message);
      this.error.set(message);
      return false;
    }
    if (selectedProduct && (this.newItemPriceClienta() === null || Number(this.newItemPriceClienta()) <= 0)) {
      const message = "Define un precio de venta válido antes de agregar la variante.";
      this.priceOverrideError.set(message);
      this.error.set(message);
      return false;
    }
    if (!this.isClientaBelowCosto() && !this.selectedCatalogProduct()) return true;
    if (!this.selectedCatalogProduct()) {
      await this.showClientaBelowCostoPopup();
      return false;
    }

    const reason = this.priceOverrideReason().trim();
    if (!this.crossBusinessCatalogMode() && this.catalogPriceTier() === "manual" && reason.length < 8) {
      const message = "Explica el ajuste manual (mínimo 8 caracteres).";
      this.priceOverrideError.set(message);
      this.error.set(message);
      return false;
    }
    if (!this.isClientaBelowCosto()) return true;
    if (!this.canAuthorizeBelowCost()) {
      const message = "No tienes permiso para autorizar una venta por debajo del costo.";
      this.priceOverrideError.set(message);
      this.error.set(message);
      return false;
    }
    if (reason.length < 8) {
      const message = "La venta por debajo del costo requiere un motivo de al menos 8 caracteres.";
      this.priceOverrideError.set(message);
      this.error.set(message);
      return false;
    }

    return this.showPopupConfirm(
      `${this.catalogPriceMarginLabel()}. Motivo: ${reason}`,
      {
        title: "Confirmar venta por debajo del costo",
        confirmLabel: "Autorizar precio",
        cancelLabel: "Revisar",
        danger: true,
      },
    );
  }

  private catalogPriceAudit(): OrderItemPriceAudit {
    const product = this.selectedCatalogProduct();
    if (this.isManualGift()) {
      return {
        price_selected_tier: "manual",
        price_override_reason: "Regalo sin cargo",
        price_override_by: this.authz.currentUserSig()?.uid || null,
        price_override_at: new Date().toISOString(),
        price_override_from: this.newItemPricePublic(),
        price_override_to: 0,
        price_override_below_cost: true,
      };
    }
    if (this.isManualBelowCost() && this.manualBelowCostAuthorized()) {
      const input = this.manualBelowCostAuthorizationInput();
      return {
        price_selected_tier: "manual",
        price_override_reason: input.reason,
        price_override_by: this.authz.currentUserSig()?.uid || null,
        price_override_at: new Date().toISOString(),
        price_override_from: input.costPrice,
        price_override_to: input.clientaPrice,
        price_override_below_cost: true,
      };
    }
    if (!product) {
      return {
        price_selected_tier: null,
        price_override_reason: null,
        price_override_by: null,
        price_override_at: null,
        price_override_from: null,
        price_override_to: null,
        price_override_below_cost: null,
      };
    }

    const selectedTier = this.catalogPriceTier();
    const baseClienta = this.catalogBasePrice("clienta");
    const selectedPrice = this.newItemPriceClienta();
    const belowCost = this.isClientaBelowCosto();
    const changed = selectedTier !== "clienta" || baseClienta !== selectedPrice || belowCost;
    const user = this.authz.currentUserSig();
    const reason = belowCost
      ? this.priceOverrideReason().trim() || null
      : selectedTier === "manual"
        ? this.priceOverrideReason().trim() || null
        : null;
    return {
      price_selected_tier: selectedTier,
      price_override_reason: changed ? reason : null,
      price_override_by: changed ? user?.uid || null : null,
      price_override_at: changed ? new Date().toISOString() : null,
      price_override_from: changed ? baseClienta : null,
      price_override_to: changed ? selectedPrice : null,
      price_override_below_cost: changed ? belowCost : false,
    };
  }

  priceDisplayValue(field: "final" | "clienta" | "costo"): string {
    if (this.priceInputFocused() === field) {
      return this.priceInputDraft()[field];
    }
    const value = this.getPriceValue(field);
    return this.formatThousands(value);
  }

  onPriceInputFocus(field: "final" | "clienta" | "costo") {
    this.priceInputFocused.set(field);
    const current = this.getPriceValue(field);
    this.priceInputDraft.update((draft) => ({
      ...draft,
      [field]: current === null ? "" : String(current),
    }));
  }

  onPriceInputChange(field: "final" | "clienta" | "costo", raw: string) {
    if (field === "costo") this.newItemCostEdited.set(true);
    this.priceInputDraft.update((draft) => ({ ...draft, [field]: raw }));
    this.setPriceValue(field, this.parseMoney(raw));
  }

  onPriceInputBlur(field: "final" | "clienta" | "costo") {
    const raw = this.priceInputDraft()[field];
    this.setPriceValue(field, this.parseMoney(raw));
    this.priceInputFocused.set(null);
    this.updatePriceDraftFromSignals();
    if (field === "final" || field === "costo") {
      this.warnIfClientaBelowCosto();
    }
  }

  priceRuleInvalid(): boolean {
    return this.isClientaBelowCosto() && !this.isManualGift();
  }

  newItemCostError(): string | null {
    if (!this.newItemCostEdited()) return null;
    const cost = this.newItemPriceCost();
    return cost === null || !Number.isFinite(cost) || cost <= 0
      ? "Ingresa un costo mayor a cero."
      : null;
  }

  private updatePriceDraftFromSignals() {
    this.priceInputDraft.set({
      final: this.newItemPricePublic() === null ? "" : String(this.newItemPricePublic()),
      clienta: this.newItemPriceClienta() === null ? "" : String(this.newItemPriceClienta()),
      costo: this.newItemPriceCost() === null ? "" : String(this.newItemPriceCost()),
    });
  }

  private getPriceValue(field: "final" | "clienta" | "costo"): number | null {
    if (field === "final") return this.newItemPricePublic();
    if (field === "clienta") return this.newItemPriceClienta();
    return this.newItemPriceCost();
  }

  private setPriceValue(field: "final" | "clienta" | "costo", value: number | null) {
    if (field === "final") {
      this.newItemPricePublic.set(value);
      this.newItemPriceClienta.set(this.computeClientaPrice(value));
      return;
    }
    if (field === "clienta") {
      if (this.selectedCatalogProduct()) this.catalogPriceTier.set("manual");
      this.newItemPriceClienta.set(value);
      this.priceOverrideError.set(null);
      return;
    }
    this.newItemPriceCost.set(value);
  }

  private parseMoney(raw: string): number | null {
    const normalized = (raw || "").replace(/,/g, "").trim();
    if (!normalized) return null;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return null;
    return Number(parsed.toFixed(2));
  }

  private formatThousands(value: number | null): string {
    if (value === null || value === undefined || Number.isNaN(value)) return "";
    return new Intl.NumberFormat("es-MX", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(value);
  }

  private computeClientaPrice(finalPrice: number | null): number | null {
    if (finalPrice === null || finalPrice === undefined || Number.isNaN(finalPrice)) return null;
    return Number((finalPrice * 0.75).toFixed(2));
  }

  toggleClientaDiscount() {
    if (this.clientaDiscountOpen()) {
      this.closeClientaDiscount();
      return;
    }
    this.clientaDiscountOpen.set(true);
    setTimeout(() => this.addItemDiscountDialog?.nativeElement.querySelector<HTMLButtonElement>("button")?.focus(), 0);
  }

  closeClientaDiscount() {
    this.clientaDiscountOpen.set(false);
    setTimeout(() => this.clientaDiscountButton?.nativeElement.focus(), 0);
  }

  onAddItemDiscountKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      this.closeClientaDiscount();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = this.addItemDiscountDialog?.nativeElement;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  setClientaDiscountMode(mode: "pct" | "fixed") {
    this.clientaDiscountMode.set(mode);
  }

  setClientaDiscountPct(value: number) {
    const safe = Math.max(0, Math.min(100, Number(value) || 0));
    this.clientaDiscountPct.set(safe);
  }

  setClientaDiscountFixed(value: number) {
    this.clientaDiscountFixed.set(Math.max(0, Number(value) || 0));
  }

  previewClientaDiscount(): number | null {
    const final = this.clientaDiscountBasePrice();
    if (final === null || final === undefined) return null;
    const result =
      this.clientaDiscountMode() === "pct"
        ? final * (1 - this.clientaDiscountPct() / 100)
        : final - this.clientaDiscountFixed();
    return Number(Math.max(0, result).toFixed(2));
  }

  applyClientaDiscount() {
    const value = this.previewClientaDiscount();
    if (value === null) return;
    const base = this.clientaDiscountBasePrice();
    this.setPriceValue("clienta", value);
    this.newItemDiscount.set(computeDiscountPctFromPrices(base, value));
    this.updatePriceDraftFromSignals();
    this.closeClientaDiscount();
  }

  /** Leyenda siempre en vivo con el descuento efectivo actual, sin importar si
   * se fijo escribiendo directo, con el picker de tarifas o con este popover. */
  clientaDiscountSummary(): string | null {
    const final = this.clientaDiscountBasePrice();
    const clienta = this.newItemPriceClienta();
    if (final === null || final === undefined || final <= 0) return null;
    if (clienta === null || clienta === undefined) return null;
    const diff = Number((final - clienta).toFixed(2));
    if (Math.abs(diff) < 0.01) return null;
    if (diff > 0) {
      const pct = (diff / final) * 100;
      const pctLabel = Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1);
      return `${pctLabel}% de descuento sobre precio final (${this.formatCurrency(diff)})`;
    }
    return `${this.formatCurrency(Math.abs(diff))} por encima del precio final`;
  }

  itemDiscountBadge(item: OrderItem): string | null {
    const pub = item.price_public;
    const clienta = item.price_clienta;
    if (!pub || pub <= 0 || clienta === null || clienta === undefined) return null;
    const diff = Number((pub - clienta).toFixed(2));
    if (diff <= 0.009) return null;
    const pct = (diff / pub) * 100;
    const pctLabel = Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1);
    return `${pctLabel}% dto. aplicado`;
  }

  private isClientaBelowCosto(): boolean {
    const clienta = this.newItemPriceClienta();
    const costo = this.newItemPriceCost();
    if (clienta === null || costo === null) return false;
    return clienta < costo;
  }

  private warnIfClientaBelowCosto() {
    this.priceOverrideError.set(null);
  }

  formatCurrency(value: number | null): string {
    if (value === null || value === undefined || Number.isNaN(value)) return "";
    return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(value);
  }

  private async showInventoryBlockedAlert(item: InventoryItem) {
    const now = Date.now();
    if (now - this.lastInventoryBlockedAlertAt < 600) return;
    this.lastInventoryBlockedAlertAt = now;
    const itemTitle = item.title || "este artículo";
    const reserved = Math.max(0, Math.trunc(Number(item.reserved_qty || 0)));
    const inReview = Math.max(0, Math.trunc(Number(item.in_review_qty || 0)));
    const damaged = Math.max(0, Math.trunc(Number(item.damaged_qty || 0)));
    if (reserved > 0) {
      const holder = this.findOrderHoldingInventory(item.inventory_id);
      const nameFromEvents = holder?.orderId ? await this.findReservedByFromEvents(holder.orderId) : null;
      const holderDetail = holder
        ? ` ${this.toFirstName(nameFromEvents || holder.reservedBy)} lo apartó para ${holder.customerName} en el pedido ${holder.orderId}.`
        : ` Hay ${reserved} pieza(s) apartadas en otros pedidos.`;
      await this.showPopupAlert(
        `No puedes añadir ${itemTitle} porque ya no tiene piezas disponibles.${holderDetail}`,
        "Sin piezas disponibles",
      );
      if (holder?.orderId) {
        await navigator.clipboard.writeText(holder.orderId).catch(() => null);
      }
      return;
    }

    const reason = inReview > 0
      ? `${inReview} pieza(s) están en revisión.`
      : damaged > 0
        ? `${damaged} pieza(s) están marcadas como dañadas.`
        : "No hay existencia disponible.";
    await this.showPopupAlert(`No puedes añadir ${itemTitle}. ${reason}`, "Sin piezas disponibles");
  }

  private focusProductSearchInput() {
    // Sin desplazar la página: la hoja ya sigue el viewport visible.
    setTimeout(() => this.productSearchInput?.nativeElement.focus({ preventScroll: true }), 0);
  }

  private findOrderHoldingInventory(inventoryId: string): { orderId: string; customerName: string; reservedBy: string } | null {
    const rows = this.orders.list();
    const closedStatuses: OrderStatus[] = ["entregado", "pagado", "cancelado", "devuelto"];
    const active = rows.find((order) => {
      if (closedStatuses.includes(order.status)) return false;
      return (order.items || []).some((it) =>
        it.source === "inventario" &&
        it.inventory_id === inventoryId &&
        it.state !== "cancelado" &&
        it.state !== "devuelto",
      );
    });
    const fallback = rows.find((order) =>
      (order.items || []).some((it) => it.source === "inventario" && it.inventory_id === inventoryId),
    );
    const picked = active || fallback;
    if (!picked) return null;
    const actor = [...(picked.timeline || [])].reverse().find((entry) => !!entry.actor)?.actor || null;
    return {
      orderId: picked.order_id,
      customerName: this.customerName(picked),
      reservedBy: String(actor || "Admin"),
    };
  }

  private async findReservedByFromEvents(orderId: string): Promise<string | null> {
    try {
      const snap = await getDocs(
        query(collection(FIRESTORE, "orders", orderId, "events"), orderBy("createdAt", "desc"), limit(20)),
      );
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as any;
        const actorName = String(data?.actor?.name || data?.createdBy || "").trim();
        if (actorName && actorName.toLowerCase() !== "sistema") return actorName;
      }
      return null;
    } catch {
      return null;
    }
  }

  private toFirstName(fullName: string): string {
    const clean = String(fullName || "").trim();
    if (!clean) return "Admin";
    return clean.split(/\s+/)[0] || "Admin";
  }

  private currentActorName(): string {
    const user = this.auth.user();
    return user?.displayName || user?.email || "Admin";
  }

  private toNameAndFirstSurname(value: string): string {
    const raw = String(value || "").trim();
    if (!raw) return "Sistema";

    const tokensFromEmail = raw.includes("@")
      ? raw.split("@")[0].split(/[._-]+/)
      : raw.split(/\s+/);

    const tokens = tokensFromEmail
      .map((token) => token.replace(/[^A-Za-z0-9ÁÉÍÓÚáéíóúÑñÜü]/g, "").trim())
      .filter(Boolean);

    if (tokens.length === 0) return raw;

    const particles = new Set(["de", "del", "la", "las", "los", "y"]);
    const firstName = this.toNameTokenCase(tokens[0]);
    const surnameRaw = tokens
      .slice(1)
      .find((token) => !particles.has(token.toLowerCase()))
      || tokens[1]
      || "";
    const surname = this.toNameTokenCase(surnameRaw);

    return `${firstName}${surname ? ` ${surname}` : ""}`.trim() || raw;
  }

  private toNameTokenCase(token: string): string {
    const clean = String(token || "").trim();
    if (!clean) return "";
    if (clean.length <= 3 && clean === clean.toUpperCase()) return clean;
    return `${clean[0].toUpperCase()}${clean.slice(1).toLowerCase()}`;
  }

  itemPriceLabel(item: OrderItem): string {
    const value = item.price_clienta ?? item.price_public ?? item.price_cost ?? null;
    if (value === null || value === undefined || Number.isNaN(value)) return "Sin precio";
    return this.formatCurrency(value);
  }

  private async commitOrderMutationWithInventoryReservation(input: {
    orderId: string;
    orderItemId: string;
    inventoryId: string | null;
    itemTitle: string;
    qty: number;
    mutateOrder: () => Promise<void>;
  }): Promise<ReservedInventoryMutation | null> {
    if (!input.inventoryId) {
      await input.mutateOrder();
      return null;
    }

    const mutationToken = this.nextInventoryMutationToken();
    const reserveKey = this.buildInventoryMutationKey(
      "reserve",
      input.orderId,
      input.orderItemId,
      input.inventoryId,
      input.qty,
      mutationToken,
    );
    const compensationKey = this.buildInventoryMutationKey(
      "release",
      input.orderId,
      input.orderItemId,
      input.inventoryId,
      input.qty,
      `rollback_${mutationToken}`,
    );
    const reservation: ReservedInventoryMutation = {
      inventoryId: input.inventoryId,
      orderItemId: input.orderItemId,
      qty: input.qty,
      reserveKey,
      compensationKey,
    };

    try {
      await this.inventory.reserveStock({
        sku: input.inventoryId,
        qty: input.qty,
        orderId: input.orderId,
        orderItemId: input.orderItemId,
        idempotencyKey: reserveKey,
        allocation: { source: "own_stock" },
      });
    } catch (error) {
      if (error instanceof InventoryStockInsufficientError) {
        this.selectedInventoryAvailableOverride.set({
          inventoryId: error.inventoryId,
          available: error.available,
        });
        const availabilityMessage = error.available > 0
          ? `Solo quedan ${error.available} pieza(s) disponibles de ${input.itemTitle}.`
          : `Ya no quedan piezas disponibles de ${input.itemTitle}.`;
        throw new Error(`${availabilityMessage} Ajusta la cantidad o elige otro producto.`);
      }
      throw error;
    }

    try {
      await input.mutateOrder();
    } catch (orderError) {
      try {
        await this.inventory.releaseReservation({
          sku: reservation.inventoryId,
          qty: reservation.qty,
          orderId: input.orderId,
          orderItemId: reservation.orderItemId,
          idempotencyKey: reservation.compensationKey,
        });
      } catch {
        throw new Error(
          `No se agregó ${input.itemTitle} al pedido y no se pudo liberar su reserva. Revisa el inventario antes de reintentar.`,
        );
      }
      throw orderError;
    }

    return reservation;
  }

  private async logOrderEventBestEffort(
    orderId: string,
    type: string,
    message: string,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await this.orders.logEvent(orderId, type, message, meta).catch(() => undefined);
  }

  private nextInventoryMutationToken(): string {
    this.inventoryMutationSequence += 1;
    return `${Date.now().toString(36)}_${this.inventoryMutationSequence.toString(36)}`;
  }

  private buildInventoryMutationKey(
    action: "reserve" | "release",
    orderId: string,
    orderItemId: string,
    inventoryId: string,
    qty: number,
    mutationToken?: string,
  ): string {
    const operation = mutationToken ? `_${mutationToken}` : "";
    return `${action}${operation}_${orderId}_${orderItemId}_${inventoryId}_${Math.max(0, Math.trunc(qty))}`;
  }
}
