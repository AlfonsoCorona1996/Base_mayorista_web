import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, input, output, viewChild } from '@angular/core';

let sequence = 0;

// Bottom sheet on phones, side panel from tablet up. Native modal <dialog>: focus stays inside, Escape closes,
// focus returns to the control that opened it. The body scrolls; header and actions stay reachable.
@Component({
  selector: 'bm-sheet', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `
    <dialog #dialog [attr.aria-labelledby]="titleId" [class.wide]="wide()" (cancel)="dismiss($event)" (click)="backdrop($event)">
      <div class="sheet">
        <span class="grip" aria-hidden="true"></span>
        <header>
          <div class="titles">
            <h2 [id]="titleId" tabindex="-1" autofocus>{{ heading() }}</h2>
            @if (subheading()) { <p class="meta">{{ subheading() }}</p> }
          </div>
          <button type="button" class="btn icon-only ghost close" (click)="closed.emit()" aria-label="Cerrar">
            <span class="icon" aria-hidden="true">close</span>
          </button>
        </header>
        <div class="body"><ng-content /></div>
        <footer><ng-content select="[sheet-actions]" /></footer>
      </div>
    </dialog>`,
  styles: [`
    dialog { padding: 0; border: 0; background: transparent; max-width: 100vw; max-height: 100dvh; width: 100%;
      margin: auto auto 0; color: inherit; overflow: visible; }
    dialog::backdrop { background: rgba(15, 23, 42, 0.42); }
    .sheet { display: flex; flex-direction: column; max-height: 92dvh; background: var(--bm-surface);
      border-radius: var(--ui-radius-xl) var(--ui-radius-xl) 0 0; box-shadow: 0 -12px 40px rgba(15, 23, 42, 0.2);
      padding-bottom: env(safe-area-inset-bottom, 0px); animation: rise .22s cubic-bezier(.2,.8,.2,1); }
    .grip { align-self: center; width: 40px; height: 5px; margin-top: 8px; border-radius: 999px; background: #cbd5e1; }
    header { display: flex; align-items: flex-start; gap: var(--ui-space-8); padding: var(--ui-space-12) var(--ui-space-16) var(--ui-space-8); }
    .titles { flex: 1; min-width: 0; display: grid; gap: 2px; padding-top: 6px; }
    h2:focus { outline: none; }
    h2 { font-size: var(--bm-t-section); font-weight: 700; letter-spacing: -0.01em; overflow-wrap: anywhere; }
    .close { color: var(--bm-ink-2); }
    .body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--ui-space-8) var(--ui-space-16) var(--ui-space-16); min-height: 0; }
    footer:empty { display: none; }
    footer { display: flex; gap: var(--ui-space-8); flex-wrap: wrap; padding: var(--ui-space-12) var(--ui-space-16);
      border-top: 1px solid var(--bm-line); background: var(--bm-surface); }
    @keyframes rise { from { transform: translateY(24px); opacity: 0; } to { transform: none; opacity: 1; } }
    @keyframes slide { from { transform: translateX(24px); opacity: 0; } to { transform: none; opacity: 1; } }
    @media (min-width: 768px) {
      dialog { margin: 0 0 0 auto; height: 100dvh; width: min(480px, 100vw); }
      dialog.wide { width: min(640px, 100vw); }
      .sheet { height: 100%; max-height: none; border-radius: var(--ui-radius-xl) 0 0 var(--ui-radius-xl); animation-name: slide; }
      .grip { display: none; }
      header { padding-top: var(--ui-space-24); }
    }
    @media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
  `],
})
export class BmSheet implements AfterViewInit, OnDestroy {
  readonly heading = input.required<string>();
  readonly subheading = input<string | null>(null);
  readonly wide = input(false);
  readonly closed = output<void>();
  readonly titleId = 'bm-sheet-' + ++sequence;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private opener: HTMLElement | null = null;

  ngAfterViewInit() {
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const d = this.dialog().nativeElement;
    if (typeof d.showModal === 'function' && !d.open) d.showModal(); else d.setAttribute('open', '');
  }
  ngOnDestroy() {
    const d = this.dialog().nativeElement;
    if (d.open) d.close();
    this.opener?.focus?.({ preventScroll: true });
  }
  dismiss(event: Event) { event.preventDefault(); this.closed.emit(); }
  backdrop(event: MouseEvent) { if (event.target === this.dialog().nativeElement) this.closed.emit(); }
}
