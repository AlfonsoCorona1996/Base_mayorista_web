import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';

export type Kind = 'publications' | 'requests';
export interface Item { id: string; label: string; status: string; reasons: string[] }
export interface Publication extends Item { photos: number; sizes: string[]; prices: string[]; recognition: string | null }
export interface RequestItem extends Item {
  quantity: number | null; size: string | null; color: string | null; link: string; quantityState: string; product: string | null;
}
export interface Variant { size: string | null; color: string | null; pieces: number; inferred: number; unknown: number }
export interface Dashboard {
  observer: { mode: string; checked: string; generated: string; halt: string | null; failed: boolean;
    calls: number; tokens: number; errors: number; ready: number } | null;
  publications: Publication[]; requests: RequestItem[]; awaiting: number;
  purchases: { id: string; label: string; confirmed: Variant[]; complete: Variant[]; pending: Variant[] }[];
}
export interface Fields {
  client: string | null; client_id: string | null; size: string | null; color: string | null; quantity: number | null;
  product: { publication_id: string } | { provisional_id: string } | null;
}
export interface Detail {
  current: { client: string | null; size: string | null; color: string | null; quantity: number | null; link: string; product: string | null } | null;
  revision: string;
  evidence: { id: string; text: string; time: number; photo: boolean; anchor: boolean; include: boolean | null; reason: string }[];
  events: { id: string; action: string; reasons: string[]; apply: boolean | null; note: string | null; changes: [string,string][] }[];
  fields: Fields | null; provisional: string | null; contradictions: string[];
}
export interface Review {
  revision: string; decision: 'confirm' | 'reject'; fields: Fields | null; note: string;
  choices: Record<string, boolean | null>; acknowledged: string[];
}
@Injectable({ providedIn: 'root' })
export class ObserverApi {
  private readonly http = inject(HttpClient);
  private readonly base = environment.aiApiBaseUrl.replace(/\/+$/, '') + '/api/experimental/v1/ai';
  private readonly headers = { 'X-Business-Id': 'bm', 'ngsw-bypass': 'true' };
  dashboard() { return this.http.get<Dashboard>(this.base + '/dashboard', { headers: this.headers }); }
  detail(kind: Kind, id: string) { return this.http.get<Detail>(this.resource(kind, id), { headers: this.headers }); }
  photo(kind: Kind, id: string, message: string) {
    return this.http.get(this.resource(kind, id) + '/photos/' + encodeURIComponent(message), { headers: this.headers, responseType: 'blob' });
  }
  review(kind: Kind, id: string, body: Review, key: string) {
    return this.http.post<{reviewId: number}>(this.resource(kind, id) + '/reviews', body,
      { headers: { ...this.headers, 'Idempotency-Key': key } });
  }
  private resource(kind: Kind, id: string) { return this.base + '/' + kind + '/' + encodeURIComponent(id); }
}
export function errorText(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 401 || error.status === 403) return 'La sesión o los permisos actuales impiden el acceso al piloto.';
    if (typeof error.error?.message === 'string') return error.error.message;
  }
  return 'No se pudo consultar el piloto TEST. Comprueba la conexión y vuelve a intentar.';
}

const labels: Record<string,string> = {
  ready: 'Lista', review: 'En revisión', rejected: 'Rechazada', confirmed: 'Confirmada', complete: 'Completa sin revisar',
  pending: 'Pendiente', cancelled: 'Cancelada', inquiry: 'Consulta', substituted: 'Sustituida', exact: 'Exacto',
  provisional: 'Provisional', proposed: 'Propuesto', reviewed: 'Revisado', none: 'Sin vínculo',
  explicit: 'Explícita', inferred: 'Inferida', unknown: 'Desconocida', done: 'Disponible',
  awaiting_authorization: 'Pendiente de autorización', not_ready: 'Pendiente de validación', client_missing: 'Falta la clienta',
  size_missing: 'Falta la talla', quantity_missing: 'Falta la cantidad', product_missing: 'Falta el producto',
  quantity_inferred: 'Cantidad inferida', link_not_exact: 'Vínculo de producto por confirmar',
  change_proposed: 'Cambio propuesto', model_uncertain: 'Interpretación incierta', product_unknown: 'Producto desconocido',
  publication_not_ready: 'Publicación por validar', update: 'Corrección', cancel: 'Cancelación', substitute: 'Sustitución',
  client: 'Clienta', size: 'Talla', color: 'Color', quantity: 'Cantidad',
};
export function label(code: string): string { return labels[code] ?? code.replaceAll('_', ' '); }
