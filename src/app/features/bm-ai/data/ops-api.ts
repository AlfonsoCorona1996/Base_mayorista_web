import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  CycleDetail, CycleList, Decision, DecisionResult, Home, LinePage, ManualItem, Notices, ProductPage, ProductDetail, Pulse, Purchases,
  SupplierRef, Suppliers, WriteResult, Line, ClientSearch, AliasProposals, Intake, BatchReviewResult, PilotMetrics,
  DirectoryRefresh, IdentifyManyBody, IdentifyManyResult,
} from './ops-models';

type Query = Record<string, string | number | null | undefined>;

// Client of /api/experimental/v1/ai/ops. Authentication comes from the existing interceptors; every write carries an
// Idempotency-Key chosen by the caller so a retry after a lost response never duplicates the decision.
@Injectable({ providedIn: 'root' })
export class OpsApi {
  private readonly http = inject(HttpClient);
  private readonly base = environment.aiApiBaseUrl.replace(/\/+$/, '') + '/api/experimental/v1/ai/ops';
  private readonly headers = { 'X-Business-Id': 'bm', 'ngsw-bypass': 'true' };

  private get<T>(path: string, query: Query = {}): Observable<T> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v != null && v !== '') params = params.set(k, String(v));
    return this.http.get<T>(this.base + path, { headers: this.headers, params });
  }
  private post<T = WriteResult>(path: string, body: unknown, key: string): Observable<T> {
    return this.http.post<T>(this.base + path, body, { headers: { ...this.headers, 'Idempotency-Key': key } });
  }

  home() { return this.get<Home>('/home'); }
  pulse() { return this.get<Pulse>('/pulse'); }
  intake() { return this.get<Intake>('/intake'); }
  metrics() { return this.get<PilotMetrics>('/metrics'); }
  products(q: Query) { return this.get<ProductPage>('/products', q); }
  product(id: string) { return this.get<{ product: ProductDetail; version: string }>('/products/' + encodeURIComponent(id)); }
  lines(q: Query) { return this.get<LinePage>('/requests', q); }
  line(id: string) { return this.get<{ line: Line; version: string }>('/requests/' + encodeURIComponent(id)); }
  purchases(q: Query) { return this.get<Purchases>('/purchases', q); }
  cycles() { return this.get<CycleList>('/cycles'); }
  cycle(id: string) { return this.get<CycleDetail>('/cycles/' + encodeURIComponent(id)); }
  notices() { return this.get<Notices>('/notices'); }
  suppliers(q = '') { return this.get<Suppliers>('/suppliers', { q }); }
  clients(q: { q?: string; request?: string }) { return this.get<ClientSearch>('/clients', q); }
  aliases() { return this.get<AliasProposals>('/aliases'); }
  photo(sha: string, size: 'thumb' | 'full') {
    return this.http.get(this.base + '/photos/' + sha, { headers: this.headers, params: { size }, responseType: 'blob' });
  }

  assignSupplier(body: { products: string[]; supplier: { id: string } | { name: string } | null; versions: Record<string, number> }, key: string) {
    return this.post<WriteResult & { keptPrevious: number; supplier: SupplierRef | null }>('/products/supplier', body, key);
  }
  setCost(product: string, body: { version: number; cents: number | null; state: 'corrected' | 'final'; variant?: { size: string | null; color: string | null } | null }, key: string) {
    return this.post('/products/' + encodeURIComponent(product) + '/cost', body, key);
  }
  decide(decisions: Decision[], key: string, note: string | null = null) {
    return this.post<DecisionResult>('/requests/decisions', { decisions, note }, key);
  }
  openCycle(body: { close: string; pickup: string }, key: string) { return this.post<WriteResult & { cycle: string }>('/cycles', body, key); }
  reschedule(cycle: string, body: { version: number; close: string; pickup: string; reason: string | null }, key: string) {
    return this.post('/cycles/' + encodeURIComponent(cycle) + '/schedule', body, key);
  }
  closeSupplier(cycle: string, supplier: string, body: { moveTo: string | null }, key: string) {
    return this.post('/cycles/' + encodeURIComponent(cycle) + '/suppliers/' + encodeURIComponent(supplier) + '/close', body, key);
  }
  recordAmount(cycle: string, supplier: string, body: { cents: number; note: string | null }, key: string) {
    return this.post('/cycles/' + encodeURIComponent(cycle) + '/suppliers/' + encodeURIComponent(supplier) + '/amount', body, key);
  }
  closeCycle(cycle: string, body: { moveTo: string | null }, key: string) {
    return this.post('/cycles/' + encodeURIComponent(cycle) + '/close', body, key);
  }
  addManual(body: ManualItem, key: string) { return this.post<WriteResult & { line: string; product: string; adjustment: boolean }>('/manual-items', body, key); }
  markNotices(items: string[], action: 'sent' | 'informed', key: string) { return this.post('/notices/marks', { items, action }, key); }
  nameSeller(seller: string, name: string, key: string) { return this.post('/sellers/' + encodeURIComponent(seller) + '/name', { name }, key); }
  /** Who the client is: an official directory id, or none (the written name is kept and no client is created). */
  identifyClient(request: string, body: { revision: string | null; client: string; client_id: string | null }, key: string) {
    return this.post<{ reviewId: number | string }>('/requests/' + encodeURIComponent(request) + '/client', body, key);
  }
  /** One official client for the requests the person selected; each one is checked against what she was seeing. */
  identifyMany(body: IdentifyManyBody, key: string) { return this.post<IdentifyManyResult>('/requests/clients', body, key); }
  /** Reads the official directory now, to choose a client that was just registered. */
  refreshClients() { return this.post<DirectoryRefresh>('/clients/refresh', {}, newKey()); }
  decideAlias(body: { proposal: string; decision: 'approve' | 'reject' }, key: string) { return this.post('/aliases/decisions', body, key); }
  /** Audited batch review from the exceptions tray (each item keeps its own revision check and receipt). */
  reviewBatch(kind: 'publications' | 'requests', ids: string[], decision: 'confirm' | 'reject', key: string) {
    return this.post<BatchReviewResult>('/' + kind + '/review', { ids, decision }, key);
  }
  uploadMedia(file: Blob) {
    return this.http.post<{ sha: string; mime: string }>(this.base + '/media', file,
      { headers: { ...this.headers, 'Content-Type': file.type || 'application/octet-stream' } });
  }
}

export interface OpsFailure { status: number; message: string; details: Record<string, unknown>; conflict: boolean; offline: boolean }

export function failure(error: unknown): OpsFailure {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { message?: unknown; details?: unknown } | null;
    const message = typeof body?.message === 'string' ? body.message :
      error.status === 0 ? 'Sin conexión con el servidor del piloto. Revisa la red y vuelve a intentar.' :
      error.status === 401 || error.status === 403 ? 'Tu sesión o tus permisos no permiten esta operación.' :
      error.status === 409 ? 'Otra persona cambió estos datos. Se cargó la versión actual.' :
      'El servidor no pudo completar la operación. No se guardó ningún cambio.';
    const details = body?.details && typeof body.details === 'object' ? body.details as Record<string, unknown> : {};
    return { status: error.status, message, details, conflict: error.status === 409, offline: error.status === 0 };
  }
  return { status: -1, message: 'Ocurrió un error inesperado. No se guardó ningún cambio.', details: {}, conflict: false, offline: false };
}

export const newKey = () => crypto.randomUUID();
