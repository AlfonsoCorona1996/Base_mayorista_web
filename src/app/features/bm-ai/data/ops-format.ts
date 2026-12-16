import { Pipe, PipeTransform } from '@angular/core';
import { CostState, LineState } from './ops-models';

// Presentation helpers. They only format what the server decided; no business rule is computed here.

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 });
export const formatCents = (cents: number | null | undefined): string => cents == null ? 'Sin costo' : money.format(cents / 100);

@Pipe({ name: 'bmMoney', standalone: true })
export class MoneyPipe implements PipeTransform {
  transform(cents: number | null | undefined, empty = 'Sin costo'): string { return cents == null ? empty : formatCents(cents); }
}

const days = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// Business calendar dates (YYYY-MM-DD) are shown as calendar days, never shifted by the browser's zone.
export function formatDay(date: string | null | undefined): string {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${days[weekday]} ${d} ${months[m - 1]}`;
}

@Pipe({ name: 'bmDay', standalone: true })
export class DayPipe implements PipeTransform { transform(date: string | null | undefined): string { return formatDay(date); } }

export function relativeAge(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return '';
  const minutes = Math.max(0, Math.round((now - ms) / 60000));
  if (minutes < 1) return 'Ahora';
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Hace ${hours} h`;
  const d = Math.round(hours / 24);
  return d === 1 ? 'Ayer' : `Hace ${d} días`;
}

@Pipe({ name: 'bmAge', standalone: true })
export class AgePipe implements PipeTransform {
  transform(ms: number | string | null | undefined): string { return relativeAge(typeof ms === 'string' ? Date.parse(ms) : ms); }
}

export const pieces = (n: number) => n === 1 ? '1 pieza' : `${n} piezas`;

export type Tone = 'ok' | 'no' | 'warn' | 'wait' | 'muted' | 'accent';
export const LINE_STATE: Record<LineState, { label: string; icon: string; tone: Tone }> = {
  waiting: { label: 'En espera', icon: 'hourglass_top', tone: 'wait' },
  partial: { label: 'Parcial', icon: 'contrast', tone: 'warn' },
  confirmed: { label: 'Confirmada', icon: 'check_circle', tone: 'ok' },
  denied: { label: 'Negada', icon: 'block', tone: 'no' },
  closed: { label: 'Cerrada', icon: 'do_not_disturb_on', tone: 'muted' },
};

export const COST_STATE: Record<CostState, string> = {
  unknown: 'Costo desconocido', estimated: 'Estimado', corrected: 'Corregido', final: 'Definitivo',
};

const MISSING: Record<string, string> = {
  supplier_missing: 'Falta proveedor', product_missing: 'Falta identificar el producto', quantity_missing: 'Falta la cantidad',
  client_missing: 'Falta la clienta', size_missing: 'Falta la talla', color_missing: 'Falta el color',
  needs_review: 'Requiere revisión', model_uncertain: 'Interpretación incierta', link_not_exact: 'Producto por confirmar',
  quantity_inferred: 'Cantidad inferida', change_proposed: 'Hay un cambio propuesto', product_unknown: 'Producto desconocido',
  publication_not_ready: 'Publicación por validar', client_ambiguous: 'Clienta ambigua', client_unresolved: 'Clienta sin identificar',
  product_link_unconfirmed: 'Producto por confirmar', review_stale: 'La revisión anterior quedó desactualizada',
  client_alternatives: 'Hay otras clientas posibles', product_alternatives: 'Hay otros productos posibles',
  request_cancelled: 'Cancelada en el chat', request_substituted: 'Sustituida en el chat', request_inquiry: 'Es una consulta',
  request_rejected: 'Rechazada en revisión', photo_unavailable: 'Falta una fotografía', client_not_literal: 'Clienta no escrita literalmente',
  size_not_literal: 'Talla no escrita literalmente', color_not_literal: 'Color no escrito literalmente',
  quantity_not_literal: 'Cantidad no escrita literalmente', contradicts_exact_photo: 'La foto apunta a otro producto',
  photo_in_several_publications: 'La foto aparece en varias publicaciones', publication_unavailable: 'Publicación no disponible',
  product_not_in_catalog: 'Producto sin publicación', client_model_proposed: 'Clienta propuesta por el agente',
  client_identity_conflict: 'Contradice la clienta ya identificada',
  inherited_after_product_change: 'Cambió el producto: confirma talla, color y cantidad',
  color_requirement_unknown: 'Sin confirmar si el color aplica',
  client_from_rules_review: 'Clienta leída del chat con duda: confírmala', contradicts_visual_match: 'La foto se parece a otro producto',
  cross_seller_evidence: 'Mezcla mensajes de otra vendedora', photo_outside_support: 'Foto fuera de la solicitud',
  role_conflict: 'Mensaje con dos interpretaciones',
  // Informational (visible, never blocking).
  client_from_rules: 'Clienta leída del chat', size_from_rules: 'Talla leída del chat', quantity_assumed_one: '1 pieza (no se escribió cantidad)',
  reconciled_visually: 'Misma foto que la publicación', reconciled_with_history: 'Producto ya registrado en el catálogo',
  publication_in_review: 'Publicación con fotos por confirmar', product_from_order_photo: 'Producto identificado por la foto del pedido',
  size_not_applicable: 'Producto sin tallas', size_single_offered: 'Única talla ofrecida', model_uncertain_resolved: 'Duda del agente resuelta por la evidencia',
};
/** Exception kinds of the processing tray, in the operator's words. */
export const EXCEPTION: Record<string, { title: string; hint: string }> = {
  association_review: { title: 'Fotos por confirmar', hint: 'El agente y la regla de ráfaga no coinciden, o hay fotos ambiguas.' },
  recognition_unsatisfactory: { title: 'Sin nombre profesional', hint: 'El reconocimiento se ejecutó, pero el título no pasó el control de calidad.' },
  model_omitted: { title: 'Foto de pedido sin solicitud', hint: 'El agente no la incluyó en ninguna solicitud; revisa si es un pedido.' },
};
const RECOGNITION_ISSUE: Record<string, string> = {
  generic_title: 'título genérico', promotional_title: 'título promocional', commercial_data_in_title: 'precio o talla en el título',
  type_only_with_visible_traits: 'solo el tipo, con rasgos visibles', title_type_unsupported: 'tipo sin respaldo', title_missing: 'sin título',
};
export const recognitionIssue = (code: string) => RECOGNITION_ISSUE[code] ?? code.replaceAll('_', ' ');
export const missingLabel = (code: string) => MISSING[code] ?? code.replaceAll('_', ' ');

const DRIFT: Record<string, string> = { revision: 'la interpretación', productId: 'el producto', client: 'la clienta', clientId: 'la clienta identificada',
  size: 'la talla', color: 'el color', quantity: 'la cantidad' };
export const driftLabel = (field: string) => DRIFT[field] ?? field;

const PENDING: Record<string, string> = {
  supplier: 'Proveedor', public_price: 'Precio público', cost: 'Costo', title: 'Nombre', category: 'Categoría',
};
export const pendingLabel = (code: string) => PENDING[code] ?? code;

export const variantText = (size: string | null, color: string | null) =>
  [size ? 'Talla ' + size : null, color].filter(Boolean).join(', ') || 'Variante sin definir';

/** Why a directory client matches what was written. */
const MATCH: Record<string, string> = {
  exact_full: 'Nombre completo', alias_seller: 'Alias de esta vendedora', alias: 'Alias aprobado', partial_full: 'Nombre y apellido',
  diminutive_full: 'Diminutivo y apellido', typo_full: 'Escritura parecida', alias_other_seller: 'Alias de otra vendedora', first_name: 'Mismo nombre',
  diminutive: 'Diminutivo del nombre', typo_first_name: 'Nombre parecido', seller_history: 'Ya compró con esta vendedora',
};
export const matchLabel = (reason: string) => MATCH[reason] ?? 'Coincidencia';
/** Client codes that a quick identification resolves. */
export const CLIENT_CODES = ['client_missing', 'client_ambiguous', 'client_unresolved', 'client_model_proposed', 'client_identity_conflict',
  'client_alternatives', 'client_not_literal'];
