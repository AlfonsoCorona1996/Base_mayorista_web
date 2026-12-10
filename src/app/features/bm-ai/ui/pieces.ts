import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LINE_STATE, Tone, pieces } from '../data/ops-format';
import { LineState } from '../data/ops-models';

type Pip = 'ok' | 'no' | 'wait';

// Signature element: one pip per requested piece, so "3 of 5 confirmed" is read at a glance. Confirmed = filled
// green with a check, denied = red with a cross, waiting = hollow. Above 12 pieces it becomes a proportional bar.
// The text next to it always states the numbers, so color is never the only carrier.
@Component({
  selector: 'bm-pieces', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `
    <div class="pieces" [class.compact]="compact()">
      @if (quantity() == null) {
        <span class="tag warn"><span class="icon" aria-hidden="true">help</span>Cantidad sin definir</span>
      } @else {
        @if (pips(); as list) {
          <span class="pips" aria-hidden="true">
            @for (p of list; track $index) { <span class="pip" [class]="'pip ' + p"></span> }
          </span>
        } @else {
          <span class="bar" aria-hidden="true">
            <span class="seg ok" [style.flex-grow]="confirmed()"></span>
            <span class="seg no" [style.flex-grow]="denied()"></span>
            <span class="seg wait" [style.flex-grow]="waiting()"></span>
          </span>
        }
        <span class="summary num">{{ summary() }}</span>
      }
    </div>`,
  styles: [`
    .pieces { display: flex; align-items: center; gap: var(--ui-space-8); flex-wrap: wrap; min-width: 0; }
    .pips { display: inline-flex; gap: 3px; flex-wrap: wrap; }
    .pip { width: 14px; height: 14px; border-radius: 50%; display: inline-grid; place-items: center; }
    .pip.ok { background: var(--bm-ok); }
    .pip.ok::after { content: ''; width: 6px; height: 3px; border: 2px solid #fff; border-top: 0; border-right: 0; transform: translateY(-1px) rotate(-45deg); }
    .pip.no { background: var(--bm-no); }
    .pip.no::after { content: '×'; color: #fff; font-size: 12px; line-height: 1; font-weight: 800; }
    .pip.wait { border: 2px solid #94a3b8; background: var(--bm-surface); }
    .bar { display: flex; width: 96px; height: 10px; border-radius: 999px; overflow: hidden; background: var(--bm-wait-tint); gap: 2px; }
    .seg { flex-basis: 0; }
    .seg.ok { background: var(--bm-ok); } .seg.no { background: var(--bm-no); } .seg.wait { background: #cbd5e1; }
    .summary { font-size: var(--bm-t-meta); color: var(--bm-ink-2); font-weight: 600; }
    .compact .pip { width: 12px; height: 12px; }
  `],
})
export class BmPieces {
  readonly quantity = input<number | null>(null);
  readonly confirmed = input(0);
  readonly denied = input(0);
  readonly compact = input(false);
  readonly waiting = computed(() => Math.max(0, (this.quantity() ?? 0) - this.confirmed() - this.denied()));
  readonly pips = computed<Pip[] | null>(() => {
    const q = this.quantity() ?? 0;
    if (q > 12) return null;
    return [...Array(this.confirmed()).fill('ok'), ...Array(this.denied()).fill('no'), ...Array(this.waiting()).fill('wait')].slice(0, q);
  });
  readonly summary = computed(() => {
    const q = this.quantity() ?? 0, c = this.confirmed(), d = this.denied(), w = this.waiting();
    if (!c && !d) return `${pieces(q)} en espera`;
    const parts = [c ? `${c} confirmada${c === 1 ? '' : 's'}` : '', d ? `${d} negada${d === 1 ? '' : 's'}` : '',
      w ? `${w} en espera` : ''].filter(Boolean);
    return `${parts.join(', ')} de ${q}`;
  });
}

@Component({
  selector: 'bm-state', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `<span class="tag" [class]="'tag ' + info().tone"><span class="icon fill" aria-hidden="true">{{ info().icon }}</span>{{ info().label }}</span>`,
})
export class BmState {
  readonly state = input.required<LineState>();
  readonly attention = input(false);
  readonly info = computed<{ label: string; icon: string; tone: Tone }>(() =>
    this.attention() && this.state() === 'waiting' ? { label: 'Requiere atención', icon: 'error', tone: 'warn' } : LINE_STATE[this.state()]);
}
