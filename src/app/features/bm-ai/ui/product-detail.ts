import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { OpsApi, failure } from '../data/ops-api';
import { AgePipe, MoneyPipe, pendingLabel, variantText } from '../data/ops-format';
import { ProductDetail } from '../data/ops-models';
import { BmCostEditor } from './cost-editor';
import { BmGallery } from './gallery';
import { BmPhoto } from './photo';
import { BmPieces, BmState } from './pieces';
import { BmSheet } from './sheet';
import { BmEmpty } from './states';

@Component({
  selector: 'bm-product-detail', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, BmPhoto, BmGallery, BmCostEditor, BmPieces, BmState, BmEmpty, MoneyPipe, AgePipe, RouterLink],
  styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet [heading]="data()?.title ?? 'Producto'" [subheading]="data()?.category ?? null" [wide]="true" (closed)="closed.emit()">
      @if (error()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudo abrir el producto" [text]="error()" action="Reintentar" (act)="load()" />
      } @else if (data(); as p) {
        <div class="detail">
          <section class="compare" aria-label="Fotografías">
            <div class="set">
              <h3 class="meta">Publicación · {{ publicationPhotos().length }}</h3>
              @if (publicationPhotos().length) {
                <ul class="thumbs">
                  @for (sha of publicationPhotos(); track sha; let i = $index) {
                    <li><bm-photo [sha]="sha" [alt]="(p.title ?? 'Producto') + ', foto ' + (i + 1)" [zoomable]="true" (open)="gallery.set({ list: publicationPhotos(), start: i })" /></li>
                  }
                </ul>
              } @else { <p class="hint">Sin fotos de publicación.</p> }
            </div>
            @if (p.requestPhotos.length) {
              <div class="set">
                <h3 class="meta">Fotos enviadas en pedidos · {{ p.requestPhotos.length }}</h3>
                <ul class="thumbs">
                  @for (sha of p.requestPhotos; track sha; let i = $index) {
                    <li><bm-photo [sha]="sha" [alt]="'Foto de pedido ' + (i + 1)" [zoomable]="true" (open)="gallery.set({ list: p.requestPhotos, start: i })" /></li>
                  }
                </ul>
              </div>
            }
          </section>

          @if (p.pending.length) {
            <div class="pending" role="note">
              <span class="icon" aria-hidden="true">pending_actions</span>
              <span>Falta: {{ pendingText() }}</span>
            </div>
          }

          <section class="facts" aria-label="Datos del producto">
            <div class="fact">
              <h3 class="meta">Proveedor</h3>
              <div class="inline">
                @if (p.supplier; as s) { <strong>{{ s.name }}</strong> @if (s.provisional) { <span class="tag muted">Provisional</span> } }
                @else { <strong class="warn">Sin proveedor</strong> }
                <button type="button" class="btn" (click)="assign.emit(p)">{{ p.supplier ? 'Cambiar' : 'Asignar proveedor' }}</button>
              </div>
              @if (p.supplier && p.demand.confirmed + p.demand.denied > 0) {
                <p class="hint">Cambiarlo solo afecta a las solicitudes en espera; las ya decididas conservan su proveedor.</p>
              }
            </div>
            <div class="fact">
              <h3 class="meta">Precio público anunciado</h3>
              <strong class="num">{{ p.price.cents | bmMoney:'Sin precio' }}</strong>
              <p class="hint">{{ priceNote() }}</p>
            </div>
            <div class="fact wide">
              <h3 class="meta">Costo de adquisición</h3>
              <bm-cost-editor [product]="p" (saved)="changed.emit(); load()" />
            </div>
            @if (p.sizes.length || p.variants.length) {
              <div class="fact wide">
                <h3 class="meta">Tallas y variantes</h3>
                <p class="chips">
                  @for (s of p.sizes; track s) { <span class="chip">Talla {{ s }}</span> }
                  @for (v of p.variants; track $index) {
                    @for (c of v.colors; track $index) { @if (c.color) { <span class="chip color">{{ c.color }}</span> } }
                  }
                </p>
              </div>
            }
          </section>

          <section aria-labelledby="linked-title" class="linked">
            <div class="linked-head">
              <h3 id="linked-title" class="section-title">Solicitudes · {{ p.lines.length }}</h3>
              @if (p.lines.length) { <a class="btn ghost" routerLink="/main/ai/solicitudes" [queryParams]="{ producto: p.id, estado: 'todas' }" (click)="closed.emit()">Resolver</a> }
            </div>
            @for (l of p.lines; track l.id) {
              <div class="mini">
                <div class="mini-ph"><bm-photo [sha]="l.photo?.sha ?? null" [alt]="'Pedido de ' + (l.client ?? 'clienta')" shape="square" /></div>
                <div class="mini-main">
                  <strong>{{ l.client ?? 'Clienta sin nombre' }}</strong>
                  <span class="meta">{{ variant(l.size, l.color) }}{{ l.seller ? ', ' + l.seller.name : '' }}</span>
                  <bm-pieces [quantity]="l.quantity" [confirmed]="l.confirmed" [denied]="l.denied" [compact]="true" />
                </div>
                <bm-state [state]="l.state" [attention]="l.attention" />
              </div>
            } @empty { <p class="hint">Todavía nadie la ha pedido. Las solicitudes nuevas se vincularán aunque falten datos.</p> }
          </section>

          @if (p.supplierHistory.length) {
            <section aria-labelledby="hist-title" class="history">
              <h3 id="hist-title" class="section-title">Actividad</h3>
              <ol class="timeline">
                @for (h of p.supplierHistory; track $index) {
                  <li><span class="dot" aria-hidden="true"></span>
                    <span>{{ h.supplier ? 'Proveedor: ' + h.supplier.name : 'Se quitó el proveedor' }}</span>
                    <span class="meta">{{ h.at | bmAge }}</span></li>
                }
              </ol>
            </section>
          }
        </div>
      } @else {
        <div class="loading" role="status" aria-label="Cargando producto">
          <div class="skeleton" style="height: 180px"></div><div class="skeleton" style="height: 96px"></div>
        </div>
      }
    </bm-sheet>
    @if (gallery(); as g) { <bm-gallery [photos]="g.list" [start]="g.start" [label]="data()?.title ?? 'Producto'" (closed)="gallery.set(null)" /> }`,
  styles: [`
    .detail { display: grid; gap: var(--ui-space-24); }
    .compare { display: grid; gap: var(--ui-space-16); }
    .set { display: grid; gap: var(--ui-space-8); }
    .thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: var(--ui-space-8); }
    .pending { display: flex; gap: 8px; align-items: flex-start; padding: var(--ui-space-12); border-radius: var(--ui-radius-md);
      background: var(--bm-warn-tint); color: var(--bm-warn); font-weight: 600; }
    .facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-16); }
    .fact { display: grid; gap: 6px; align-content: start; min-width: 0; }
    .fact.wide, .fact:first-child { grid-column: 1 / -1; }
    .fact > strong { font-size: 1.25rem; }
    .inline { display: flex; align-items: center; gap: var(--ui-space-8); flex-wrap: wrap; }
    .inline strong { font-size: var(--bm-t-product); overflow-wrap: anywhere; }
    .warn { color: var(--bm-warn); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { padding: 4px 10px; border-radius: 8px; background: var(--bm-surface-2); border: 1px solid var(--bm-line); font-weight: 600; font-size: 0.875rem; }
    .linked { display: grid; gap: var(--ui-space-8); }
    .linked-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .mini { display: grid; grid-template-columns: 48px minmax(0, 1fr) auto; gap: var(--ui-space-12); align-items: center;
      padding: var(--ui-space-8) 0; border-top: 1px solid var(--bm-line); }
    .mini-main { display: grid; gap: 2px; min-width: 0; }
    .mini-main strong { overflow-wrap: anywhere; }
    .timeline { display: grid; gap: var(--ui-space-8); }
    .timeline li { display: grid; grid-template-columns: 12px 1fr auto; gap: var(--ui-space-8); align-items: center; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--bm-accent); }
    .loading { display: grid; gap: var(--ui-space-12); }
  `],
})
export class BmProductDetail implements OnInit {
  readonly productId = input.required<string>();
  /** Changes when the page refreshed its data, so the open panel shows the same version. */
  readonly refresh = input(0);
  readonly closed = output<void>();
  readonly changed = output<void>();
  readonly assign = output<ProductDetail>();
  readonly data = signal<ProductDetail | null>(null);
  readonly error = signal('');
  readonly gallery = signal<{ list: string[]; start: number } | null>(null);
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  readonly variant = variantText;
  readonly publicationPhotos = computed(() => (this.data()?.photos ?? []).filter(p => p.role !== 'request').map(p => p.sha));
  readonly pendingText = computed(() => (this.data()?.pending ?? []).map(pendingLabel).join(', '));
  readonly priceNote = computed(() => ({ announced: 'Tomado de la publicación. No es el precio oficial de venta.',
    corrected_in_chat: 'Corregido en la conversación de la publicación.', manual: 'Capturado al agregar la mercancía.',
    ambiguous: 'La publicación menciona varios precios; corrige el costo a mano.', unreadable: 'No se pudo leer el precio de la publicación.',
    missing: 'La publicación no indica precio.' } as Record<string, string>)[this.data()?.price.state ?? 'missing'] ?? '');

  constructor() {
    let first = true;
    effect(() => { this.refresh(); if (first) { first = false; return; } untracked(() => this.load()); });
  }
  ngOnInit() { this.load(); }
  load() {
    this.error.set('');
    this.api.product(this.productId()).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => this.data.set(r.product), error: e => this.error.set(failure(e).message),
    });
  }
}
