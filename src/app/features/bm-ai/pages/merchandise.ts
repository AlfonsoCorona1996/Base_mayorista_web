import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsHome } from '../data/ops-home';
import { Product, ProductPage } from '../data/ops-models';
import { OpsChrome } from '../data/ops-chrome';
import { OpsCache, OpsPulse } from '../data/ops-runtime';
import { BmAssignSupplier, SupplierTarget } from '../ui/assign-supplier';
import { BmGallery } from '../ui/gallery';
import { BmManualSheet } from '../ui/manual-sheet';
import { BmProductCard } from '../ui/product-card';
import { BmProductDetail } from '../ui/product-detail';
import { BmEmpty } from '../ui/states';
import { BmIntakeTray } from '../ui/intake-tray';

const FILTERS = [
  { id: 'todos', api: 'all' },
  { id: 'sin_proveedor', api: 'no_supplier' },
  { id: 'con_solicitudes', api: 'with_requests' },
  { id: 'pendientes', api: 'pending' },
] as const;
const PAGE = 40;

@Component({
  selector: 'bm-merchandise', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmProductCard, BmEmpty, BmAssignSupplier, BmProductDetail, BmGallery, BmManualSheet, BmIntakeTray], styleUrls: ['../ui/bm-base.css'],
  template: `
    <div class="tools" role="search">
      <div class="search-row">
        <label class="search">
          <span class="icon" aria-hidden="true">search</span>
          <span class="sr-only">Buscar mercancía</span>
          <input type="search" class="input" placeholder="Buscar mercancía…" [value]="q()" (input)="search($any($event.target).value)" />
        </label>
        <button type="button" class="btn toggle" [attr.aria-expanded]="filtersOpen()" aria-controls="prod-filters" (click)="filtersOpen.set(!filtersOpen())">
          <span class="icon" aria-hidden="true">filter_list</span>Filtros@if (supplier() || category()) { <span class="count num">{{ (supplier() ? 1 : 0) + (category() ? 1 : 0) }}</span> }</button>
      </div>
      <div class="extra" id="prod-filters" [class.open]="filtersOpen()">
      <label class="select-wrap"><span class="sr-only">Proveedor</span>
        <select class="input" (change)="setParam('proveedor', $any($event.target).value)">
          <option value="">Proveedor</option>
          @for (s of page()?.suppliers ?? []; track s.id) { <option [value]="s.id" [selected]="s.id === supplier()">{{ s.name }}</option> }
        </select></label>
      <label class="select-wrap"><span class="sr-only">Categoría</span>
        <select class="input" (change)="setParam('categoria', $any($event.target).value)">
          <option value="">Categoría</option>
          @for (c of page()?.categories ?? []; track c) { <option [value]="c" [selected]="c === category()">{{ c }}</option> }
        </select></label>
      </div>
      <label class="switch">
        <input type="checkbox" role="switch" [checked]="filter() === 'sin_proveedor'" (change)="setFilter($any($event.target).checked ? 'sin_proveedor' : 'todos')" />
        <span class="track" aria-hidden="true"></span><span>Sin proveedor</span>
      </label>
    </div>

    @if (error() && !page()) {
      <bm-empty tone="error" icon="cloud_off" heading="No se pudo cargar la mercancía" [text]="error()" action="Reintentar" (act)="load()" />
    } @else if (page(); as p) {
      @if (p.withoutSupplier && filter() !== 'sin_proveedor' && !selecting()) {
        <div class="pending-banner" role="region" aria-label="Productos sin proveedor">
          <span class="icon" aria-hidden="true">warning</span>
          <span class="pb-text"><strong class="num">{{ p.withoutSupplier }}</strong> producto{{ p.withoutSupplier === 1 ? '' : 's' }} sin proveedor bloquea{{ p.withoutSupplier === 1 ? '' : 'n' }} sus solicitudes</span>
          <button type="button" class="btn primary" (click)="startAssigning()">Asignar proveedor</button>
        </div>
      }
      <div class="bar">
        <p class="meta" aria-live="polite">{{ p.total }} producto{{ p.total === 1 ? '' : 's' }}</p>
        @if (p.items.length) {
          <button type="button" class="btn ghost" (click)="toggleSelecting()">{{ selecting() ? 'Cancelar selección' : 'Seleccionar' }}</button>
        }
      </div>
      @if (p.items.length) {
        <ul class="grid">
          @for (item of p.items; track item.id) {
            <li><bm-product-card [product]="item" [selectable]="selecting()" [selected]="selected().has(item.id)"
              (toggle)="toggle(item.id)" (open)="openDetail(item.id)" (photos)="openGallery(item)" (assign)="assign.set([target(item)])" /></li>
          }
        </ul>
        @if (p.next != null) {
          <button type="button" class="btn block more" [disabled]="loadingMore()" (click)="more()">{{ loadingMore() ? 'Cargando…' : 'Cargar más productos' }}</button>
        }
      } @else if (q() || filter() !== 'todos' || supplier() || category()) {
        <bm-empty icon="search_off" heading="Sin resultados" text="Ningún producto coincide con la búsqueda o el filtro." action="Ver todos" (act)="clear()" />
      } @else {
        <bm-empty icon="apparel" heading="Todavía no hay mercancía reconocida"
          text="Solo aparecen aquí las publicaciones que el agente reconoció como mercancía, con sus fotos. Lo capturado que aún no se reconoce queda en «En procesamiento». También puedes agregar mercancía a mano."
          action="Agregar mercancía" (act)="manual.set(true)" />
      }
      <bm-intake-tray kind="publications" (changed)="refresh()" />
    } @else {
      <ul class="grid" aria-hidden="true">
        @for (i of [1, 2, 3, 4, 5, 6]; track i) { <li class="ghost"><div class="skeleton ph"></div><div class="skeleton l"></div><div class="skeleton s"></div></li> }
      </ul>
    }

    @if (selecting() && selected().size) {
      <div class="bulk" role="region" aria-label="Acciones de la selección">
        <span class="num"><strong>{{ selected().size }}</strong> seleccionado{{ selected().size === 1 ? '' : 's' }}</span>
        <button type="button" class="btn primary" (click)="assignSelected()"><span class="icon" aria-hidden="true">storefront</span>Asignar proveedor</button>
      </div>
    }

    @if (detail(); as id) {
      <bm-product-detail [productId]="id" [refresh]="tick()" (closed)="closeDetail()" (changed)="refresh()" (assign)="assign.set([{ id: $event.id, title: $event.title,
        photo: $event.photos[0]?.sha ?? null, version: $event.version, supplierId: $event.supplier?.id ?? null }])" />
    }
    @if (assign(); as targets) {
      <bm-assign-supplier [products]="targets" (closed)="assign.set(null)" (done)="assigned()" />
    }
    @if (gallery(); as g) { <bm-gallery [photos]="g.photos" [label]="g.label" (closed)="gallery.set(null)" /> }
    @if (manual()) { <bm-manual-sheet (closed)="manual.set(false)" (done)="manual.set(false); refresh()" /> }`,
  styles: [`
    .tools { display: grid; gap: var(--ui-space-8); margin-bottom: var(--ui-space-8); }
    .search-row { display: flex; gap: var(--ui-space-8); }
    .search { flex: 1; min-width: 0; }
    .toggle { flex: none; gap: 6px; }
    .toggle[aria-expanded='true'] { background: var(--bm-accent-tint); border-color: var(--bm-accent); color: var(--bm-accent); }
    .count { min-width: 20px; height: 20px; border-radius: 999px; background: var(--bm-accent); color: #fff; font-size: 0.75rem; display: grid; place-items: center; }
    .extra { display: none; grid-template-columns: 1fr 1fr; gap: var(--ui-space-8); }
    .extra.open { display: grid; }
    .select-wrap { display: block; min-width: 0; }
    .switch { display: inline-flex; align-items: center; gap: 10px; min-height: var(--ui-touch-target-min); font-weight: 600; cursor: pointer; justify-self: start; }
    .switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .track { width: 48px; height: 28px; border-radius: 999px; background: #cbd5e1; position: relative; transition: background-color .15s; flex: none; }
    .track::after { content: ''; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff;
      box-shadow: 0 1px 3px rgba(15,23,42,.3); transition: transform .15s; }
    .switch input:checked + .track { background: var(--bm-accent); }
    .switch input:checked + .track::after { transform: translateX(20px); }
    .switch input:focus-visible + .track { outline: 3px solid color-mix(in srgb, var(--bm-accent) 60%, white); outline-offset: 2px; }
    .search { position: relative; display: block; }
    .search > .icon { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: var(--bm-muted); }
    .search .input { padding-left: 44px; }
    .pending-banner { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; padding: 10px 10px 10px 14px; margin-bottom: var(--ui-space-8);
      border-radius: var(--ui-radius-md); background: #fef3c7; color: #713f12; }
    .pending-banner .icon { color: #b45309; }
    .pb-text { flex: 1 1 180px; font-weight: 600; }
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--ui-touch-target-min); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-12) var(--ui-space-8); }
    .ghost { display: grid; gap: 8px; } .ghost .ph { aspect-ratio: 3 / 4; } .ghost .l { height: 16px; } .ghost .s { height: 12px; width: 60%; }
    .more { margin-top: var(--ui-space-16); }
    .bulk { position: fixed; z-index: var(--ui-z-sticky); left: 12px; right: 12px; bottom: calc(76px + env(safe-area-inset-bottom, 0px));
      display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 8px 8px 16px;
      border-radius: var(--ui-radius-lg); background: var(--bm-surface); box-shadow: var(--bm-shadow-raised); border: 1px solid var(--bm-line); }
    @media (min-width: 600px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ui-space-16) var(--ui-space-12); } }
    @media (min-width: 1024px) {
      .tools { grid-template-columns: minmax(260px, 1.3fr) minmax(360px, 2fr) auto; align-items: center; }
      .search-row .toggle { display: none; }
      .extra, .extra.open { display: grid; grid-template-columns: 1fr 1fr; }
      .grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--ui-space-16); }
      .bulk { left: auto; right: 24px; bottom: 24px; width: min(420px, calc(100% - 48px)); }
    }
  `],
})
export class MerchandisePage {
  private readonly api = inject(OpsApi);
  private readonly cache = inject(OpsCache);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pulse = inject(OpsPulse);
  private readonly home = inject(OpsHome);
  private readonly destroy = inject(DestroyRef);
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly q = computed(() => this.params().get('q') ?? '');
  readonly filter = computed(() => FILTERS.find(f => f.id === this.params().get('filtro'))?.id ?? 'todos');
  readonly detail = computed(() => this.params().get('producto'));
  readonly supplier = computed(() => this.params().get('proveedor') ?? '');
  readonly category = computed(() => this.params().get('categoria') ?? '');
  readonly page = signal<ProductPage | null>(null);
  readonly error = signal('');
  readonly loadingMore = signal(false);
  readonly selecting = signal(false);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly assign = signal<SupplierTarget[] | null>(null);
  readonly gallery = signal<{ photos: string[]; label: string } | null>(null);
  readonly manual = signal(false);
  readonly tick = signal(0);
  readonly filtersOpen = signal(false);
  private sub: Subscription | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(OpsChrome).set({ title: 'Mercancía', subtitle: 'Productos detectados en WhatsApp', icon: 'deployed_code', contextOnPhone: false,
      action: { label: 'Agregar mercancía', icon: 'add', run: () => this.manual.set(true) } });
    effect(() => { this.q(); this.filter(); this.supplier(); this.category(); untracked(() => { this.page.set(null); this.load(); }); });
    let first = true;
    effect(() => { this.pulse.version(); if (first) { first = false; return; } untracked(() => this.refresh()); });
    this.destroy.onDestroy(() => this.sub?.unsubscribe());
  }

  private query(offset: number, limit: number) {
    return { q: this.q(), filter: FILTERS.find(f => f.id === this.filter())!.api, supplier: this.supplier(), category: this.category(), offset, limit };
  }
  load() {
    this.sub?.unsubscribe();
    this.error.set('');
    const key = 'products:' + JSON.stringify(this.query(0, PAGE));
    const cached = this.cache.get<ProductPage>(key);
    if (cached) this.page.set(cached);
    this.sub = this.api.products(this.query(0, PAGE)).subscribe({
      next: p => {
        this.page.set(p);
        this.cache.set(key, p);
        if (this.pendingSelectAll && this.filter() === 'sin_proveedor') {
          this.pendingSelectAll = false;
          this.selected.set(new Set(p.items.map(i => i.id)));
        }
      }, error: e => { if (!cached) this.error.set(failure(e).message); },
    });
  }
  /** Silent refresh of the loaded range: no skeleton, scroll and selection stay. */
  refresh() {
    const loaded = Math.max(PAGE, this.page()?.items.length ?? 0);
    this.api.products(this.query(0, Math.min(100, loaded))).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: p => { this.page.set(p); this.tick.update(n => n + 1); }, error: () => undefined,
    });
    this.home.load();
  }
  more() {
    const p = this.page();
    if (!p || p.next == null) return;
    this.loadingMore.set(true);
    this.api.products(this.query(p.next, PAGE)).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: n => { this.page.set({ ...n, items: [...p.items, ...n.items.filter(i => !p.items.some(x => x.id === i.id))] }); this.loadingMore.set(false); },
      error: e => { this.error.set(failure(e).message); this.loadingMore.set(false); },
    });
  }

  private nav(params: Record<string, string | null>, replace = true) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: replace });
  }
  search(value: string) {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.nav({ q: value.trim() || null }), 250);
  }
  setFilter(id: string) { this.nav({ filtro: id === 'todos' ? null : id }); }
  setParam(key: string, value: string) { this.nav({ [key]: value || null }); }
  clear() { this.nav({ q: null, filtro: null, proveedor: null, categoria: null }); }
  openDetail(id: string) { this.nav({ producto: id }, false); }
  closeDetail() { this.nav({ producto: null }); }

  /** Shows the products without supplier, all selected, ready for one assignment. */
  startAssigning() {
    this.nav({ filtro: 'sin_proveedor' });
    this.selecting.set(true);
    this.pendingSelectAll = true;
  }
  private pendingSelectAll = false;

  toggleSelecting() { this.selecting.update(v => !v); this.selected.set(new Set()); }
  toggle(id: string) {
    const next = new Set(this.selected());
    if (!next.delete(id)) next.add(id);
    this.selected.set(next);
  }
  target(p: Product): SupplierTarget {
    return { id: p.id, title: p.title, photo: p.photos[0]?.sha ?? null, version: p.version, supplierId: p.supplier?.id ?? null };
  }
  assignSelected() {
    const items = this.page()?.items.filter(p => this.selected().has(p.id)) ?? [];
    if (items.length) this.assign.set(items.map(p => this.target(p)));
  }
  assigned() { this.assign.set(null); this.selecting.set(false); this.selected.set(new Set()); this.refresh(); }
  openGallery(p: Product) { if (p.photos.length) this.gallery.set({ photos: p.photos.map(x => x.sha), label: p.title ?? 'Producto' }); }
}
