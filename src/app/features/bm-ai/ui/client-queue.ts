import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, firstValueFrom } from 'rxjs';
import { ObserverApi } from '../../observer-ai/observer-api';
import { OpsActions } from '../data/ops-actions';
import { OpsApi, failure } from '../data/ops-api';
import { matchLabel, pieces } from '../data/ops-format';
import { ClientCandidate, ClientSearch } from '../data/ops-models';
import { NameGroup, Row, clock, display } from '../data/preparation';
import { BmPhoto } from './photo';

export interface Assigned { ids: string[]; client: { id: string; official: string } }
const LIMIT = 50;

// Who the client is, before any label: the requests without a verified record are grouped by the name written in the
// chat and its seller. The person picks the official record and to which requests it applies; nothing is preassigned.
@Component({
  selector: 'bm-client-queue', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto], styleUrls: ['./bm-base.css', './client-queue.css'], templateUrl: './client-queue.html',
})
export class BmClientQueue {
  readonly groups = input.required<NameGroup[]>();
  readonly target = input<NameGroup | null>(null);
  /** Official name of a client just registered in Clientas: the directory is read again and searched by that name. */
  readonly registered = input<string | null>(null);
  readonly open = output<string | null>();
  readonly assigned = output<Assigned>();
  /** Some request changed while the person was choosing: the page reads the current data again. */
  readonly stale = output<void>();
  readonly skip = output<string>();
  readonly register = output<void>();
  readonly zoom = output<string>();

  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly choice = signal<ClientCandidate | null>(null);
  readonly query = signal('');
  readonly data = signal<ClientSearch | null>(null);
  readonly error = signal('');
  readonly notice = signal('');
  readonly searching = signal(false);
  readonly saving = signal(false);
  readonly chats = signal<ReadonlyMap<string, { text: string; time: number }[] | 'loading' | 'error'>>(new Map());
  readonly display = display;
  readonly clock = clock;
  readonly pieces = pieces;
  readonly reason = matchLabel;
  private readonly api = inject(OpsApi);
  private readonly evidence = inject(ObserverApi);
  private readonly actions = inject(OpsActions);
  private readonly destroy = inject(DestroyRef);
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sub: Subscription | null = null;
  private refreshed: string | null = null;

  readonly rows = computed(() => this.target()?.rows ?? []);
  readonly key = computed(() => this.target()?.key ?? null);
  readonly total = computed(() => this.groups().reduce((n, g) => n + g.rows.length, 0));
  readonly place = computed(() => {
    const at = this.groups().findIndex(g => g.key === this.key());
    return at < 0 ? '' : `Nombre ${at + 1} de ${this.groups().length}`;
  });
  readonly repeated = computed(() => {
    const names = (this.data()?.items ?? []).map(c => c.label.toLocaleLowerCase('es'));
    return new Set(names.filter((n, i) => names.indexOf(n) !== i));
  });

  constructor() {
    this.destroy.onDestroy(() => { if (this.timer) clearTimeout(this.timer); });
    // A new name (or the list) starts clean. Reloading the same one keeps the choice, and drops what is no longer there.
    let shown: string | null = null;
    effect(() => {
      const key = this.key(), rows = this.rows(), name = this.registered();
      untracked(() => {
        if (key === shown) {
          const ids = new Set(rows.map(r => r.id));
          this.picked.update(p => new Set([...p].filter(id => ids.has(id))));
          return;
        }
        shown = key;
        this.choice.set(null); this.data.set(null); this.error.set(''); this.notice.set(''); this.chats.set(new Map());
        // Only the request the person opened starts selected. Correcting a group already labelled starts from none.
        const first = this.target()?.identified && rows.length > 1 ? null : rows[0]?.id;
        this.picked.set(new Set(first ? [first] : []));
        if (!key) return;
        this.query.set(name && name !== this.refreshed ? name : '');
        if (name && name !== this.refreshed) { this.refreshed = name; void this.refreshDirectory(); } else this.load();
        setTimeout(() => this.title()?.nativeElement.focus());
      });
    });
  }

  name(g: NameGroup) { return g.written ? `«${g.written}»` : 'Sin nombre escrito'; }
  who(g: NameGroup) { return g.seller ?? 'Vendedora sin identificar'; }
  count(n: number) { return n === 1 ? '1 solicitud' : `${n} solicitudes`; }
  dates(rows: Row[]) {
    const days = [...new Set(rows.map(r => r.date))].sort();
    return days.length > 1 ? `${display(days[0])} al ${display(days[days.length - 1])}` : display(days[0]);
  }

  toggle(id: string) {
    this.picked.update(p => { const next = new Set(p); if (!next.delete(id) && next.size < LIMIT) next.add(id); return next; });
  }
  all() {
    const every = this.rows().slice(0, LIMIT).map(r => r.id);
    this.picked.set(new Set(this.picked().size === every.length ? [] : every));
  }

  search(value: string) {
    this.query.set(value);
    this.choice.set(null);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 250);
  }
  load() {
    const request = this.rows()[0]?.id;
    if (!request) return;
    this.sub?.unsubscribe();
    this.searching.set(true);
    this.error.set('');
    this.sub = this.api.clients({ request, q: this.query().trim() }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => { this.data.set(d); this.searching.set(false); },
      error: e => { this.error.set(failure(e).message); this.searching.set(false); },
    });
  }
  async refreshDirectory() {
    this.searching.set(true);
    try {
      let r = await firstValueFrom(this.api.refreshClients());
      if (r.retryAfterMs) {
        await new Promise(done => setTimeout(done, Math.min(r.retryAfterMs!, 10_000)));
        r = await firstValueFrom(this.api.refreshClients());
      }
      this.notice.set(r.ok ? '' : r.message ?? 'No se pudo actualizar el directorio. Intenta de nuevo.');
    } catch (e) { this.notice.set(failure(e).message); }
    if (!this.destroy.destroyed) this.load();
  }

  messages(id: string) {
    const now = this.chats().get(id);
    const put = (v: { text: string; time: number }[] | 'loading' | 'error' | null) =>
      this.chats.update(m => { const next = new Map(m); if (v) next.set(id, v); else next.delete(id); return next; });
    if (now && now !== 'error') return put(null);
    put('loading');
    this.evidence.detail('requests', id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => put(d.evidence.filter(e => e.text?.trim()).map(e => ({ text: e.text, time: e.time * 1000 }))),
      error: () => put('error'),
    });
  }

  async save() {
    const client = this.choice(), rows = this.rows().filter(r => this.picked().has(r.id));
    if (!client || !rows.length || this.saving()) return;
    const body = { client_id: client.id, items: rows.map(r => ({ id: r.id, revision: r.line.revision ?? '', seen: r.line.clientId ?? null })) };
    this.saving.set(true);
    this.notice.set('');
    try {
      const r = await this.actions.run('clients:' + this.key(), ['clients', body],
        key => firstValueFrom(this.api.identifyMany(body, key)), null, () => undefined);
      if (!r) return;
      const ids = r.results.filter(x => x.status === 'done').map(x => x.id);
      const left = r.results.filter(x => x.status !== 'done');
      if (left.length) {
        const now = [...new Set(left.map(x => x.current).filter(Boolean))].join(', ');
        this.notice.set(`${ids.length ? `Se guardaron ${ids.length}. ` : ''}${this.count(left.length)} ${left.length === 1 ? 'cambió' : 'cambiaron'} mientras elegías${now ? ` y ahora ${left.length === 1 ? 'dice' : 'dicen'} ${now}` : ''}. Revisa y vuelve a guardar.`);
        this.stale.emit();
      }
      if (ids.length) this.assigned.emit({ ids, client: r.client });
    } catch (e) { this.notice.set(failure(e).message + ' Tu elección sigue aquí.'); }
    finally { this.saving.set(false); }
  }
}
