import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { OpsApi } from '../data/ops-api';
import { OpsChrome } from '../data/ops-chrome';
import { OpsPhotos } from '../data/ops-runtime';
import { Line } from '../data/ops-models';
import { captured, display, group, Group, lastDays, Mode, NameGroup, pendingNames, prepare, readLines } from '../data/preparation';
import { Assigned, BmClientQueue } from '../ui/client-queue';
import { BmGallery } from '../ui/gallery';
import { BmPhoto } from '../ui/photo';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const fromAddress = (start: string | null, end: string | null) =>
  start && end && ISO.test(start) && ISO.test(end) && start <= end ? { start, end } : lastDays(7);

@Component({
  standalone: true, selector: 'bm-preparation', changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BmPhoto, BmGallery, BmClientQueue],
  templateUrl: './preparation.html', styleUrls: ['../ui/bm-base.css', './preparation.css']
})
export class PreparationPage {
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  private readonly photos = inject(OpsPhotos);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  // The period, the view and the step travel in the address: the back button and a trip to Clientas return here.
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  /** Name just registered in Clientas (navigation state: a personal name never goes in the address). */
  readonly registered = signal<string | null>(typeof history.state?.alta === 'string' ? history.state.alta : null);
  readonly range = signal(fromAddress(this.params().get('desde'), this.params().get('hasta')));
  readonly valid = computed(() => {
    const {start, end} = this.range();
    return !!start && !!end && start <= end;
  });
  readonly lines = signal<Line[] | null>(null);
  readonly mode = signal<Mode>(this.params().get('vista') === 'prenda' ? 'product' : 'client');
  readonly gallery = signal<string[] | null>(null);
  readonly loading = signal('');
  readonly exporting = signal(false);
  readonly message = signal('');
  readonly limit = signal(25);
  readonly query = signal('');
  readonly display = display;
  readonly report = computed(() => prepare(this.lines() ?? [], this.range().start, this.range().end));
  readonly clients = computed(() => group(this.report().rows, 'client'));
  readonly labels = computed(() => this.clients().filter(c => c.label));
  readonly names = computed(() => pendingNames(this.report().rows));
  readonly manual = computed(() => captured(this.report().rows).length);
  readonly pending = computed(() => this.names().reduce((n, g) => n + g.rows.length, 0));
  readonly identifying = computed(() => this.params().get('paso') === 'identificar');
  readonly asking = signal(false);
  /** Request whose name is open. Follows the address, and changes together with the data when something is saved. */
  readonly opened = signal<string | null>(this.params().get('solicitud'));
  readonly target = computed<NameGroup | null>(() => {
    const id = this.opened();
    if (!id) return null;
    const waiting = this.names().find(g => g.rows.some(r => r.id === id));
    if (waiting) return waiting;
    const g = this.clients().find(c => c.label && c.rows.some(r => r.id === id));
    return g ? { key: g.key, written: null, seller: [...new Set(g.rows.map(r => r.line.seller?.name ?? 'Sin vendedora'))].join(', '), rows: g.rows,
      identified: true, official: g.title, clientId: g.rows[0].line.clientId ?? null } : null;
  });
  readonly products = computed(() => group(this.report().rows, 'product'));
  readonly groups = computed(() => this.mode() === 'client' ? this.clients() : this.products());
  readonly visible = computed(() => {
    const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = fold(this.query().trim());
    return this.groups().filter(g => fold(g.title).includes(q));
  });

  constructor() {
    inject(OpsChrome).set({title:'Preparación', subtitle:'Solicitudes por fecha', icon:'inventory_2', contextOnPhone:false});
    effect(() => this.opened.set(this.params().get('solicitud')));
    if (this.params().has('desde') && this.valid()) void this.load();
  }

  reset() { this.asking.set(false); this.query.set(''); this.limit.set(25); this.message.set(''); }
  quick(n: number) { this.range.set(lastDays(n)); this.reset(); }
  change(field: 'start' | 'end', value: string) {
    this.range.update(r => ({ ...r, [field]: value }));
    this.reset();
  }

  view(mode: Mode) { this.mode.set(mode); this.reset(); this.go({ vista: mode === 'product' ? 'prenda' : null }, true); }
  private go(queryParams: Record<string, string | null>, replaceUrl = false) {
    return this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl });
  }

  private saves = 0;
  private place: { box: Element; top: number } | null = null;
  /** Opens the step of names (or one of them) and remembers where the person was. */
  identify(id: string | null = null) {
    if (!this.identifying()) {
      let box: Element | null = this.host.nativeElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      box ??= document.scrollingElement;
      this.place = box && { box, top: box.scrollTop };
    }
    this.asking.set(false);
    this.opened.set(id);
    this.message.set('');
    void this.go({ paso: 'identificar', solicitud: id }).then(() => this.host.nativeElement.scrollIntoView({ block: 'start' }));
  }
  async back() {
    await this.go({ paso: null, solicitud: null });
    const at = this.place;
    if (at) setTimeout(() => at.box.scrollTo({ top: at.top }));
  }
  next(after: string) {
    const list = this.names(), at = list.findIndex(g => g.key === after);
    const g = list[at + 1];
    this.identify(g?.rows[0].id ?? null);
  }
  async assigned({ ids, client }: Assigned) {
    const correcting = this.target()?.identified, key = this.target()?.key, at = this.names().findIndex(g => g.key === key);
    const saved = new Set(ids);
    this.saves++;
    // Regrouped at once with what the server confirmed; the full read follows without closing anything.
    this.lines.update(all => all && all.map(l => saved.has(l.id) ? { ...l, clientId: client.id, clientOfficial: client.official, clientResolution: 'human_review' as const } : l));
    this.registered.set(null);
    const names = this.names();
    if (correcting) await this.back();
    else {
      const g = names.find(n => n.key === key) ?? names[at] ?? names[0];
      if (g) this.identify(g.rows[0].id); else await this.back();
    }
    this.message.set(`${ids.length === 1 ? '1 solicitud quedó' : ids.length + ' solicitudes quedaron'} con ${client.official}. ${names.length ? this.pending() + ' por identificar.' : 'No queda ninguna por identificar.'}`);
    void this.refresh();
  }
  /** Reads the data again keeping what is on screen; if it fails, what was already confirmed stays. */
  async refresh() {
    const seen = this.saves;
    try {
      const lines = await this.read(() => undefined);
      // A read that started before another save would bring back the old client: that save starts its own read.
      if (seen === this.saves) this.lines.set(lines);
    } catch { this.message.update(m => (m + ' No se pudieron actualizar los datos; usa «Actualizar datos».').trim()); }
  }
  /** Clientas keeps its own form and rules; it returns here with the period and the same name open. */
  register() { void this.router.navigate(['/main/clientas'], { queryParams: { nueva: 1, volver: this.router.url } }); }
  labelsAsked() {
    if (!this.pending() && !this.manual()) return void this.download('labels');
    this.asking.set(true);
    // On a phone the warning opens under the bottom bar: it is brought into view, or the button seems to do nothing.
    setTimeout(() => {
      const box = this.host.nativeElement.querySelector<HTMLElement>('.ask');
      box?.focus({ preventScroll: true });
      box?.scrollIntoView({ block: 'center' });
    });
  }

  private read(progress: (offset: number) => void) {
    return readLines(offset => {
      progress(offset);
      return firstValueFrom(this.api.lines({state:'all', offset, limit:100}).pipe(timeout(20000), takeUntilDestroyed(this.destroy)));
    });
  }

  async load() {
    if (!this.valid() || this.loading()) return;
    this.reset();
    this.lines.set(null);
    const {start, end} = this.range();
    if (this.params().get('desde') !== start || this.params().get('hasta') !== end) void this.go({ desde: start, hasta: end }, true);
    try {
      this.lines.set(await this.read(offset => this.loading.set(offset ? 'Leyendo solicitudes… ' + offset : 'Leyendo solicitudes…')));
    } catch {
      this.message.set('No se pudo obtener una lista completa y estable. Vuelve a generar el reporte.');
    } finally { this.loading.set(''); }
  }

  async download(kind: Mode | 'labels', single?: Group) {
    if (!this.valid() || this.exporting()) return;
    this.asking.set(false);
    const groups = single ? [single] : kind === 'labels' ? this.labels() : this.groups();
    const {start, end} = this.range();
    this.exporting.set(true);
    this.message.set('Generando PDF…');
    try {
      const { makePdf } = await import('../data/preparation-pdf');
      const result = await makePdf(kind, groups, display(start) + ' al ' + display(end), sha => this.photos.url(sha));
      if (this.destroy.destroyed) return;
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], {type:'application/pdf'}));
      a.href = url;
      const name = {client:'clientas', product:'prendas', labels:'etiquetas'}[kind];
      a.download = 'BM-' + name + '-' + start + '-' + end + (single ? '-' + single.ref : '') + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      this.message.set(result.missing ? 'PDF generado con ' + result.missing + ' renglones sin foto.' : 'PDF generado.');
    } catch {
      this.message.set('No se pudo generar el PDF. Intenta de nuevo o selecciona menos días.');
    } finally { this.exporting.set(false); }
  }
}
