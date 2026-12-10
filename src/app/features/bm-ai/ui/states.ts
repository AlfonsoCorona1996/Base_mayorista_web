import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

// Empty, error and loading states. An empty list says what to do next; an error says what failed and offers retry.
@Component({
  selector: 'bm-empty', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, styleUrls: ['./bm-base.css'],
  template: `
    <div class="box" [class.error]="tone() === 'error'" [attr.role]="tone() === 'error' ? 'alert' : null">
      <span class="icon badge" aria-hidden="true">{{ icon() }}</span>
      <div class="copy">
        <p class="title">{{ heading() }}</p>
        @if (text()) { <p class="meta">{{ text() }}</p> }
      </div>
      @if (action()) { <button type="button" class="btn" (click)="act.emit()">{{ action() }}</button> }
    </div>`,
  styles: [`
    .box { display: grid; justify-items: center; text-align: center; gap: var(--ui-space-12); padding: var(--ui-space-32) var(--ui-space-16);
      border: 1px dashed var(--bm-line-strong); border-radius: var(--ui-radius-lg); background: var(--bm-surface); }
    .box.error { border-style: solid; border-color: color-mix(in srgb, var(--bm-no) 35%, white); background: var(--bm-no-tint); }
    .badge { font-size: 28px; width: 52px; height: 52px; border-radius: 16px; display: grid; place-items: center;
      background: var(--bm-surface-2); color: var(--bm-ink-2); }
    .error .badge { background: #fff; color: var(--bm-no); }
    .copy { display: grid; gap: 4px; max-width: 42ch; }
    .title { font-weight: 700; font-size: var(--bm-t-product); }
  `],
})
export class BmEmpty {
  readonly heading = input.required<string>();
  readonly text = input<string | null>(null);
  readonly icon = input('inventory_2');
  readonly action = input<string | null>(null);
  readonly tone = input<'neutral' | 'error'>('neutral');
  readonly act = output<void>();
}

@Component({
  selector: 'bm-skeleton-rows', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, styleUrls: ['./bm-base.css'],
  template: `
    <div class="list" role="status" aria-label="Cargando">
      @for (i of rows(); track i) {
        <div class="row">
          <div class="skeleton ph"></div>
          <div class="lines"><div class="skeleton l1"></div><div class="skeleton l2"></div><div class="skeleton l3"></div></div>
        </div>
      }
    </div>`,
  styles: [`
    .list { display: grid; gap: var(--ui-space-12); }
    .row { display: grid; grid-template-columns: 76px 1fr; gap: var(--ui-space-12); padding: var(--ui-space-12);
      background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-lg); }
    .ph { aspect-ratio: 3 / 4; }
    .lines { display: grid; gap: 10px; align-content: start; padding-top: 4px; }
    .l1 { height: 18px; width: 80%; } .l2 { height: 14px; width: 55%; } .l3 { height: 14px; width: 65%; }
  `],
})
export class BmSkeletonRows {
  readonly count = input(4);
  rows() { return Array.from({ length: this.count() }, (_, i) => i); }
}
