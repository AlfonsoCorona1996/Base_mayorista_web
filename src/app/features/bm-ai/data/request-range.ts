import type { Line, LinePage } from './ops-models';
import { day } from './preparation';

export interface RequestRange { start: string; end: string }

export function inRange(ms: number | null, range: RequestRange) {
  if (ms == null || !Number.isFinite(ms)) return false;
  const date = day(ms);
  return date >= range.start && date <= range.end;
}

function options(refs: (Line['seller'] | Line['supplier'])[]) {
  const list = new Map<string, { id: string; name: string; count: number }>();
  for (const ref of refs) {
    if (!ref) continue;
    const { id, name } = ref;
    list.set(id, { id, name, count: (list.get(id)?.count ?? 0) + 1 });
  }
  return [...list.values()];
}

// Same state predicates as lineList. Total in the historical view also includes closed lines.
export function rangePage(lines: Line[], range: RequestRange, state: keyof LinePage['counts'],
                          offset: number, limit: number, version: string): LinePage {
  const rows = lines.filter(l => inRange(l.createdAt, range));
  const states = {
    open: rows,
    waiting: rows.filter(l => l.actionable && (l.waiting ?? 0) > 0),
    attention: rows.filter(l => l.attention),
    confirmed: rows.filter(l => l.confirmed > 0),
    denied: rows.filter(l => l.denied > 0),
    partial: rows.filter(l => l.state === 'partial')
  };
  const selected = states[state].sort((a,b) => b.createdAt! - a.createdAt! || a.id.localeCompare(b.id));
  const total = selected.length;
  return { version, total, items: selected.slice(offset, offset + limit), next: offset + limit < total ? offset + limit : null,
    counts: { open: rows.length, waiting: states.waiting.length, attention: states.attention.length,
      confirmed: states.confirmed.length, denied: states.denied.length, partial: states.partial.length },
    suppliers: options(rows.map(l => l.supplier)), sellers: options(rows.map(l => l.seller)) };
}
