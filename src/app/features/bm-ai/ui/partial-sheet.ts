import { ChangeDetectionStrategy, Component, OnInit, computed, input, output, signal } from '@angular/core';
import { variantText } from '../data/ops-format';
import { Line } from '../data/ops-models';
import { BmPhoto } from './photo';
import { BmPieces } from './pieces';
import { BmSheet } from './sheet';

// Resolve a request piece by piece: "5 requested, 3 obtained" records exactly 3 confirmed for this client. Pieces
// already frozen by a closure cannot be reduced here; that needs an adjustment.
@Component({
  selector: 'bm-partial-sheet', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, BmPhoto, BmPieces], styleUrls: ['./bm-base.css'],
  template: `
    @let l = line();
    <bm-sheet heading="Resolver por piezas" [subheading]="(l.client ?? 'Clienta sin nombre') + ' pidió ' + (l.quantity ?? 0)" (closed)="closed.emit()">
      <div class="head">
        <div class="ph"><bm-photo [sha]="l.photo?.sha ?? null" [alt]="l.product?.title ?? 'Producto'" /></div>
        <div>
          <p class="name">{{ l.product?.title ?? 'Producto sin nombre' }}</p>
          <p class="meta">{{ variant() }}</p>
          <bm-pieces [quantity]="l.quantity" [confirmed]="confirmed()" [denied]="denied()" />
        </div>
      </div>
      <div class="steppers">
        @for (s of steppers; track s.key) {
          <div class="stepper" role="group" [attr.aria-labelledby]="'lbl-' + s.key">
            <span class="label" [id]="'lbl-' + s.key"><span class="icon fill" [class]="'icon fill ' + s.key" aria-hidden="true">{{ s.icon }}</span>{{ s.label }}</span>
            <div class="controls">
              <button type="button" class="btn icon-only" [disabled]="value(s.key) <= min(s.key) || saving()" (click)="step(s.key, -1)"
                [attr.aria-label]="'Quitar una pieza ' + s.short"><span class="icon" aria-hidden="true">remove</span></button>
              <output class="num" aria-live="polite">{{ value(s.key) }}</output>
              <button type="button" class="btn icon-only" [disabled]="waiting() === 0 || saving()" (click)="step(s.key, 1)"
                [attr.aria-label]="'Agregar una pieza ' + s.short"><span class="icon" aria-hidden="true">add</span></button>
            </div>
          </div>
        }
        <p class="rest">Quedan <strong class="num">{{ waiting() }}</strong> en espera.</p>
        @if (l.drift.length) {
          <p class="hint warn">Cambió en el grupo después de decidir. Revisa las piezas contra la versión actual ({{ l.quantity ?? 'sin cantidad' }}).</p>
        }
        @if (over()) { <p class="error-text" role="alert">Las piezas decididas superan las {{ l.quantity }} solicitadas. Reduce alguna.</p> }
        @if (l.frozen.confirmed || l.frozen.denied) {
          <p class="hint">{{ l.frozen.confirmed + l.frozen.denied }} piezas ya están en un cierre registrado y no se pueden quitar aquí.</p>
        }
      </div>
      <label class="field note">
        <span>Nota (opcional)</span>
        <input class="input" maxlength="300" [value]="note()" (input)="note.set($any($event.target).value)" placeholder="Ej. el proveedor solo tenía 3 en rojo" />
      </label>
      <div sheet-actions class="footer">
        <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
        <button type="button" class="btn primary lg grow" [disabled]="(!changed() && !reconfirm()) || saving() || over()" (click)="save()">
          {{ saving() ? 'Guardando…' : !changed() && reconfirm() ? 'Confirmar sobre la versión actual' : 'Guardar resultado' }}
        </button>
      </div>
    </bm-sheet>`,
  styles: [`
    .head { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: var(--ui-space-12); align-items: start; margin-bottom: var(--ui-space-16); }
    .head > div:last-child { display: grid; gap: 6px; }
    .name { font-weight: 600; font-size: var(--bm-t-product); overflow-wrap: anywhere; }
    .steppers { display: grid; gap: var(--ui-space-12); padding: var(--ui-space-16); border-radius: var(--ui-radius-lg); background: var(--bm-surface-2); }
    .stepper { display: flex; align-items: center; justify-content: space-between; gap: var(--ui-space-12); flex-wrap: wrap; }
    .label { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; }
    .label .ok { color: var(--bm-ok); } .label .no { color: var(--bm-no); }
    .controls { display: inline-flex; align-items: center; gap: var(--ui-space-8); }
    output { min-width: 2.5ch; text-align: center; font-size: 1.375rem; font-weight: 700; }
    .rest { color: var(--bm-ink-2); }
    .warn { color: var(--bm-warn); font-weight: 600; }
    .note { margin-top: var(--ui-space-16); }
    .footer { display: flex; gap: var(--ui-space-8); width: 100%; }
    .grow { flex: 1; }
  `],
})
export class BmPartialSheet implements OnInit {
  readonly line = input.required<Line>();
  readonly saving = input(false);
  readonly saved = output<{ confirmed: number; denied: number; note: string | null }>();
  readonly closed = output<void>();
  readonly confirmed = signal(0);
  readonly denied = signal(0);
  readonly note = signal('');
  readonly steppers = [
    { key: 'ok' as const, label: 'Conseguidas', short: 'conseguida', icon: 'check_circle' },
    { key: 'no' as const, label: 'Agotadas', short: 'agotada', icon: 'block' },
  ];
  readonly waiting = computed(() => Math.max(0, (this.line().quantity ?? 0) - this.confirmed() - this.denied()));
  readonly over = computed(() => this.confirmed() + this.denied() > (this.line().quantity ?? 0));
  readonly changed = computed(() => this.confirmed() !== this.line().confirmed || this.denied() !== this.line().denied);
  /** A request that changed in the group after the decision can be re-confirmed as is, on the current version. */
  readonly reconfirm = computed(() => this.line().drift.length > 0 && !this.line().overDecided);
  readonly variant = computed(() => variantText(this.line().size, this.line().color));

  ngOnInit() { this.confirmed.set(this.line().confirmed); this.denied.set(this.line().denied); }
  value(key: 'ok' | 'no') { return key === 'ok' ? this.confirmed() : this.denied(); }
  min(key: 'ok' | 'no') { return key === 'ok' ? this.line().frozen.confirmed : this.line().frozen.denied; }
  step(key: 'ok' | 'no', delta: number) {
    const target = key === 'ok' ? this.confirmed : this.denied;
    const next = target() + delta;
    if (next < this.min(key) || (delta > 0 && this.waiting() === 0)) return;
    target.set(next);
  }
  save() { this.saved.emit({ confirmed: this.confirmed(), denied: this.denied(), note: this.note().trim() || null }); }
}
