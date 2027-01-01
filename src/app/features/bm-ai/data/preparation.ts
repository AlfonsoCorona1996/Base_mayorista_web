import type { Line, LinePage } from './ops-models';

const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit'
});
export const day = (ms: number) => calendar.format(ms);
const time = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hour12: false });
export const clock = (ms: number) => time.format(ms);
export const display = (iso: string) => iso.split('-').reverse().join('/');
export function lastDays(n: number) {
  const end = day(Date.now());
  return { start: new Date(Date.parse(end) - (n - 1) * 86400000).toISOString().slice(0, 10), end };
}

export async function readLines(read: (offset: number) => Promise<LinePage>) {
  const items: Line[] = [];
  const ids = new Set<string>();
  let first: LinePage | undefined;
  for (;;) {
    const page = await read(items.length);
    first ??= page;
    if (page.version !== first.version || page.total !== first.total) throw Error('changed');
    for (const item of page.items) {
      if (ids.has(item.id)) throw Error('duplicate');
      ids.add(item.id);
      items.push(item);
    }
    if (page.next == null && items.length === page.total) return items;
    if (!page.items.length || page.next !== items.length || items.length >= page.total) throw Error('incomplete');
  }
}

/** Resolutions backed by an official record. Anything else, including unknown or future values, needs a person. */
const VERIFIED: readonly (string | null | undefined)[] = ['directory', 'human_review', 'memory'];

export type Mode = 'client' | 'product';
export function prepare(lines: Line[], start: string, end: string) {
  let undated = 0, closed = 0;
  const rows = lines.flatMap(l => {
    if (l.createdAt == null || !Number.isFinite(new Date(l.createdAt).getTime())) { undated++; return []; }
    const date = day(l.createdAt);
    if (date < start || date > end) return [];
    if (l.state === 'closed') { closed++; return []; }
    // Labels carry only the official name: the text written in the chat never identifies a client.
    const official = l.clientOfficial?.trim();
    const identified = !!(official && l.clientId && VERIFIED.includes(l.clientResolution));
    const photo = l.photo?.sha || l.requestPhotos[0] || null;
    return [{
      id: l.id, date, at: l.createdAt, identified, photo, line: l, written: l.client?.trim() || null,
      clientKey: identified ? 'c:' + l.clientId : 'r:' + l.id,
      client: official || l.client?.trim() || 'Sin clienta', ref: (identified ? l.clientId! : l.id).slice(-6),
      productKey: l.product?.id ? 'p:' + l.product.id : 'r:' + l.id,
      product: l.product?.title || 'Prenda por identificar',
      supplier: l.supplier?.name || 'Sin proveedor identificado',
      variant: [l.size, l.color].filter(Boolean).join(' · ') || 'Sin variante indicada',
      quantity: l.quantity, review: l.attention || l.overDecided || !!l.drift?.length,
      status: [l.confirmed && l.confirmed + ' conf.', l.denied && l.denied + ' neg.',
        l.waiting && l.waiting + ' pend.'].filter(Boolean).join(' · ') || 'Por revisar'
    }];
  });
  return { rows, closed, undated };
}

export type Row = ReturnType<typeof prepare>['rows'][number];
export function group(rows: Row[], mode: Mode) {
  const map = new Map<string, Row[]>();
  for (const row of rows) {
    const key = mode === 'client' ? row.clientKey : row.productKey;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(row);
  }
  const by = mode === 'client' ? 'supplier' : 'client';
  return Array.from(map, ([key, list]) => {
    list.sort((a,b) => a[by].localeCompare(b[by], 'es') || a.date.localeCompare(b.date));
    const first = list[0];
    return { key, title: first[mode], rows: list, ref: first.ref,
      label: mode === 'client' && first.identified,
      total: list.reduce((sum, r) => sum + (r.quantity ?? 0), 0),
      unknown: list.some(r => r.quantity == null) };
  }).sort((a,b) => a.title.localeCompare(b.title, 'es'));
}
export type Group = ReturnType<typeof group>[number];

/** Requests of one written name and one seller (to identify), or of one official client (to correct). */
export interface NameGroup { key: string; written: string | null; seller: string | null; rows: Row[]; identified: boolean;
  official: string | null; clientId: string | null }
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Captured by hand: the server has no way to give them an official client yet, so they are never offered to identify. */
export const captured = (rows: Row[]) => rows.filter(r => !r.identified && r.line.origin !== 'whatsapp');
/** Without a written name or a known seller there is nothing that proves two requests are of the same person. */
export function pendingNames(rows: Row[]): NameGroup[] {
  const map = new Map<string, NameGroup>();
  for (const row of rows) {
    if (row.identified || row.line.origin !== 'whatsapp') continue;
    const seller = row.line.seller;
    const key = row.written && seller ? 'n:' + seller.id + ':' + fold(row.written) : 'r:' + row.id;
    if (!map.has(key)) map.set(key, { key, written: row.written, seller: seller?.name ?? null, rows: [], identified: false, official: null, clientId: null });
    map.get(key)!.rows.push(row);
  }
  for (const g of map.values()) g.rows.sort((a, b) => a.at - b.at);
  return [...map.values()].sort((a, b) => b.rows.length - a.rows.length || a.rows[0].at - b.rows[0].at);
}
