import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OpsApi, failure } from '../data/ops-api';
import { AgePipe, MoneyPipe, COST_STATE, missingLabel, variantText } from '../data/ops-format';
import { Line } from '../data/ops-models';
import { ObserverApi, Publication } from '../../observer-ai/observer-api';
import { ReviewPanel } from '../../observer-ai/review-panel';
import { BmGallery } from './gallery';
import { BmPhoto } from './photo';
import { BmPieces, BmState } from './pieces';
import { BmSheet } from './sheet';
import { BmEmpty } from './states';

// Detail of one request: the photo the seller forwarded next to the publication, all its facts, the history of
// decisions and the evidence review. Resolving an unambiguous request never requires opening this.
@Component({
  selector: 'bm-line-detail', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, BmPhoto, BmGallery, BmPieces, BmState, BmEmpty, AgePipe, MoneyPipe], styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet [heading]="line()?.clientOfficial ?? line()?.client ?? 'Solicitud'" [subheading]="line()?.product?.title ?? null" [wide]="true" (closed)="closed.emit()">
      @if (error()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudo abrir la solicitud" [text]="error()" action="Reintentar" (act)="load()" />
      } @else if (line(); as l) {
        <div class="detail">
          <div class="photos">
            @for (sha of l.requestPhotos; track sha; let i = $index) {
              <figure><bm-photo [sha]="sha" kind="request" [showRole]="true" [alt]="'Foto enviada para ' + (l.client ?? 'la clienta')" [zoomable]="true"
                (open)="gallery.set({ list: l.requestPhotos, start: i })" /></figure>
            }
            @if (l.photo && l.photo.role !== 'request') {
              <figure><bm-photo [sha]="l.photo.sha" [kind]="l.photo.role" [showRole]="true" [alt]="l.product?.title ?? 'Producto'" [zoomable]="true"
                (open)="gallery.set({ list: [l.photo.sha], start: 0 })" /></figure>
            }
          </div>
          <div class="state"><bm-state [state]="l.state" [attention]="l.attention" />
            <bm-pieces [quantity]="l.quantity" [confirmed]="l.confirmed" [denied]="l.denied" /></div>
          @if (l.missing.length) {
            <ul class="missing" aria-label="Datos faltantes">
              @for (m of l.missing; track m) { <li><span class="icon" aria-hidden="true">error</span>{{ label(m) }}</li> }
            </ul>
          }
          <dl class="facts">
            <div class="wide"><dt>Clienta</dt><dd>{{ l.clientOfficial ?? l.client ?? 'Sin identificar' }}
              @if (l.clientId) { <span class="icon fill verified" aria-label="En el directorio de clientas">verified</span> }
              @if (l.clientOfficial && l.client && l.client !== l.clientOfficial) { <span class="meta block">Escrito en el chat: «{{ l.client }}»</span> }</dd></div>
            <div><dt>Variante</dt><dd>{{ variant(l.size, l.color) }}</dd></div>
            <div><dt>Cantidad</dt><dd class="num">{{ l.quantity ?? 'Sin definir' }}{{ l.quantityState === 'inferred' ? ' (inferida)' : '' }}</dd></div>
            <div><dt>Vendedora</dt><dd>{{ l.seller?.name ?? 'Sin vendedora' }}</dd></div>
            <div><dt>Proveedor</dt><dd>{{ l.supplier?.name ?? 'Sin proveedor' }}</dd></div>
            <div><dt>Costo por pieza</dt><dd class="num">{{ l.cost.cents | bmMoney:'Desconocido' }} <span class="meta">{{ costLabel(l) }}</span></dd></div>
            <div><dt>Recibida</dt><dd>{{ l.createdAt | bmAge }}</dd></div>
            @if (l.reason) { <div class="wide"><dt>Motivo</dt><dd>{{ l.reason }}</dd></div> }
          </dl>
          <section aria-labelledby="hist" class="history">
            <h3 id="hist" class="section-title">Historial</h3>
            <ol>
              @for (h of l.history ?? []; track $index) {
                <li><span class="dot" aria-hidden="true"></span>
                  <span>{{ h.confirmed }} confirmadas, {{ h.denied }} negadas{{ h.note ? '. ' + h.note : '' }}</span>
                  <span class="meta">{{ h.at | bmAge }}</span></li>
              } @empty { <li class="meta">Sin decisiones todavía. La solicitud está en espera.</li> }
            </ol>
          </section>
          @if (l.origin === 'whatsapp' && l.state !== 'closed') {
            <button type="button" class="btn" (click)="identify.emit(l)"><span class="icon" aria-hidden="true">person_search</span>{{ l.clientId ? 'Cambiar clienta' : 'Identificar clienta' }}</button>
          }
          @if (l.origin === 'whatsapp') {
            <button type="button" class="btn" (click)="review.emit(l)"><span class="icon" aria-hidden="true">forum</span>Ver mensajes y corregir datos</button>
          }
        </div>
      } @else {
        <div class="skeleton" style="height: 220px" role="status" aria-label="Cargando solicitud"></div>
      }
    </bm-sheet>
    @if (gallery(); as g) { <bm-gallery [photos]="g.list" [start]="g.start" [label]="line()?.product?.title ?? 'Producto'" (closed)="gallery.set(null)" /> }`,
  styles: [`
    .detail { display: grid; gap: var(--ui-space-16); }
    .photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--ui-space-8); }
    figure { margin: 0; }
    .state { display: flex; gap: var(--ui-space-12); align-items: center; flex-wrap: wrap; }
    .missing { display: grid; gap: 4px; padding: var(--ui-space-12); border-radius: var(--ui-radius-md); background: var(--bm-warn-tint); color: var(--bm-warn); font-weight: 600; }
    .missing li { display: flex; gap: 6px; align-items: center; }
    .facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-12); }
    .facts dt { font-size: var(--bm-t-meta); color: var(--bm-muted); }
    .facts dd { font-weight: 600; overflow-wrap: anywhere; }
    .facts .wide { grid-column: 1 / -1; }
    .facts .block { display: block; font-weight: 500; }
    .facts .verified { font-size: 16px; color: var(--bm-accent); vertical-align: -3px; }
    .history ol { display: grid; gap: 8px; margin-top: 8px; }
    .history li { display: grid; grid-template-columns: 12px 1fr auto; gap: 8px; align-items: center; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--bm-accent); }
  `],
})
export class BmLineDetail implements OnInit {
  readonly lineId = input.required<string>();
  readonly refresh = input(0);
  readonly closed = output<void>();
  readonly review = output<Line>();
  readonly identify = output<Line>();
  readonly line = signal<Line | null>(null);
  readonly error = signal('');
  readonly gallery = signal<{ list: string[]; start: number } | null>(null);
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  readonly variant = variantText;
  readonly label = missingLabel;
  costLabel(l: Line) { return COST_STATE[l.cost.state]; }

  constructor() {
    let first = true;
    effect(() => { this.refresh(); if (first) { first = false; return; } untracked(() => this.load()); });
  }
  ngOnInit() { this.load(); }
  load() {
    this.error.set('');
    this.api.line(this.lineId()).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => this.line.set(r.line), error: e => this.error.set(failure(e).message),
    });
  }
}

// The audited review of BM-030B (evidence, corrections, confirm or reject), reused inside a sheet.
@Component({
  selector: 'bm-review-sheet', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, ReviewPanel], styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet heading="Revisar solicitud" subheading="Mensajes originales y corrección de datos" [wide]="true" (closed)="closed.emit()">
      @if (publications(); as pubs) {
        <app-review-panel kind="requests" [item]="item()" [publications]="pubs" (saved)="saved.emit()" />
      } @else { <div class="skeleton" style="height: 200px" role="status" aria-label="Cargando evidencia"></div> }
    </bm-sheet>`,
})
export class BmReviewSheet implements OnInit {
  readonly line = input.required<Line>();
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly publications = signal<Publication[] | null>(null);
  private readonly observer = inject(ObserverApi);
  private readonly destroy = inject(DestroyRef);
  readonly item = computed(() => ({ id: this.line().id, label: this.line().client ?? 'Clienta por identificar',
    status: this.line().interpretation, reasons: this.line().missing }));
  ngOnInit() {
    this.observer.dashboard().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => this.publications.set(d.publications), error: () => this.publications.set([]),
    });
  }
}
