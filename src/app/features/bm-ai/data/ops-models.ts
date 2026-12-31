// Contract bm-ai.ops.v1 of the experimental operations API. Business rules live in the server; these types only
// describe what the screens receive. Amounts are integer cents (MXN).

export type PhotoRole = 'publication' | 'request' | 'manual';
export interface PhotoRef { sha: string; role: PhotoRole }
export interface SupplierRef { id: string; name: string; provisional: boolean }
export interface SellerRef { id: string; name: string }
export type CostState = 'unknown' | 'estimated' | 'corrected' | 'final';
export interface Cost { cents: number | null; state: CostState }
export interface Amount { cents: number; complete: boolean; unknownPieces: number; unknownLines?: number }

export type ClientResolution = 'human_review' | 'memory' | 'directory' | 'model_proposed' | 'ambiguous' | 'unresolved';
export type LineState = 'waiting' | 'partial' | 'confirmed' | 'denied' | 'closed';
export interface Allocation { cycle: string; confirmed: number; denied: number; frozen: number }
export interface Line {
  id: string; origin: 'whatsapp' | 'manual'; interpretation: string; link: string; revision: string | null;
  /** Fields that changed in the source after the last decision (revision, client, size, color, quantity, product). */
  drift: string[]; allocations: Allocation[];
  product: { id: string; title: string | null; kind: string; photos: number } | null;
  photo: PhotoRef | null; requestPhotos: string[];
  /** client: the name as written in the chat. clientOfficial and clientId: the directory record, when identified. */
  client: string | null; clientOfficial?: string | null; clientId?: string | null; clientResolution?: ClientResolution | null;
  clientCandidates?: number; seller: SellerRef | null; size: string | null; color: string | null;
  quantity: number | null; quantityState: string; confirmed: number; denied: number; waiting: number | null;
  frozen: { confirmed: number; denied: number }; state: LineState; missing: string[]; actionable: boolean;
  attention: boolean; overDecided: boolean; supplier: SupplierRef | null; cycle: string | null; cost: Cost; price: number | null;
  reason: string | null; createdAt: number | null; version: number;
  /** Request of an earlier pilot (kept visible). completedByRules: the agent missed the photo; the rules named the client. */
  previousPilot?: boolean; completedByRules?: boolean;
  history?: { confirmed: number; denied: number; cycle: string | null; note: string | null; at: string; actor: string }[];
}

export interface Variant { name: string | null; size: string | null; colors: { color: string | null; photo: string | null }[]; photos: string[] }
export interface Product {
  id: string; kind: 'publication' | 'provisional' | 'manual'; title: string | null; titleSource: string | null;
  category: string | null; validation: string; recognition: string; photos: PhotoRef[]; variants: Variant[]; sizes: string[]; colors: string[];
  price: { cents: number | null; state: string }; cost: Cost & { estimateCents: number | null };
  variantCosts: { size: string | null; color: string | null; cents: number; state: CostState }[];
  supplier: SupplierRef | null; publishedAt: number | null;
  demand: { requests: number; pieces: number; waiting: number; confirmed: number; denied: number; blocked: number };
  pending: string[]; version: number;
}
export interface ProductDetail extends Product {
  lines: Line[]; supplierHistory: { supplier: SupplierRef | null; at: string; actor: string }[]; requestPhotos: string[];
}

export interface Page<T> { items: T[]; total: number; next: number | null; version: string }
export interface ProductPage extends Page<Product> { categories: string[]; suppliers: { id: string; name: string }[]; withoutSupplier: number }
export interface LineCounts { waiting: number; attention: number; confirmed: number; denied: number; partial: number; open: number }
export interface LinePage extends Page<Line> { counts: LineCounts; suppliers: { id: string; name: string; count: number }[]; sellers: { id: string; name: string; count: number }[] }

/** Automatic pilot metrics (observer, contract bm-021b.pilot-metrics.v1); only the fields the screens show. */
export interface Ratio { n: number; ok: number; pct: number | null }
export interface Quantiles { n: number; p50: number | null; p95: number | null; max: number | null }
export interface PilotMetricsSnapshot {
  generated_at: string; day: string;
  pilot: { id: string; label: string | null; since: number; started_at: string; day: number; days: number | null } | null;
  accuracy: { requests: { reviewed: number; confirmed: number; corrected: number; rejected: number; client: Ratio; size: Ratio; product: Ratio };
    publications: { reviewed: number; confirmed: number; rejected: number; pct: number | null } };
  agreement: { client: Ratio } | null;
  coverage: { order_photos: { total: number; with_request: number; by_rules: number; awaiting_review: number; pct: number | null };
    requests: { total: number; demand: number; with_client: number; with_official_client: number; complete: number;
      pct_client: number | null; pct_official_client: number | null; pct_complete: number | null };
    products: { total: number; professional_title: number; pct: number | null } };
  errors: { failed: number; auto_retries: { sent: number; done: number }; exceptions_for_review: number };
  latency: { orders_seconds: Quantiles; recognition_seconds: Quantiles; cycle_seconds: Quantiles };
  consumption: { calls: number; tokens: number; usd_estimated: number | null; usd_per_day: number | null; usd_per_request: number | null;
    budget: { max_tokens_total: number | null; tokens_used: number; pct_used: number | null } | null };
}
export interface PilotMetrics {
  current: PilotMetricsSnapshot | null; error: string | null;
  api: { n: number; p50_ms: number | null; p95_ms: number | null; max_ms: number | null };
}

export type AgentState = 'active' | 'stale' | 'offline' | 'halted' | 'failed';
export interface AgentStatus { state: AgentState; checked: string | null; message: string; mode?: string }
export interface CycleSummary {
  id: string; label: string; close: string; pickup: string; status: 'open' | 'closed'; version: number; daysToClose: number; daysToPickup: number;
  closedSuppliers: string[]; schedule: { close: string; pickup: string; reason: string | null; at: string; actor: string }[];
}
export type Task =
  | { kind: 'assign_supplier'; count: number; blocked: number }
  | { kind: 'resolve_requests'; count: number; pieces: number }
  | { kind: 'review_ambiguous'; count: number }
  | { kind: 'send_notices'; count: number; sellers: number }
  | { kind: 'prepare_closure'; supplier: SupplierRef; cycle: string; waiting: number; confirmed: number }
  | { kind: 'open_cycle'; proposed: { close: string; pickup: string } };
export interface Home {
  agent: AgentStatus; cycle: CycleSummary | null; proposedCycle: { close: string; pickup: string } | null;
  counts: { productsWithoutSupplier: number; productsWithoutSupplierTotal: number; waiting: number; waitingPieces: number;
    ambiguous: number; blockedBySupplier: number; confirmedPieces: number; deniedPieces: number; pendingNotices: number;
    sellersToNotify: number; awaitingInterpretation: number; processingPublications?: number };
  purchase: { cents: number; complete: boolean; unknownPieces: number }; tasks: Task[]; version: string;
}

export interface Pieces {
  requests: number; requested: number; confirmed: number; denied: number; waiting: number; blocked: number; unknownQuantity: number;
  actionable: { id: string; version: number; revision: string | null; supplier: string | null; cycle: string | null;
    waiting: number; confirmed: number; denied: number }[];
}
export interface SupplierGroup {
  supplier: SupplierRef | null; pieces: Pieces; amount: Amount; closed: boolean;
  products: ({ product: { id: string; title: string | null; photo: string | null; photos: number; kind: string } | null; amount: Amount;
    variants: ({ size: string | null; color: string | null; unit: Cost; lines: string[] } & Pieces)[] } & Pieces)[];
}
export interface Purchases { cycle: CycleSummary | null; groups: SupplierGroup[]; version: string }

export interface SnapshotLine {
  request: string; product: string | null; title: string | null; photo: string | null; size: string | null; color: string | null;
  client: string | null; seller: string | null; confirmed: number; denied: number; unitCents: number | null; costState: CostState; origin: string;
}
export interface CycleSupplier {
  supplier: { id: string; name: string; provisional?: boolean }; status: 'open' | 'closed'; closedAt?: string; closedBy?: string;
  lines: SnapshotLine[]; total: Amount; adjustmentTotal: Amount; totalWithAdjustments: Amount; moved?: { request: string; waiting: number; to: string }[]; pending?: Line[];
  pieces?: Pieces; final: { cents: number; note: string | null; at: string } | null; difference: number | null; adjustments: Line[];
}
export interface CycleDetail { cycle: CycleSummary; suppliers: CycleSupplier[]; total: Amount; others: CycleSummary[]; version: string }
export interface CycleList {
  cycles: (CycleSummary & { suppliersClosed: number; closedAmount: { cents: number; complete: boolean } })[];
  proposed: { close: string; pickup: string }; version: string;
}

export type NoticeStatus = 'pending_authorization' | 'sent_manual' | 'client_informed' | 'superseded';
export interface NoticeItem {
  id: string; line: string; kind: 'result' | 'update'; confirmed: number; denied: number; quantity: number | null;
  seller: string; client: string | null; product: string | null; photo: string | null; size: string | null; color: string | null;
  createdAt: string; status: NoticeStatus; sent: { at: string; actor: string } | null; informed: { at: string } | null; sellerName?: string;
  /** Correction of something already communicated: what the previous notice said, or that it no longer applies to this seller. */
  previous?: { client: string | null; product: string | null; size: string | null; color: string | null } | null; withdrawn?: boolean;
}
export interface Notices {
  mode: 'simulation'; batches: { seller: SellerRef; items: NoticeItem[]; message: string; channel: string }[];
  history: NoticeItem[]; awaitingClient: number; withoutRecipient: number; version: string;
}
export interface Suppliers { directoryAvailable: boolean; recent: SupplierRef[]; items: (SupplierRef & { active?: boolean })[] }
/** Processing trays: captured publications that are not merchandise yet and request candidates not yet interpreted. */
/** Why an item is in the tray, and whether it needs a person (exceptions) or is the agent's queued work. */
export interface IntakeException { kind: string; actionable: boolean }
export interface IntakePublication {
  id: string; stage: 'candidate' | 'interpreted' | 'review' | string; validation: string; recognition: string; text: string | null;
  recognitionIssues?: string[]; rejectedTitle?: string | null; autoConfirmed?: number; exception: IntakeException;
  photos: string[]; photoProposals: number; announcedPrices: { amount: string; currency: string | null; kind: string }[];
  sizes: string[]; openIssues: string[]; pendingMessages: number; context: { role: string; text: string }[]; publishedAt: number | null;
}
export interface IntakeRequest {
  id: string; request: string; origin: string; seller: SellerRef | null; client: string | null; size: string | null; color: string | null;
  quantity: number | null; productId: string | null; productLink: string; photos: string[]; messages: number; text: string;
  review: string[]; cancelled: boolean; createdAt: number | null; exception: IntakeException;
}
export interface Intake {
  agent: AgentStatus; publications: IntakePublication[]; requests: IntakeRequest[];
  counts: { publications: number; stages: Record<string, number>; requests: number; requestsWithClient: number;
    requestsWithPhoto: number; requestsWithoutProduct: number; publicationExceptions?: number; requestExceptions?: number;
    publicationKinds?: Record<string, number>; requestKinds?: Record<string, number> };
  version: string;
}
export interface BatchReviewResult { results: { id: string; status: 'done' | 'skipped' | 'failed'; reason?: string }[]; done: number }
export interface Pulse { version: string; agent: AgentStatus; generatedAt: number }
export interface WriteResult { batch: string; seq: number; replayed: boolean; [key: string]: unknown }
export interface DecisionResult extends WriteResult { requests: string[]; notices: number; withoutRecipient: number }

/** A decision states what the person saw: ledger version, source revision, supplier and cycle. */
export interface Decision { request: string; confirmed: number; denied: number; version: number; revision: string | null;
  supplier: string | null; cycle: string | null }
export interface ManualItem {
  product?: string; title?: string; photo?: string; publicCents?: number | null; costCents?: number | null; supplier: string;
  size?: string; color?: string; quantity: number; client?: string; seller?: string; cycle?: string; decided: 'confirmed' | 'waiting'; reason: string;
}

/** Directory candidates for one request. Only the matching clients travel; reason explains the match. */
export interface ClientCandidate { id: string; label: string; reason: string; strong: boolean; /** Town; null when the record has none. */ place?: string | null }
export interface IdentifyManyBody { client_id: string; items: { id: string; revision: string; seen: string | null }[] }
export interface IdentifyManyResult { client: { id: string; official: string }; done: number;
  results: { id: string; status: 'done' | 'conflict' | 'missing'; current?: string | null }[] }
export interface DirectoryRefresh { ok: boolean; retryAfterMs?: number; message?: string | null }
export interface ClientSearch {
  available: boolean; written: string | null; revision: string | null; version: string;
  current: { id: string | null; official: string | null; resolution: ClientResolution | null } | null; items: ClientCandidate[];
}
export interface AliasProposal { id: string; alias: string; official: string | null; client_id: string; seller: SellerRef; recorded: string | null }
export interface AliasProposals { version: string; items: AliasProposal[] }
