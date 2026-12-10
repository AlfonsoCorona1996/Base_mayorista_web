import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MoneyPipe } from '../data/ops-format';
import { Product } from '../data/ops-models';
import { BmPhoto } from './photo';

// Catalog card: the photo carries recognition; name, sizes and colors, the two prices that matter for buying, and the
// next action. A missing supplier is flagged on the photo because it blocks purchasing.
@Component({
  selector: 'bm-product-card', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto, MoneyPipe], styleUrls: ['./bm-base.css'],
  template: `
    @let p = product();
    <article class="card" [class.selected]="selected()" [attr.aria-labelledby]="'p-' + p.id">
      <div class="media">
        <bm-photo [sha]="p.photos[0]?.sha ?? null" [kind]="p.photos[0]?.role ?? null" [alt]="title()" [more]="p.photos.length - 1"
          [zoomable]="!selectable()" (open)="photos.emit()" />
        @if (!p.supplier) { <span class="flag"><span class="icon" aria-hidden="true">warning</span>Sin proveedor</span> }
        @else if (p.kind === 'manual') { <span class="flag neutral"><span class="icon" aria-hidden="true">edit_note</span>Agregado a mano</span> }
        @if (selectable()) {
          <label class="select">
            <input type="checkbox" [checked]="selected()" (change)="toggle.emit()" />
            <span class="sr-only">Seleccionar {{ title() }}</span>
          </label>
        }
      </div>
      <div class="body">
        <h3><button type="button" class="title" [id]="'p-' + p.id" (click)="open.emit()">{{ title() }}</button></h3>
        @if (p.sizes.length) { <p class="attr">Tallas: {{ p.sizes.join(', ') }}</p> }
        @if (p.colors.length) { <p class="attr">Colores: {{ p.colors.join(', ') }}</p> }
        <dl class="prices">
          <div><dt>Precio público</dt><dd class="num" [class.unknown]="p.price.cents == null">{{ p.price.cents | bmMoney:'Sin precio' }}</dd></div>
          <div><dt>@if (p.cost.state === 'final') { Costo definitivo } @else if (p.cost.state === 'corrected') { Costo corregido }
            @else { <span class="short" aria-hidden="true">Costo est.</span><span class="long">Costo estimado</span> }</dt>
            <dd class="num" [class.unknown]="p.cost.cents == null">{{ p.cost.cents | bmMoney:'Desconocido' }}</dd></div>
        </dl>
        <div class="foot">
          <span class="requests" [class.zero]="!p.demand.requests">
            <span class="icon" aria-hidden="true">group</span>
            <span class="num">{{ p.demand.requests }}</span> solicitud{{ p.demand.requests === 1 ? '' : 'es' }}
          </span>
          @if (p.supplier; as s) {
            <span class="supplier" [attr.title]="s.name"><span class="icon" aria-hidden="true">storefront</span>{{ s.name }}</span>
          } @else if (!selectable()) {
            <button type="button" class="btn primary assign" (click)="assign.emit()">Asignar proveedor</button>
          }
        </div>
      </div>
    </article>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .card { height: 100%; display: flex; flex-direction: column; background: var(--bm-surface); border: 1px solid var(--bm-line);
      border-radius: var(--ui-radius-lg); overflow: hidden; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
    .card.selected { border-color: var(--bm-accent); box-shadow: 0 0 0 2px var(--bm-accent) inset; }
    .media { position: relative; padding: 8px 8px 0; }
    .flag { position: absolute; left: 16px; top: 16px; display: inline-flex; align-items: center; gap: 4px; max-width: calc(100% - 64px);
      padding: 3px 10px 3px 7px; border-radius: 999px; background: #fde68a; color: #713f12; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
    .flag .icon { font-size: 16px; }
    .flag.neutral { background: rgba(255,255,255,.94); color: var(--bm-ink-2); }
    .select { position: absolute; top: 8px; right: 8px; width: var(--ui-touch-target-min); height: var(--ui-touch-target-min);
      display: grid; place-items: center; cursor: pointer; }
    .select input { width: 24px; height: 24px; accent-color: var(--bm-accent); cursor: pointer; }
    .body { display: flex; flex-direction: column; gap: 4px; padding: var(--ui-space-12); flex: 1; }
    h3 { font-size: inherit; }
    .title { padding: 0; border: 0; background: none; font: inherit; font-weight: 700; font-size: 1rem; line-height: 1.25; text-align: left;
      color: var(--bm-ink); cursor: pointer; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .title:hover { text-decoration: underline; text-underline-offset: 3px; }
    .attr { font-size: var(--bm-t-meta); color: var(--bm-ink-2); overflow-wrap: anywhere; }
    .prices { display: grid; grid-template-columns: 1fr 1fr; margin-top: 6px; }
    .prices div { display: grid; grid-template-rows: 1fr auto; gap: 1px; min-width: 0; }
    .long { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .prices div + div { padding-left: 10px; border-left: 1px solid var(--bm-line-strong); }
    .prices dt { font-size: 0.6875rem; color: var(--bm-muted); font-weight: 600; }
    .prices dd { font-size: 1.0625rem; font-weight: 800; letter-spacing: -0.01em; }
    .prices dd.unknown { font-size: 0.875rem; font-weight: 600; color: var(--bm-warn); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: auto; padding-top: 10px; }
    .requests { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 0 10px; border-radius: 10px;
      background: var(--bm-surface-2); border: 1px solid var(--bm-line); font-size: var(--bm-t-meta); font-weight: 600; color: var(--bm-ink-2); }
    .requests .icon { font-size: 17px; }
    .requests.zero { color: var(--bm-muted); }
    .supplier { display: inline-flex; align-items: center; gap: 4px; min-width: 0; flex: 1 1 110px; font-size: var(--bm-t-meta); font-weight: 600; color: var(--bm-ink-2);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .supplier .icon { font-size: 17px; color: var(--bm-ok); }
    .assign { flex: 1 1 140px; min-width: 0; padding: 0 10px; font-size: 0.875rem; white-space: nowrap; }
    @media (min-width: 768px) {
      .title { font-size: 1.125rem; } .prices dd { font-size: 1.25rem; }
      .short { display: none; } .long { position: static; width: auto; height: auto; overflow: visible; clip: auto; }
    }
  `],
})
export class BmProductCard {
  readonly product = input.required<Product>();
  readonly selectable = input(false);
  readonly selected = input(false);
  readonly open = output<void>();
  readonly photos = output<void>();
  readonly assign = output<void>();
  readonly toggle = output<void>();
  readonly title = computed(() => this.product().title ?? 'Producto sin nombre');
}
