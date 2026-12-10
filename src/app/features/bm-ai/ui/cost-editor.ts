import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OpsApi } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { COST_STATE, MoneyPipe } from '../data/ops-format';
import { Product } from '../data/ops-models';

// Parses "279.50", "279,50" or "$1,250" into cents. Only formatting: the server validates the value again.
export function toCents(text: string): number | null {
  const clean = text.replace(/[\s$]/g, '');
  const m = clean.match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  return Number(m[1].replaceAll(',', '')) * 100 + Number(((m[2] ?? '') + '00').slice(0, 2));
}

// Inline cost correction: the estimate is computed by the server from the announced price; here the person
// corrects or confirms it without leaving the product.
@Component({
  selector: 'bm-cost-editor', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe], styleUrls: ['./bm-base.css'],
  template: `
    @let p = product();
    @if (!editing()) {
      <div class="view">
        <div class="value">
          <strong class="num" [class.unknown]="p.cost.cents == null">{{ p.cost.cents | bmMoney:'Costo desconocido' }}</strong>
          <span class="tag" [class]="'tag ' + tone()">{{ stateLabel() }}</span>
        </div>
        @if (p.cost.state !== 'estimated' && p.cost.estimateCents != null) {
          <p class="meta">Estimado automático: {{ p.cost.estimateCents | bmMoney }}</p>
        } @else if (p.cost.cents == null) {
          <p class="meta">Falta el precio público para estimarlo.</p>
        }
        <button type="button" class="btn" (click)="start()"><span class="icon" aria-hidden="true">edit</span>{{ p.cost.cents == null ? 'Escribir costo' : 'Corregir costo' }}</button>
      </div>
    } @else {
      <form class="edit" (submit)="$event.preventDefault(); save()">
        <label class="field">
          <span>Costo por pieza (MXN)</span>
          <input class="input num" inputmode="decimal" autocomplete="off" [value]="text()" (input)="text.set($any($event.target).value)"
            [attr.aria-invalid]="invalid()" aria-describedby="cost-help" />
        </label>
        <fieldset class="states">
          <legend class="sr-only">Tipo de costo</legend>
          <label class="radio"><input type="radio" name="cost-state" [checked]="state() === 'corrected'" (change)="state.set('corrected')" />Corregido</label>
          <label class="radio"><input type="radio" name="cost-state" [checked]="state() === 'final'" (change)="state.set('final')" />Definitivo</label>
        </fieldset>
        <p id="cost-help" class="hint" [class.error-text]="invalid()">{{ invalid() ? 'Escribe un importe como 279.50' : 'Definitivo: el proveedor lo confirmó. Un cálculo automático nunca lo reemplaza.' }}</p>
        <div class="row">
          <button type="button" class="btn" (click)="editing.set(false)">Cancelar</button>
          <button type="submit" class="btn primary" [disabled]="invalid() || busy()">{{ busy() ? 'Guardando…' : 'Guardar costo' }}</button>
        </div>
        @if (p.cost.state !== 'estimated' && p.cost.estimateCents != null) {
          <button type="button" class="btn ghost" [disabled]="busy()" (click)="reset()">Volver al estimado ({{ p.cost.estimateCents | bmMoney }})</button>
        }
      </form>
    }`,
  styles: [`
    .view, .edit { display: grid; gap: var(--ui-space-8); justify-items: start; }
    .edit { justify-items: stretch; }
    .value { display: flex; align-items: center; gap: var(--ui-space-8); flex-wrap: wrap; }
    strong { font-size: 1.375rem; letter-spacing: -0.01em; }
    strong.unknown { color: var(--bm-warn); font-size: 1.0625rem; }
    .states { border: 0; display: flex; gap: var(--ui-space-16); flex-wrap: wrap; }
    .radio { display: inline-flex; align-items: center; gap: 8px; min-height: var(--ui-touch-target-min); font-weight: 600; cursor: pointer; }
    .radio input { width: 20px; height: 20px; accent-color: var(--bm-accent); }
    .row { display: flex; gap: var(--ui-space-8); justify-content: flex-end; flex-wrap: wrap; }
  `],
})
export class BmCostEditor {
  readonly product = input.required<Product>();
  readonly saved = output<void>();
  readonly editing = signal(false);
  readonly text = signal('');
  readonly state = signal<'corrected' | 'final'>('corrected');
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  readonly busy = computed(() => this.actions.busy().has('cost:' + this.product().id));
  readonly invalid = computed(() => toCents(this.text()) == null);
  readonly stateLabel = computed(() => COST_STATE[this.product().cost.state]);
  readonly tone = computed(() => ({ unknown: 'warn', estimated: 'wait', corrected: 'accent', final: 'ok' })[this.product().cost.state]);

  start() {
    const c = this.product().cost.cents;
    this.text.set(c == null ? '' : (c / 100).toFixed(2));
    this.state.set(this.product().cost.state === 'final' ? 'final' : 'corrected');
    this.editing.set(true);
  }
  save() { const cents = toCents(this.text()); if (cents != null) void this.write(cents, this.state()); }
  reset() { void this.write(null, 'corrected'); }
  private async write(cents: number | null, state: 'corrected' | 'final') {
    const p = this.product();
    const body = { version: p.version, cents, state, variant: null };
    try {
      await this.actions.run('cost:' + p.id, ['cost', p.id, body], key => firstValueFrom(this.api.setCost(p.id, body, key)),
        cents == null ? 'Se restauró el costo estimado.' : 'Costo guardado.', () => this.saved.emit());
      this.editing.set(false);
    } catch { /* shown */ }
  }
}
