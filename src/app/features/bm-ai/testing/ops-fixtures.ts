import { Observable, of, throwError, timer } from 'rxjs';
import { map } from 'rxjs/operators';
import type { OpsApi } from '../data/ops-api';
import {
  Intake, PilotMetrics,
  AliasProposals, ClientSearch, CycleDetail, CycleList, Home, Line, LinePage, Notices, PhotoRef, Product, ProductDetail, ProductPage, Purchases,
  Suppliers, SupplierRef,
} from '../data/ops-models';

// Synthetic data for Storybook, specs and screenshots. Garments are drawn as SVG; names are invented. Nothing here
// comes from real conversations, clients or photos.

const GARMENTS: Record<string, { shape: string; fill: string; accent: string }> = {
  a1: { shape: 'jacket', fill: '#b4232c', accent: '#f4d35e' },
  a2: { shape: 'sweater', fill: '#e9dcc9', accent: '#8b6f47' },
  a3: { shape: 'dress', fill: '#2f5d8a', accent: '#f1f5f9' },
  a4: { shape: 'pants', fill: '#556b2f', accent: '#2d3a18' },
  a5: { shape: 'blouse', fill: '#f2a7b8', accent: '#ffffff' },
  a6: { shape: 'bag', fill: '#7a4a2a', accent: '#d9b38c' },
  a7: { shape: 'jacket', fill: '#1f2937', accent: '#9ca3af' },
  r1: { shape: 'jacket', fill: '#b4232c', accent: '#f4d35e' },
  r2: { shape: 'sweater', fill: '#e9dcc9', accent: '#8b6f47' },
};
const PATHS: Record<string, string> = {
  jacket: 'M90 60 L130 40 L170 40 L210 60 L250 130 L222 150 L210 120 L210 330 L90 330 L90 120 L78 150 L50 130 Z',
  sweater: 'M95 55 L125 45 Q150 70 175 45 L205 55 L255 150 L228 165 L205 120 L205 320 L95 320 L95 120 L72 165 L45 150 Z',
  dress: 'M120 40 L180 40 L185 110 L240 330 L60 330 L115 110 Z',
  pants: 'M95 40 L205 40 L220 330 L165 330 L150 140 L135 330 L80 330 Z',
  blouse: 'M100 60 L130 45 Q150 60 170 45 L200 60 L245 120 L222 135 L200 105 L205 260 L95 260 L100 105 L78 135 L55 120 Z',
  bag: 'M80 140 L220 140 L235 320 L65 320 Z M115 140 Q150 60 185 140',
};

export function garmentSvg(id: string): string {
  const g = GARMENTS[id.slice(-2)] ?? GARMENTS['a1'];
  const lines = g.shape === 'jacket' ? `<path d="M150 45 L150 330" stroke="${g.accent}" stroke-width="5"/><path d="M95 200 L205 200 M95 240 L205 240" stroke="${g.accent}" stroke-width="10" stroke-dasharray="14 10"/>` :
    g.shape === 'sweater' ? `<path d="M100 300 L200 300" stroke="${g.accent}" stroke-width="12"/><circle cx="130" cy="70" r="5" fill="${g.accent}"/><circle cx="170" cy="70" r="5" fill="${g.accent}"/>` :
    g.shape === 'dress' ? `<path d="M118 110 L182 110" stroke="${g.accent}" stroke-width="8"/><circle cx="130" cy="200" r="6" fill="${g.accent}"/><circle cx="170" cy="240" r="6" fill="${g.accent}"/><circle cx="140" cy="280" r="6" fill="${g.accent}"/>` :
    g.shape === 'bag' ? `<rect x="130" y="190" width="40" height="18" rx="4" fill="${g.accent}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><rect width="300" height="400" fill="#f3f1ee"/>` +
    `<ellipse cx="150" cy="360" rx="110" ry="14" fill="#e2ded8"/><path d="${PATHS[g.shape]}" fill="${g.fill}" stroke="rgba(0,0,0,.18)" stroke-width="3" stroke-linejoin="round"/>${lines}</svg>`;
}

const sha = (id: string) => (id + '0'.repeat(64)).slice(0, 64).replace(/[^a-f0-9]/g, 'a');
export const PHOTO = (id: string) => sha('f0' + id.slice(-2));
const photoIndex = new Map<string, string>();
for (const key of Object.keys(GARMENTS)) photoIndex.set(PHOTO(key), key);

const north: SupplierRef = { id: 'sup_1', name: 'Proveedora Norte', provisional: false };
const south: SupplierRef = { id: 'sup_2', name: 'Textiles del Sur', provisional: false };
const now = Date.parse('2026-12-09T18:00:00Z');
const H = 3_600_000;

// Synthetic, independent costs: the fixtures do not encode any pricing rule.
const COSTS: Record<string, number> = { pub_a1: 27950, pub_a2: 17900, pub_a3: 31450, pub_a5: 14950, pub_a6: 22500, pub_a7: 21900 };

function product(id: string, title: string | null, supplier: SupplierRef | null, price: number | null, extra: Partial<Product> = {}): Product {
  return {
    id, kind: 'publication', title, titleSource: title ? 'recognition' : null, category: 'Ropa de dama', validation: 'ready', recognition: 'done',
    photos: ([{ sha: PHOTO(id), role: 'publication' }, { sha: PHOTO('r1'), role: 'publication' }, { sha: PHOTO('r2'), role: 'publication' }] as PhotoRef[]).slice(0, 3),
    variants: [], sizes: ['CH', 'M', 'G', 'XL'], colors: ['Vino', 'Gris', 'Beige'], price: { cents: price, state: price == null ? 'missing' : 'announced' },
    cost: { cents: COSTS[id] ?? null, state: COSTS[id] == null ? 'unknown' : 'estimated', estimateCents: COSTS[id] ?? null },
    variantCosts: [], supplier, publishedAt: now - 30 * H, demand: { requests: 3, pieces: 7, waiting: 4, confirmed: 2, denied: 1, blocked: supplier ? 0 : 3 },
    pending: [...(supplier ? [] : ['supplier']), ...(price == null ? ['public_price', 'cost'] : [])], version: 1, ...extra,
  };
}

export const PRODUCTS: Product[] = [
  product('pub_a1', 'Chamarra con grecas geométricas y cierre frontal', north, 64900),
  product('pub_a2', 'Suéter cuello redondo con botones en hombro', null, 42900),
  product('pub_a3', 'Vestido midi con lunares y cinturón', south, 69900, { demand: { requests: 1, pieces: 1, waiting: 0, confirmed: 1, denied: 0, blocked: 0 } }),
  product('pub_a4', 'Pantalón cargo', null, null, { demand: { requests: 0, pieces: 0, waiting: 0, confirmed: 0, denied: 0, blocked: 0 } }),
  product('pub_a5', 'Blusa de manga globo con encaje en puños y cuello tipo bebé, edición temporada', south, 29900,
    { cost: { cents: 14000, state: 'final', estimateCents: 14950 } }),
  product('pub_a6', 'Bolsa tejida', north, 49000, { kind: 'manual', photos: [{ sha: PHOTO('a6'), role: 'manual' }], titleSource: 'manual', colors: ['Café'], sizes: [] }),
  product('pub_a7', null, null, 49900, { recognition: 'awaiting_authorization', pending: ['supplier', 'title'] }),
];

function line(id: string, p: Product, l: Partial<Line>): Line {
  return {
    id, origin: 'whatsapp', interpretation: 'complete', link: 'exact', revision: 'rev-' + id, drift: [],
    allocations: l.confirmed || l.denied ? [{ cycle: 'cyc_1', confirmed: l.confirmed ?? 0, denied: l.denied ?? 0, frozen: 0 }] : [], product: { id: p.id, title: p.title, kind: p.kind, photos: p.photos.length },
    photo: { sha: PHOTO('r' + (p.id.endsWith('2') ? '2' : '1')), role: 'request' }, requestPhotos: [PHOTO('r' + (p.id.endsWith('2') ? '2' : '1'))],
    client: 'Clienta', seller: { id: 'sel_a', name: 'Lupita' }, size: 'M', color: 'Rojo', quantity: 1, quantityState: 'explicit',
    confirmed: 0, denied: 0, waiting: 1, frozen: { confirmed: 0, denied: 0 }, state: 'waiting', missing: [], actionable: true, attention: false,
    overDecided: false, supplier: p.supplier, cycle: 'cyc_1', cost: { cents: p.cost.cents, state: p.cost.state }, price: p.price.cents, reason: null,
    createdAt: now - 3 * H, version: 0, ...l,
  };
}
const [a1, a2, a3, , a5, a6] = PRODUCTS;
export const LINES: Line[] = [
  line('r1', a1, { client: 'Ana Sofía Ramírez', quantity: 5, waiting: 2, confirmed: 3, state: 'partial', version: 1, createdAt: now - 26 * H }),
  line('r2', a1, { client: 'Rosa', size: 'G', color: 'Negro', quantity: 2, waiting: 2, seller: { id: 'sel_b', name: 'Vendedora ···5678' } }),
  line('r3', a5, { client: 'Mafer', clientOfficial: 'María Fernanda de la Garza Villaseñor', clientId: 'cli_mf', clientResolution: 'directory', size: 'CH', color: 'Rosa palo', quantity: 1, waiting: 1, createdAt: now - 40 * 60_000 }),
  line('r4', a2, { client: 'Yuri', size: 'M', color: null, quantity: 3, waiting: 3, supplier: null, actionable: false, attention: true, missing: ['supplier_missing'] }),
  line('r5', a2, { client: null, size: 'L', color: null, quantity: null, waiting: null, supplier: null, actionable: false, attention: true,
    interpretation: 'pending', missing: ['client_missing', 'quantity_missing', 'supplier_missing'] }),
  line('r6', a3, { client: 'Paty', size: 'G', color: 'Azul', quantity: 1, waiting: 0, confirmed: 1, state: 'confirmed', version: 1,
    drift: ['revision', 'size'], attention: true }),
  line('r7', a1, { client: 'Lucía', quantity: 1, waiting: 0, denied: 1, state: 'denied', version: 1, color: 'Verde' }),
  line('r8', a6, { origin: 'manual', client: null, seller: null, size: null, color: null, quantity: 2, waiting: 0, confirmed: 2, state: 'confirmed',
    photo: { sha: PHOTO('a6'), role: 'manual' }, requestPhotos: [], reason: 'El proveedor la ofreció al recoger', version: 1 }),
  line('r9', a5, { client: 'Lupe', clientResolution: 'ambiguous', clientCandidates: 3, size: 'M', color: 'Blanco', quantity: 1, waiting: 1,
    actionable: false, attention: true, missing: ['client_ambiguous'], createdAt: now - 90 * 60_000 }),
];
// Synthetic directory answer: invented names, only the clients that match what was written.
export const CLIENTS: ClientSearch = { available: true, written: 'Lupe', revision: 'rev-r9', version: '1', current: { id: null, official: null, resolution: 'ambiguous' },
  items: [
    { id: 'cli_1', label: 'Guadalupe Rentería Soto', reason: 'diminutive_full', strong: false, place: 'Ciudad de ejemplo' },
    { id: 'cli_2', label: 'Lupita Arredondo', reason: 'diminutive', strong: false, place: null },
    { id: 'cli_3', label: 'Guadalupe Islas', reason: 'diminutive', strong: false, place: 'Pueblo de ejemplo' },
  ] };
export const ALIASES: AliasProposals = { version: '1', items: [
  { id: 'alias_1', alias: 'Mafer', official: 'María Fernanda de la Garza Villaseñor', client_id: 'cli_mf', seller: { id: 'sel_a', name: 'Lupita' },
    recorded: new Date(now - 2 * H).toISOString() },
  { id: 'alias_2', alias: 'la güera de Zapopan', official: 'Rosa Elena Quintero', client_id: 'cli_4', seller: { id: 'sel_b', name: 'Vendedora ···5678' },
    recorded: new Date(now - 26 * H).toISOString() },
] };

export const HOME: Home = {
  agent: { state: 'active', checked: new Date(now - 4 * 60_000).toISOString(), message: 'Observando y organizando mensajes nuevos.', mode: 'auto' },
  cycle: { id: 'cyc_1', label: 'Cierre del martes 15 dic', close: '2026-12-15', pickup: '2026-12-16', status: 'open', version: 1, daysToClose: 6, daysToPickup: 7,
    closedSuppliers: [], schedule: [] },
  proposedCycle: null,
  counts: { productsWithoutSupplier: 2, productsWithoutSupplierTotal: 3, waiting: 3, waitingPieces: 5, ambiguous: 1, blockedBySupplier: 1,
    confirmedPieces: 6, deniedPieces: 1, pendingNotices: 3, sellersToNotify: 2, awaitingInterpretation: 2 },
  purchase: { cents: 6 * 27950, complete: false, unknownPieces: 2 },
  tasks: [
    { kind: 'assign_supplier', count: 2, blocked: 1 },
    { kind: 'resolve_requests', count: 3, pieces: 5 },
    { kind: 'review_ambiguous', count: 1 },
    { kind: 'send_notices', count: 3, sellers: 2 },
    { kind: 'prepare_closure', supplier: south, cycle: 'cyc_1', waiting: 0, confirmed: 2 },
  ],
  version: '1',
};

const pieces = (ls: Line[]) => ({ requests: ls.length, requested: ls.reduce((n, l) => n + (l.quantity ?? 0), 0),
  confirmed: ls.reduce((n, l) => n + l.confirmed, 0), denied: ls.reduce((n, l) => n + l.denied, 0),
  waiting: ls.reduce((n, l) => n + (l.actionable ? l.waiting ?? 0 : 0), 0), blocked: ls.reduce((n, l) => n + (l.actionable ? 0 : l.waiting ?? 0), 0),
  unknownQuantity: ls.filter(l => l.quantity == null).length,
  actionable: ls.filter(l => l.actionable && (l.waiting ?? 0) > 0).map(l => ({ id: l.id, version: l.version, revision: l.revision,
    supplier: l.supplier?.id ?? null, cycle: l.cycle, waiting: l.waiting ?? 0, confirmed: l.confirmed, denied: l.denied })) });
export const PURCHASES: Purchases = {
  cycle: HOME.cycle, version: '1',
  groups: [north, south, null].map(s => {
    const ls = LINES.filter(l => (l.supplier?.id ?? null) === (s?.id ?? null));
    const byProduct = new Map<string, Line[]>();
    ls.forEach(l => byProduct.set(l.product!.id, [...(byProduct.get(l.product!.id) ?? []), l]));
    return { supplier: s, closed: false, pieces: pieces(ls), amount: { cents: ls.reduce((n, l) => n + l.confirmed * (l.cost.cents ?? 0), 0), complete: true, unknownPieces: 0 },
      products: [...byProduct.values()].map(pl => ({ product: { id: pl[0].product!.id, title: pl[0].product!.title, photo: PHOTO(pl[0].product!.id), photos: 3, kind: 'publication' },
        amount: { cents: pl.reduce((n, l) => n + l.confirmed * (l.cost.cents ?? 0), 0), complete: true, unknownPieces: 0 }, ...pieces(pl),
        variants: [...new Map(pl.map(l => [`${l.size}|${l.color}`, pl.filter(x => x.size === l.size && x.color === l.color)])).values()]
          .map(vl => ({ size: vl[0].size, color: vl[0].color, unit: vl[0].cost, lines: vl.map(x => x.id), ...pieces(vl) })) })) };
  }),
};

export const CYCLE: CycleDetail = {
  cycle: HOME.cycle!, version: '1', total: { cents: 3 * 27950 + 31450 + 2 * 22500, complete: false, unknownPieces: 1 },
  others: [{ ...HOME.cycle!, id: 'cyc_2', label: 'Cierre del martes 22 dic', close: '2026-12-22', pickup: '2026-12-23', daysToClose: 13, daysToPickup: 14 }],
  suppliers: [
    { supplier: north, status: 'open', total: { cents: 3 * 27950 + 2 * 22500, complete: true, unknownPieces: 0 }, final: null, difference: null, adjustments: [],
      adjustmentTotal: { cents: 0, complete: true, unknownPieces: 0 }, totalWithAdjustments: { cents: 3 * 27950 + 2 * 22500, complete: true, unknownPieces: 0 },
      pending: [LINES[0], LINES[1]], lines: [
        { request: 'r1', product: 'pub_a1', title: a1.title, photo: PHOTO('a1'), size: 'M', color: 'Rojo', client: 'Ana Sofía Ramírez', seller: 'sel_a', confirmed: 3, denied: 0, unitCents: 27950, costState: 'estimated', origin: 'whatsapp' },
        { request: 'r7', product: 'pub_a1', title: a1.title, photo: PHOTO('a1'), size: 'M', color: 'Verde', client: 'Lucía', seller: 'sel_a', confirmed: 0, denied: 1, unitCents: 27950, costState: 'estimated', origin: 'whatsapp' },
        { request: 'r8', product: 'pub_a6', title: a6.title, photo: PHOTO('a6'), size: null, color: null, client: null, seller: null, confirmed: 2, denied: 0, unitCents: 22500, costState: 'estimated', origin: 'manual' },
      ] },
    { supplier: south, status: 'closed', closedAt: new Date(now - 2 * H).toISOString(), closedBy: 'u1', total: { cents: 31450, complete: false, unknownPieces: 1 },
      final: { cents: 33000, note: null, at: new Date(now - H).toISOString() }, difference: null, moved: [],
      adjustments: [{ ...LINES[7], id: 'adj1', reason: 'Agregada al recoger' }], adjustmentTotal: { cents: 2 * 22500, complete: true, unknownPieces: 0 },
      totalWithAdjustments: { cents: 31450 + 2 * 22500, complete: false, unknownPieces: 1 },
      lines: [
        { request: 'r6', product: 'pub_a3', title: a3.title, photo: PHOTO('a3'), size: 'G', color: 'Azul', client: 'Paty', seller: 'sel_a', confirmed: 1, denied: 0, unitCents: 31450, costState: 'estimated', origin: 'whatsapp' },
        { request: 'r9', product: 'pub_a5', title: a5.title, photo: PHOTO('a5'), size: 'CH', color: 'Blanco', client: 'Carmen', seller: 'sel_b', confirmed: 1, denied: 0, unitCents: null, costState: 'unknown', origin: 'whatsapp' },
      ] },
  ],
};
export const CYCLES: CycleList = { version: '1', proposed: { close: '2026-12-22', pickup: '2026-12-23' }, cycles: [
  { ...CYCLE.others[0], suppliersClosed: 0, closedAmount: { cents: 0, complete: true } },
  { ...HOME.cycle!, suppliersClosed: 1, closedAmount: { cents: 31450, complete: false } },
  { ...HOME.cycle!, id: 'cyc_0', label: 'Cierre del martes 8 dic', close: '2026-12-08', pickup: '2026-12-09', status: 'closed', daysToClose: -1, daysToPickup: 0, suppliersClosed: 2, closedAmount: { cents: 412300, complete: true } },
] };

export const NOTICES: Notices = {
  mode: 'simulation', version: '1', awaitingClient: 1, withoutRecipient: 1,
  batches: [
    { seller: { id: 'sel_a', name: 'Lupita' }, channel: 'simulation', items: [
      { id: 'n1', line: 'r6', kind: 'result', confirmed: 1, denied: 0, quantity: 1, seller: 'sel_a', client: 'Paty', product: a3.title, photo: PHOTO('a3'), size: 'G', color: 'Azul', createdAt: new Date(now - H).toISOString(), status: 'pending_authorization', sent: null, informed: null },
      { id: 'n2', line: 'r7', kind: 'result', confirmed: 0, denied: 1, quantity: 1, seller: 'sel_a', client: 'Lucía', product: a1.title, photo: PHOTO('a1'), size: 'M', color: 'Verde', createdAt: new Date(now - H).toISOString(), status: 'pending_authorization', sent: null, informed: null },
    ], message: 'Hola Lupita, te comparto el resultado de los apartados:\n• Paty: Vestido midi con lunares y cinturón, talla G, Azul. Apartado confirmado (1 pieza).\n• Lucía: Chamarra con grecas geométricas y cierre frontal, talla M, Verde. Agotado, no se pudo conseguir.\n\nPor favor avisa a tus clientas de lo agotado.' },
    { seller: { id: 'sel_b', name: 'Vendedora ···5678' }, channel: 'simulation', items: [
      { id: 'n3', line: 'r1', kind: 'update', confirmed: 3, denied: 0, quantity: 5, seller: 'sel_b', client: 'Ana Sofía Ramírez', product: a1.title, photo: PHOTO('a1'), size: 'M', color: 'Rojo', createdAt: new Date(now - H).toISOString(), status: 'pending_authorization', sent: null, informed: null },
    ], message: 'Hola Vendedora ···5678, te comparto el resultado de los apartados:\n• Actualización · Ana Sofía Ramírez: Chamarra con grecas geométricas y cierre frontal, talla M, Rojo. Confirmadas 3 piezas de 5, el resto sigue en espera.' },
  ],
  history: [
    { id: 'n0', line: 'r10', kind: 'result', confirmed: 0, denied: 2, quantity: 2, seller: 'sel_a', sellerName: 'Lupita', client: 'Carmen', product: 'Suéter cuello redondo con botones en hombro', photo: PHOTO('a2'), size: 'CH', color: 'Beige', createdAt: new Date(now - 20 * H).toISOString(), status: 'sent_manual', sent: { at: new Date(now - 19 * H).toISOString(), actor: 'u1' }, informed: null },
    { id: 'n00', line: 'r11', kind: 'result', confirmed: 1, denied: 0, quantity: 1, seller: 'sel_b', sellerName: 'Vendedora ···5678', client: 'Rosa', product: 'Blusa de manga globo', photo: PHOTO('a5'), size: 'M', color: 'Rosa', createdAt: new Date(now - 30 * H).toISOString(), status: 'client_informed', sent: { at: new Date(now - 29 * H).toISOString(), actor: 'u1' }, informed: { at: new Date(now - 26 * H).toISOString() } },
  ],
};

export const SUPPLIERS: Suppliers = { directoryAvailable: true, recent: [north], items: [north, south,
  { id: 'sup_3', name: 'Calzado Jalisco', provisional: false }, { id: 'sup_4', name: 'Accesorios Centro', provisional: false }] };

export type Scenario = 'data' | 'empty' | 'error' | 'slow';

// Mock of OpsApi for stories and specs. Writes succeed after a short delay; nothing is persisted.
const ratio = (ok: number, n: number) => ({ n, ok, pct: n ? Math.round(1000 * ok / n) / 10 : null });
const q = (p50: number | null) => ({ n: p50 == null ? 0 : 5, p50, p95: p50, max: p50 });
export const METRICS: PilotMetrics = {
  current: { generated_at: '2026-12-18T15:00:00Z', day: '2026-12-18',
    pilot: { id: 'piloto-2', label: 'Piloto 2', since: 1797548400, started_at: '2026-12-17T06:00:00Z', day: 2, days: 14 },
    accuracy: { requests: { reviewed: 6, confirmed: 5, corrected: 1, rejected: 0, client: ratio(5, 6), size: ratio(4, 4), product: ratio(3, 3) },
      publications: { reviewed: 2, confirmed: 2, rejected: 0, pct: 100 } },
    agreement: { client: ratio(19, 20) },
    coverage: { order_photos: { total: 24, with_request: 23, by_rules: 2, awaiting_review: 1, pct: 95.8 },
      requests: { total: 22, demand: 20, with_client: 19, with_official_client: 6, complete: 9, pct_client: 95, pct_official_client: 30, pct_complete: 45 },
      products: { total: 14, professional_title: 13, pct: 92.9 } },
    errors: { failed: 1, auto_retries: { sent: 1, done: 1 }, exceptions_for_review: 3 },
    latency: { orders_seconds: q(420), recognition_seconds: q(300), cycle_seconds: q(4) },
    consumption: { calls: 31, tokens: 410000, usd_estimated: 1.32, usd_per_day: 0.66, usd_per_request: 0.07,
      budget: { max_tokens_total: 2600000, tokens_used: 410000, pct_used: 15.8 } } },
  error: null, api: { n: 40, p50_ms: 35, p95_ms: 420, max_ms: 900 },
};

export function mockOpsApi(scenario: Scenario = 'data'): Partial<OpsApi> {
  const delay = <T>(value: T): Observable<T> => scenario === 'error' ? throwError(() => ({ status: 0 })) :
    scenario === 'slow' ? timer(60_000).pipe(map(() => value)) : of(value);
  const empty = scenario === 'empty';
  const filterLines = (q: Record<string, unknown>) => {
    const state = q['state'];
    const list = LINES.filter(l => state === 'waiting' ? l.actionable && (l.waiting ?? 0) > 0 : state === 'attention' ? l.attention :
      state === 'confirmed' ? l.confirmed > 0 : state === 'denied' ? l.denied > 0 : state === 'partial' ? l.state === 'partial' : true)
      .filter(l => !q['product'] || l.product?.id === q['product']);
    return list.sort((a, b) => Number(b.actionable) - Number(a.actionable));
  };
  const write = () => timer(400).pipe(map(() => ({ batch: 'b', seq: 1, replayed: false, keptPrevious: 0, supplier: north, cycle: 'cyc_1',
    line: 'x', product: 'y', adjustment: false, requests: [], notices: 1, withoutRecipient: 0 })));
  return {
    home: () => delay(empty ? { ...HOME, counts: { ...HOME.counts, productsWithoutSupplier: 0, productsWithoutSupplierTotal: 0, waiting: 0, waitingPieces: 0, ambiguous: 0,
      confirmedPieces: 0, deniedPieces: 0, pendingNotices: 0, sellersToNotify: 0, awaitingInterpretation: 0 }, tasks: [], cycle: null,
      proposedCycle: { close: '2026-12-15', pickup: '2026-12-16' }, purchase: { cents: 0, complete: true, unknownPieces: 0 } } : HOME),
    pulse: () => delay({ version: '1', agent: HOME.agent, generatedAt: now }),
    metrics: () => delay(empty ? { current: null, error: null, api: { n: 0, p50_ms: null, p95_ms: null, max_ms: null } } : METRICS),
    products: (q: Record<string, unknown>) => {
      const items = empty ? [] : PRODUCTS.filter(p => q['filter'] !== 'no_supplier' || !p.supplier);
      return delay<ProductPage>({ items, total: items.length, next: null, version: '1', categories: ['Ropa de dama', 'Accesorios'], suppliers: [north, south],
        withoutSupplier: empty ? 0 : PRODUCTS.filter(p => !p.supplier).length });
    },
    product: (id: string) => delay({ version: '1', product: { ...(PRODUCTS.find(p => p.id === id) ?? PRODUCTS[0]), lines: LINES.filter(l => l.product?.id === id),
      supplierHistory: [{ supplier: north, at: new Date(now - 5 * H).toISOString(), actor: 'u1' }], requestPhotos: [PHOTO('r1')] } as ProductDetail }),
    lines: (q: Record<string, unknown>) => {
      const items = empty ? [] : filterLines(q);
      const all = empty ? [] : LINES;
      const counts = { waiting: all.filter(l => l.actionable && (l.waiting ?? 0) > 0).length, attention: all.filter(l => l.attention).length,
        confirmed: all.filter(l => l.confirmed > 0).length, denied: all.filter(l => l.denied > 0).length, partial: all.filter(l => l.state === 'partial').length, open: all.length };
      return delay<LinePage>({ items, total: items.length, next: null, version: '1', counts, suppliers: [{ id: 'sup_1', name: north.name, count: 3 }],
        sellers: [{ id: 'sel_a', name: 'Lupita', count: 4 }, { id: 'sel_b', name: 'Vendedora ···5678', count: 1 }] });
    },
    line: (id: string) => delay({ version: '1', line: { ...(LINES.find(l => l.id === id) ?? LINES[0]), history: [
      { confirmed: 3, denied: 0, cycle: 'cyc_1', note: 'El proveedor solo tenía 3 en rojo', at: new Date(now - 2 * H).toISOString(), actor: 'u1' }] } }),
    purchases: () => delay(empty ? { ...PURCHASES, groups: [] } : PURCHASES),
    cycles: () => delay(empty ? { ...CYCLES, cycles: [] } : CYCLES),
    cycle: () => delay(CYCLE),
    notices: () => delay(empty ? { ...NOTICES, batches: [], history: [], awaitingClient: 0 } : NOTICES),
    suppliers: () => delay(SUPPLIERS),
    intake: () => delay<Intake>({ agent: { state: 'active', checked: new Date(now).toISOString(), message: 'Observando.' },
      publications: empty ? [] : [{ id: 'pub_c1', stage: 'candidate', validation: 'open', recognition: 'not_ready',
        text: 'NUEVO SUÉTER RAYAS · Unitalla · Precio público $399', photos: [PHOTO('p1'), PHOTO('p2')], photoProposals: 2,
        announcedPrices: [{ amount: '399', currency: null, kind: 'publication' }], sizes: ['UNITALLA'], openIssues: [], pendingMessages: 0,
        context: [], publishedAt: now - 3 * H, exception: { kind: 'association_review', actionable: true },
        recognitionIssues: [], rejectedTitle: null, autoConfirmed: 0 }],
      requests: empty ? [] : [{ id: 'line_c1', request: 'req_c1', origin: 'orders_group', seller: { id: 'sel_a', name: 'Lupita' },
        client: 'Rosa Méndez', size: 'M', color: null, quantity: null, productId: 'pub_c1', productLink: 'proposed', photos: [PHOTO('r1')],
        messages: 3, text: 'Talla M · Rosa Méndez', review: ['awaiting_semantic_interpretation', 'product_proposed'], cancelled: false,
        createdAt: now - 2 * H, exception: { kind: 'queued_interpretation', actionable: false } }],
      counts: { publications: empty ? 0 : 1, stages: { candidate: empty ? 0 : 1 }, requests: empty ? 0 : 1, requestsWithClient: empty ? 0 : 1,
        requestsWithPhoto: empty ? 0 : 1, requestsWithoutProduct: 0 }, version: '1' }),
    clients: (q: { q?: string; request?: string }) => {
      const text = (q.q ?? '').toLowerCase();
      return delay<ClientSearch>(empty ? { ...CLIENTS, items: [] } :
        { ...CLIENTS, items: text ? CLIENTS.items.filter(c => c.label.toLowerCase().includes(text)) : CLIENTS.items });
    },
    aliases: () => delay<AliasProposals>(empty ? { ...ALIASES, items: [] } : ALIASES),
    identifyMany: (body: { client_id: string; items: { id: string }[] }) => delay({ client: { id: body.client_id,
      official: CLIENTS.items.find(c => c.id === body.client_id)?.label ?? 'Clienta' }, done: body.items.length,
      results: body.items.map(i => ({ id: i.id, status: 'done' as const })) }),
    refreshClients: () => delay({ ok: true }),
    identifyClient: () => timer(400).pipe(map(() => ({ reviewId: 'identity-1' }))),
    decideAlias: write,
    photo: (s: string) => {
      const key = photoIndex.get(s) ?? 'a1';
      return of(new Blob([garmentSvg(key)], { type: 'image/svg+xml' }));
    },
    assignSupplier: write, setCost: write, decide: write, openCycle: write, reschedule: write, closeSupplier: write, recordAmount: write,
    closeCycle: write, addManual: write, markNotices: write, nameSeller: write,
    uploadMedia: () => of({ sha: PHOTO('a6'), mime: 'image/png' }),
  } as Partial<OpsApi>;
}
