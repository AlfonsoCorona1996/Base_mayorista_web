import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { CycleList, ManualItem } from '../data/ops-models';
import { toCents } from './cost-editor';
import { BmSheet } from './sheet';
import { BmSupplierPicker } from './supplier-picker';

// Merchandise that never went through WhatsApp: bought on impulse, added at pickup, or not published. It may have
// no client; it never enters the official inventory. Added to a closed supplier it becomes a linked adjustment.
@Component({
  selector: 'bm-manual-sheet', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, BmSupplierPicker], styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet [heading]="heading()" subheading="Para lo que no llegó por el grupo de WhatsApp" [wide]="true" (closed)="closed.emit()">
      <form id="manual-form" class="form" (submit)="$event.preventDefault(); save()" novalidate>
        <div class="photo-row">
          <label class="photo-drop">
            @if (preview()) { <img [src]="preview()" alt="Foto seleccionada" /> }
            @else { <span class="icon" aria-hidden="true">add_a_photo</span><span>{{ uploading() ? 'Subiendo…' : 'Foto (opcional)' }}</span> }
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" (change)="pickPhoto($event)" class="sr-only" />
          </label>
          <div class="grow">
            @if (productTitle()) {
              <p class="field-static"><span class="meta">Producto</span><strong>{{ productTitle() }}</strong></p>
            } @else {
              <label class="field"><span>Nombre del producto</span>
                <input class="input" maxlength="120" required [value]="title()" (input)="title.set($any($event.target).value)" placeholder="Ej. Pantalón palazzo de lino" /></label>
            }
            @if (photoError()) { <p class="error-text" role="alert">{{ photoError() }}</p> }
          </div>
        </div>

        <div class="field">
          <span>Proveedor</span>
          @if (supplierLabel() && !choosing()) {
            <div class="chosen"><strong>{{ supplierLabel() }}</strong><button type="button" class="btn ghost" (click)="choosing.set(true)">Cambiar</button></div>
          } @else {
            <bm-supplier-picker [current]="supplierId()" (picked)="pickSupplier($event)" />
          }
        </div>

        <div class="grid">
          <label class="field"><span>Talla</span><input class="input" maxlength="30" [value]="size()" (input)="size.set($any($event.target).value)" /></label>
          <label class="field"><span>Color</span><input class="input" maxlength="40" [value]="color()" (input)="color.set($any($event.target).value)" /></label>
          <label class="field"><span>Cantidad</span><input class="input num" type="number" inputmode="numeric" min="1" max="999" required
            [value]="quantity()" (input)="quantity.set(+$any($event.target).value)" /></label>
          @if (!productTitle()) {
            <label class="field"><span>Precio público</span><input class="input num" inputmode="decimal" [value]="publicText()"
              (input)="publicText.set($any($event.target).value)" placeholder="Opcional" aria-describedby="public-help" />
              <span id="public-help" class="hint">{{ estimateHint() }}</span></label>
          }
          <label class="field"><span>Costo por pieza</span><input class="input num" inputmode="decimal" [value]="costText()"
            (input)="costText.set($any($event.target).value)" [placeholder]="productTitle() ? 'Usa el del producto' : 'Opcional'" /></label>
          <label class="field"><span>Clienta</span><input class="input" maxlength="60" [value]="client()" (input)="client.set($any($event.target).value)" placeholder="Opcional" /></label>
          @if (sellers().length) {
            <label class="field"><span>Vendedora</span>
              <select class="input" (change)="seller.set($any($event.target).value)">
                <option value="">Sin vendedora</option>
                @for (s of sellers(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
              </select></label>
          }
          <label class="field"><span>Ciclo</span>
            <select class="input" (change)="cycle.set($any($event.target).value)">
              @for (c of cycles()?.cycles ?? []; track c.id) {
                <option [value]="c.id" [selected]="c.id === cycle()">{{ c.label }}{{ c.status === 'closed' ? ' (cerrado: ajuste)' : '' }}</option>
              } @empty { <option value="">Abre un ciclo primero</option> }
            </select></label>
        </div>

        <fieldset class="field status">
          <legend class="sr-only">Estado</legend>
          <span>Estado</span>
          <div class="seg">
            <label [class.on]="decided() === 'confirmed'"><input type="radio" name="decided" class="sr-only" [checked]="decided() === 'confirmed'" (change)="decided.set('confirmed')" />
              <span class="icon" aria-hidden="true">check_circle</span>Comprada o apartada</label>
            <label [class.on]="decided() === 'waiting'"><input type="radio" name="decided" class="sr-only" [checked]="decided() === 'waiting'" (change)="decided.set('waiting')" />
              <span class="icon" aria-hidden="true">hourglass_top</span>En espera</label>
          </div>
        </fieldset>
        <label class="field"><span>Motivo del agregado</span>
          <input class="input" maxlength="200" required [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Ej. el proveedor ofreció otra prenda al recoger" /></label>
        @if (problem()) { <p class="error-text" role="alert">{{ problem() }}</p> }
      </form>
      <div sheet-actions class="footer">
        <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
        <button type="submit" form="manual-form" class="btn primary lg grow" [disabled]="saving() || uploading()">{{ saving() ? 'Guardando…' : heading() }}</button>
      </div>
    </bm-sheet>`,
  styles: [`
    .form { display: grid; gap: var(--ui-space-16); }
    .photo-row { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: var(--ui-space-12); align-items: start; }
    .photo-drop { aspect-ratio: 3 / 4; border: 1.5px dashed var(--bm-line-strong); border-radius: var(--ui-radius-md); display: grid;
      place-content: center; justify-items: center; gap: 4px; text-align: center; font-size: var(--bm-t-meta); color: var(--bm-muted);
      cursor: pointer; overflow: hidden; background: var(--bm-surface-2); }
    .photo-drop:focus-within { outline: 3px solid var(--bm-accent-tint); }
    .photo-drop img { width: 100%; height: 100%; object-fit: contain; }
    .grow { flex: 1; display: grid; gap: 8px; min-width: 0; }
    .field-static { display: grid; gap: 4px; }
    .chosen { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--ui-control-height-comfortable);
      padding: 0 4px 0 12px; border: 1px solid var(--bm-line-strong); border-radius: var(--ui-radius-md); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-16) var(--ui-space-12); }
    .status { border: 0; }
    .seg { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 4px; border-radius: var(--ui-radius-md); background: var(--bm-surface-2); }
    .seg label { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: var(--ui-touch-target-min); padding: 0 8px;
      border-radius: 10px; font-weight: 600; cursor: pointer; text-align: center; font-size: 0.875rem; }
    .seg label.on { background: var(--bm-surface); box-shadow: 0 1px 3px rgba(15,23,42,.14); color: var(--bm-accent); }
    .seg label:focus-within { outline: 3px solid var(--bm-accent-tint); }
    .footer { display: flex; gap: var(--ui-space-8); width: 100%; }
    .footer .grow { flex: 1; display: inline-flex; }
    @media (max-width: 400px) { .grid { grid-template-columns: 1fr; } }
  `],
})
export class BmManualSheet implements OnInit, OnDestroy {
  readonly productId = input<string | null>(null);
  readonly productTitle = input<string | null>(null);
  readonly cycleId = input<string | null>(null);
  readonly heading = input('Agregar mercancía');
  readonly defaultDecided = input<'confirmed' | 'waiting'>('confirmed');
  readonly done = output<void>();
  readonly closed = output<void>();
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly destroy = inject(DestroyRef);
  readonly title = signal(''); readonly size = signal(''); readonly color = signal(''); readonly quantity = signal(1);
  readonly publicText = signal(''); readonly costText = signal(''); readonly client = signal(''); readonly seller = signal('');
  readonly cycle = signal(''); readonly decided = signal<'confirmed' | 'waiting'>('confirmed'); readonly reason = signal('');
  readonly supplierId = signal<string | null>(null); readonly supplierName = signal<string | null>(null); readonly choosing = signal(false);
  readonly photo = signal<string | null>(null); readonly preview = signal<string | null>(null);
  readonly uploading = signal(false); readonly photoError = signal(''); readonly problem = signal('');
  readonly cycles = signal<CycleList | null>(null);
  readonly sellers = signal<{ id: string; name: string }[]>([]);
  readonly saving = computed(() => this.actions.busy().has('manual'));
  readonly supplierLabel = computed(() => this.supplierName());
  // The estimate itself is computed by the server after saving; the screen never applies the business rule.
  readonly estimateHint = computed(() => toCents(this.publicText()) == null && this.publicText().trim() ?
    'Escribe un importe como 559.00.' : 'Si dejas el costo vacío, se estimará a partir del precio público.');

  ngOnInit() {
    this.decided.set(this.defaultDecided());
    this.api.cycles().pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: c => {
      this.cycles.set(c);
      const preferred = this.cycleId() ?? c.cycles.find(x => x.status === 'open')?.id ?? c.cycles[0]?.id ?? '';
      this.cycle.set(preferred);
    } });
    this.api.lines({ state: 'all', limit: 1 }).pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: p => this.sellers.set(p.sellers) });
  }
  ngOnDestroy() { const url = this.preview(); if (url) URL.revokeObjectURL(url); }

  pickSupplier(s: { id: string } | { name: string }) {
    if ('id' in s) {
      this.supplierId.set(s.id);
      this.api.suppliers().subscribe(d => this.supplierName.set([...d.items, ...d.recent].find(x => x.id === s.id)?.name ?? 'Proveedor'));
    } else { this.supplierId.set(null); this.supplierName.set(s.name); }
    this.choosing.set(false);
  }

  async pickPhoto(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.photoError.set('');
    if (file.size > 6 * 1024 * 1024) { this.photoError.set('La foto pesa más de 6 MB.'); return; }
    const old = this.preview();
    if (old) URL.revokeObjectURL(old);
    this.preview.set(URL.createObjectURL(file));
    this.uploading.set(true);
    try { this.photo.set((await firstValueFrom(this.api.uploadMedia(file))).sha); }
    catch (e) { this.photo.set(null); this.photoError.set(failure(e).message); }
    finally { this.uploading.set(false); }
  }

  async save() {
    this.problem.set('');
    const quantity = Math.trunc(this.quantity());
    const publicCents = this.publicText().trim() ? toCents(this.publicText()) : null;
    const costCents = this.costText().trim() ? toCents(this.costText()) : null;
    if (!this.productId() && !this.title().trim()) return this.problem.set('Escribe el nombre del producto.');
    if (!this.supplierLabel()) return this.problem.set('Elige el proveedor.');
    if (!(quantity >= 1 && quantity <= 999)) return this.problem.set('La cantidad debe estar entre 1 y 999.');
    if (this.publicText().trim() && publicCents == null) return this.problem.set('Revisa el precio público, por ejemplo 559.00.');
    if (this.costText().trim() && costCents == null) return this.problem.set('Revisa el costo, por ejemplo 279.50.');
    if (!this.reason().trim()) return this.problem.set('Escribe el motivo del agregado.');
    if (!this.cycle()) return this.problem.set('Abre un ciclo antes de agregar mercancía.');
    const body: ManualItem & { supplierName?: string } = {
      ...(this.productId() ? { product: this.productId()! } : { title: this.title().trim(), photo: this.photo() ?? undefined, publicCents }),
      supplier: this.supplierId() ?? '', ...(this.supplierId() ? {} : { supplierName: this.supplierName()! }),
      size: this.size().trim() || undefined, color: this.color().trim() || undefined, quantity, costCents,
      client: this.client().trim() || undefined, seller: this.seller() || undefined, cycle: this.cycle(),
      decided: this.decided(), reason: this.reason().trim(),
    };
    try {
      const r = await this.actions.run('manual', ['manual', body], key => firstValueFrom(this.api.addManual(body, key)), null, () => undefined);
      if (r) { this.done.emit(); }
    } catch (e) { this.problem.set((e as { message?: string }).message ?? 'No se guardó.'); }
  }
}
