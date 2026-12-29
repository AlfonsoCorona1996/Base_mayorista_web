import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { day, display } from '../data/preparation';
import { AgePipe, CLIENT_CODES, MoneyPipe, driftLabel, missingLabel } from '../data/ops-format';
import { Line } from '../data/ops-models';
import { BmPhoto } from './photo';
import { BmPieces, BmState } from './pieces';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface DecisionIntent { line: Line; confirmed: number; denied: number; verb: 'confirm' | 'deny' }

// One request, readable in seconds: what product (photo + name), which variant and how many, for whom, from which
// supplier, and what to do. An unambiguous request is resolved with one tap on Confirmar or Negar. On phones the card
// is compact (photo, product, variant and quantity in one block, client first, seller and supplier on one line).
@Component({
  selector: 'bm-request-row', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto, BmPieces, BmState, AgePipe, MoneyPipe], styleUrls: ['./bm-base.css'],
  template: `
    @let l = line();
    <article class="row" [class.selected]="selected()" [class.blocked]="blocked()" [class.drift]="l.drift.length > 0" [attr.aria-labelledby]="'t-' + l.id">
      @if (selectable()) {
        <label class="select">
          <input type="checkbox" [checked]="selected()" [disabled]="!canDecide()" (change)="toggle.emit()" />
          <span class="sr-only">Seleccionar solicitud de {{ clientName() ?? 'clienta sin nombre' }}</span>
        </label>
      }
      <div class="photo">
        <bm-photo [sha]="l.photo?.sha ?? null" [kind]="l.photo?.role ?? null" [alt]="title()" [zoomable]="true"
          [more]="(l.product?.photos ?? 0) + l.requestPhotos.length - 1" (open)="photos.emit()" />
      </div>
      <div class="product">
        <h3><button type="button" class="title" [id]="'t-' + l.id" (click)="open.emit()">{{ title() }}</button></h3>
        <p class="variant">
          <span><span class="lbl">Talla:&nbsp;</span><strong>{{ l.size ?? '—' }}</strong></span>
          <span><span class="lbl">Color:&nbsp;</span><strong>{{ l.color ?? '—' }}</strong></span>
          <span class="qty num">{{ l.quantity == null ? 'Sin cantidad' : '× ' + l.quantity }}</span>
        </p>
        <p class="money">
          @if (l.price != null) { <strong class="num price">{{ l.price | bmMoney }}</strong> }
          <span class="cost"><span>{{ l.cost.state === 'estimated' ? 'Costo est.' : 'Costo' }}</span>
            <strong class="num" [class.unknown]="l.cost.cents == null">{{ l.cost.cents | bmMoney:'desconocido' }}</strong></span>
        </p>
      </div>
      <dl class="people">
        <div class="client"><dt><span class="icon" aria-hidden="true">person</span><span class="lbl">Clienta:</span></dt>
          <dd>{{ clientName() ?? 'Sin nombre' }}@if (l.clientId) {<span class="icon fill verified" aria-label="En el directorio">verified</span>}
            @if (writtenDiffers()) { <span class="written">escrito: «{{ l.client }}»</span> }</dd></div>
        <div><dt><span class="icon" aria-hidden="true">badge</span><span class="lbl">Vendedora:</span></dt><dd>{{ l.seller?.name ?? 'Sin vendedora' }}</dd></div>
        <div><dt><span class="icon" aria-hidden="true">local_shipping</span><span class="lbl">Proveedor:</span></dt>
          <dd [class.missing]="!l.supplier">{{ l.supplier?.name ?? 'Sin proveedor' }}</dd></div>
      </dl>
      <div class="status">
        @if (l.createdAt) { <span class="age"><span class="icon" aria-hidden="true">schedule</span>{{ showDate() ? localDate(l.createdAt) : (l.createdAt | bmAge) }}</span> }
        @if (l.previousPilot) { <span class="tag" title="Solicitud del piloto anterior: se conserva tal como quedó">Piloto 1</span> }
        @if (l.completedByRules) { <span class="tag" title="El agente no relacionó la foto; la clienta se tomó del nombre escrito después">Completada por reglas</span> }
        @if (blocked()) { <span class="tag warn"><span class="icon" aria-hidden="true">lock</span>Bloqueada</span> }
        @else { <bm-state [state]="l.state" [attention]="l.attention" /> }
        @if ((l.quantity ?? 0) > 1 || l.state === 'partial') {
          <bm-pieces [quantity]="l.quantity" [confirmed]="l.confirmed" [denied]="l.denied" [compact]="true" />
        }
      </div>
      @if (l.drift.length) {
        <p class="note drift-note"><span class="icon" aria-hidden="true">sync_problem</span>
          <span>Cambió en el grupo después de decidir: {{ driftText() }}. Lo comprometido se conserva.</span></p>
      } @else if (l.overDecided) {
        <p class="note drift-note"><span class="icon" aria-hidden="true">warning</span><span>Hay más piezas decididas que solicitadas.</span></p>
      }
      <div class="actions">
        @if (canDecide()) {
          <button type="button" class="btn ok decide" [disabled]="busy()" (click)="decide('confirm')" [attr.aria-label]="busy() === 'confirm' ? null : confirmLabel()">
            <span class="icon" aria-hidden="true">check</span>{{ busy() === 'confirm' ? 'Guardando…' : confirmShort() }}
          </button>
          <button type="button" class="btn no decide" [disabled]="busy()" (click)="decide('deny')">
            <span class="icon" aria-hidden="true">close</span>{{ busy() === 'deny' ? 'Guardando…' : 'Negar' }}
          </button>
        } @else if (l.actionable && (l.drift.length || l.overDecided)) {
          <button type="button" class="btn primary decide" [disabled]="busy()" (click)="partial.emit()"><span class="icon" aria-hidden="true">fact_check</span>Revisar y confirmar</button>
        } @else if (l.actionable) {
          <span class="done" [class]="'done ' + l.state" aria-hidden="true">
            <span class="icon">{{ l.state === 'denied' ? 'close' : 'check' }}</span>{{ l.state === 'denied' ? 'Negada' : l.state === 'partial' ? 'Parcial' : 'Confirmada' }}
          </span>
          <button type="button" class="btn change" [disabled]="busy()" (click)="partial.emit()"><span class="icon" aria-hidden="true">sync</span>Cambiar</button>
        } @else if (l.state !== 'closed') {
          <p class="why"><span class="icon" aria-hidden="true">error</span>{{ missing() }}</p>
          @if (onlySupplierMissing()) {
            <button type="button" class="btn primary decide" (click)="assign.emit()">Asignar proveedor</button>
          } @else if (onlyClientMissing()) {
            <button type="button" class="btn primary decide" (click)="identify.emit()"><span class="icon" aria-hidden="true">person_search</span>Elegir clienta</button>
          } @else if (l.origin === 'whatsapp') {
            <button type="button" class="btn decide" (click)="review.emit()"><span class="icon" aria-hidden="true">fact_check</span>Completar datos</button>
          }
        } @else {
          <p class="why muted">{{ missing() }}</p>
        }
        <div class="more" (focusout)="blur($event)" (keydown.escape)="menu.set(false)">
          <button type="button" class="btn ghost icon-only kebab" [attr.aria-expanded]="menu()" aria-haspopup="true"
            [attr.aria-label]="'Más acciones para ' + (clientName() ?? 'esta solicitud')" (click)="menu.set(!menu())">
            <span class="icon" aria-hidden="true">more_vert</span>
          </button>
          @if (menu()) {
            <ul class="menu">
              <li><button type="button" (click)="menu.set(false); open.emit()"><span class="icon" aria-hidden="true">info</span>Ver detalle</button></li>
              @if (l.actionable && (l.quantity ?? 0) > 1) {
                <li><button type="button" (click)="menu.set(false); partial.emit()"><span class="icon" aria-hidden="true">tune</span>Resolver por piezas</button></li>
              }
              <li><button type="button" (click)="menu.set(false); photos.emit()"><span class="icon" aria-hidden="true">photo_library</span>Ver fotos</button></li>
              @if (l.origin === 'whatsapp' && l.state !== 'closed') {
                <li><button type="button" (click)="menu.set(false); identify.emit()"><span class="icon" aria-hidden="true">person_search</span>{{ l.clientId ? 'Cambiar clienta' : 'Identificar clienta' }}</button></li>
              }
              @if (l.origin === 'whatsapp') {
                <li><button type="button" (click)="menu.set(false); review.emit()"><span class="icon" aria-hidden="true">forum</span>Mensajes y corrección</button></li>
              }
            </ul>
          }
        </div>
      </div>
    </article>`,
  styles: [`
    /* Layout follows the space the list really has (side menu open or closed), not the screen width. */
    :host { display: block; container-type: inline-size; }
    .row { position: relative; display: grid; grid-template-columns: 72px minmax(0, 1fr);
      grid-template-areas: "photo product" "people people" "status status" "note note" "actions actions";
      gap: 8px var(--ui-space-12); padding: var(--ui-space-12); background: var(--bm-surface);
      border: 1px solid var(--bm-line); border-radius: var(--ui-radius-lg); box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
    .row.selected { border-color: var(--bm-accent); box-shadow: 0 0 0 1px var(--bm-accent) inset; }
    .row.blocked, .row.drift { border-left: 4px solid #f59e0b; }
    .row.blocked .photo { opacity: .78; }
    .select { position: absolute; top: 4px; left: 4px; z-index: 1; display: grid; place-items: center;
      width: var(--ui-touch-target-min); height: var(--ui-touch-target-min); cursor: pointer; }
    .select input { width: 22px; height: 22px; accent-color: var(--bm-accent); cursor: pointer; }
    .photo { grid-area: photo; }
    .product { grid-area: product; min-width: 0; display: grid; gap: 3px; align-content: start; }
    h3 { font-size: inherit; }
    .title { padding: 0; border: 0; background: none; font: inherit; font-weight: 700; font-size: 1rem;
      line-height: 1.25; text-align: left; color: var(--bm-ink); cursor: pointer; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .title:hover { text-decoration: underline; text-underline-offset: 3px; }
    .variant { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; font-size: 0.875rem; color: var(--bm-ink-2); }
    .variant strong { color: var(--bm-ink); }
    .lbl { color: var(--bm-muted); }
    .qty { padding: 1px 8px; border-radius: 6px; background: var(--bm-ink); color: #fff; font-weight: 700; font-size: 0.8125rem; }
    .money { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 12px; }
    .price { font-size: 1.0625rem; font-weight: 800; letter-spacing: -0.01em; }
    .cost { display: inline-flex; gap: 4px; align-items: baseline; font-size: 0.75rem; color: var(--bm-muted); }
    .cost strong { font-size: 0.875rem; color: var(--bm-ink); font-weight: 700; }
    .cost strong.unknown { color: var(--bm-warn); }
    .people { grid-area: people; display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 0.8125rem; color: var(--bm-ink-2); }
    .people div { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
    .people dt { display: inline-flex; align-items: center; gap: 4px; color: var(--bm-muted); }
    .people .icon { font-size: 16px; }
    .people .lbl { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .people dd { overflow-wrap: anywhere; }
    .people .client { flex-basis: 100%; align-items: baseline; }
    .people .client dd { font-weight: 700; color: var(--bm-ink); font-size: 0.9375rem; }
    .people .verified { font-size: 15px; margin-left: 3px; color: var(--bm-accent); vertical-align: -2px; }
    .people .written { display: block; font-weight: 500; font-size: var(--bm-t-meta); color: var(--bm-muted); }
    .people .missing { color: var(--bm-warn); font-weight: 600; }
    .status { grid-area: status; display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
    .age { display: inline-flex; align-items: center; gap: 4px; font-size: var(--bm-t-meta); color: var(--bm-ink-2); font-weight: 600; }
    .age .icon { font-size: 16px; }
    .note { grid-area: note; display: flex; gap: 6px; align-items: flex-start; padding: 8px 10px; border-radius: 10px;
      background: var(--bm-warn-tint); color: var(--bm-warn); font-size: var(--bm-t-meta); font-weight: 600; }
    .note .icon { font-size: 18px; }
    .actions { grid-area: actions; display: flex; flex-wrap: wrap; gap: var(--ui-space-8); align-items: center; }
    .decide { flex: 1 1 0; min-height: var(--ui-control-height-comfortable); white-space: nowrap; padding-inline: 12px; }
    .done { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: var(--ui-touch-target-min);
      border-radius: var(--ui-radius-md); background: var(--bm-surface-2); color: var(--bm-muted); font-weight: 600; }
    .change { flex: 1 1 0; }
    .why { flex: 1 1 100%; display: flex; gap: 6px; align-items: flex-start; color: var(--bm-warn); font-weight: 600; font-size: var(--bm-t-meta); }
    .why .icon { font-size: 18px; }
    .why.muted { color: var(--bm-muted); font-weight: 500; flex-basis: auto; flex-grow: 1; }
    .more { position: relative; flex: none; }
    .kebab { border: 1px solid var(--bm-line-strong); color: var(--bm-ink-2); }
    .menu { position: absolute; right: 0; bottom: calc(100% + 6px); z-index: var(--ui-z-raised); min-width: 230px; padding: 6px;
      background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-md); box-shadow: var(--bm-shadow-raised); }
    .menu button { width: 100%; display: flex; align-items: center; gap: 10px; min-height: var(--ui-touch-target-min); padding: 0 12px;
      border: 0; border-radius: 10px; background: none; font: inherit; color: var(--bm-ink); text-align: left; cursor: pointer; }
    .menu button:hover, .menu button:focus-visible { background: var(--bm-surface-2); }
    .menu .icon { color: var(--bm-muted); font-size: 20px; }
    @container (min-width: 640px) {
      .row { grid-template-columns: 88px minmax(0, 1fr) minmax(190px, auto);
        grid-template-areas: "photo product actions" "photo people actions" "photo status actions" "photo note actions"; align-items: start; }
      .row:has(.select) { padding-left: 52px; }
      .select { top: 50%; transform: translateY(-50%); left: 6px; }
      .title { font-size: var(--bm-t-product); }
      .actions { display: grid; grid-template-columns: minmax(150px, 1fr) auto; align-self: center; }
      .actions > :not(.more) { grid-column: 1; }
      .more { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
      .decide, .done, .change { min-height: var(--ui-control-height); }
      .why { max-width: 220px; }
      .menu { bottom: auto; top: calc(100% + 6px); }
    }
    @container (min-width: 1120px) {
      .row { grid-template-columns: 88px minmax(0, 1.35fr) minmax(170px, 1fr) minmax(150px, auto) minmax(200px, auto);
        grid-template-areas: "photo product people status actions" "photo note note note actions"; align-items: center;
        padding: var(--ui-space-12) var(--ui-space-16); }
      .people { flex-direction: column; flex-wrap: nowrap; padding-left: var(--ui-space-16); border-left: 1px solid var(--bm-line); align-self: stretch; justify-content: center; }
      .people .lbl { position: static; width: auto; height: auto; overflow: visible; clip: auto; }
      .people .client { flex-basis: auto; }
      .people .client dd { font-size: 0.875rem; }
      .status { flex-direction: column; align-items: flex-start; padding-left: var(--ui-space-16); border-left: 1px solid var(--bm-line); align-self: stretch; justify-content: center; }
      .actions { justify-content: end; }
    }
  `],
})
export class BmRequestRow {
  readonly showDate = input(false);
  readonly localDate = (ms: number) => display(day(ms));
  readonly line = input.required<Line>();
  readonly busy = input<'confirm' | 'deny' | 'other' | null>(null);
  readonly selectable = input(false);
  readonly selected = input(false);
  readonly decided = output<DecisionIntent>();
  readonly partial = output<void>();
  readonly assign = output<void>();
  readonly review = output<void>();
  readonly identify = output<void>();
  readonly open = output<void>();
  readonly photos = output<void>();
  readonly toggle = output<void>();
  readonly menu = signal(false);
  readonly title = computed(() => this.line().product?.title ?? (this.line().product ? 'Producto sin nombre' : 'Producto por identificar'));
  readonly canDecide = computed(() => this.line().actionable && (this.line().waiting ?? 0) > 0);
  readonly blocked = computed(() => !this.line().actionable && this.line().state !== 'closed');
  readonly confirmLabel = computed(() => {
    const l = this.line();
    return l.confirmed + l.denied > 0 ? `Confirmar ${l.waiting} restante${l.waiting === 1 ? '' : 's'}` : 'Confirmar';
  });
  /** Visible label; the full sentence stays as the accessible name. */
  readonly confirmShort = computed(() => {
    const l = this.line();
    return l.confirmed + l.denied > 0 ? `Confirmar ${l.waiting}` : 'Confirmar';
  });
  readonly missing = computed(() => this.line().missing.map(missingLabel).join('. '));
  readonly driftText = computed(() => this.line().drift.map(driftLabel).join(', '));
  /** Official name when the client was identified in the directory; otherwise what was written in the chat. */
  readonly clientName = computed(() => this.line().clientOfficial ?? this.line().client);
  readonly writtenDiffers = computed(() => {
    const l = this.line();
    return Boolean(l.clientOfficial && l.client && fold(l.clientOfficial) !== fold(l.client));
  });
  readonly onlyClientMissing = computed(() => {
    const l = this.line();
    return l.origin === 'whatsapp' && l.missing.length > 0 && l.missing.every(m => CLIENT_CODES.includes(m));
  });
  readonly onlySupplierMissing = computed(() => this.line().missing.length === 1 && this.line().missing[0] === 'supplier_missing');

  decide(verb: 'confirm' | 'deny') {
    const l = this.line();
    const w = l.waiting ?? 0;
    this.decided.emit(verb === 'confirm' ? { line: l, verb, confirmed: l.confirmed + w, denied: l.denied } :
      { line: l, verb, confirmed: l.confirmed, denied: l.denied + w });
  }
  blur(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (!next || !(event.currentTarget as HTMLElement).contains(next)) this.menu.set(false);
  }
}
