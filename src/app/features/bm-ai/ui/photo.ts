import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, effect, inject, input, output, signal } from '@angular/core';
import { OpsPhotos } from '../data/ops-runtime';
import { PhotoRole } from '../data/ops-models';

const ROLE: Record<PhotoRole, string> = { publication: 'Publicación', request: 'Foto del pedido', manual: 'Foto agregada' };

// Product photo, the protagonist of every list. 3:4 frame, `contain` so the whole garment stays visible, lazy
// loading when it approaches the viewport, skeleton while loading and explicit missing and error states.
@Component({
  selector: 'bm-photo', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `
    <div class="frame" [class.square]="shape() === 'square'">
      @if (!sha()) {
        <div class="empty"><span class="icon" aria-hidden="true">checkroom</span><span>Sin foto</span></div>
      } @else if (src(); as url) {
        <img [src]="url" [alt]="alt()" decoding="async" />
      } @else if (failed()) {
        <div class="empty">
          <span class="icon" aria-hidden="true">image_not_supported</span>
          <button type="button" class="retry" (click)="retry($event)">Reintentar foto</button>
        </div>
      } @else {
        <div class="skeleton fill" role="img" [attr.aria-label]="'Cargando foto de ' + alt()"></div>
      }
      @if (zoomable() && src()) {
        <button type="button" class="hit" (click)="open.emit()" [attr.aria-label]="'Ver fotos de ' + alt()"></button>
      }
      @if (more() > 0) { <span class="more num" aria-hidden="true">+{{ more() }}</span> }
      @if (showRole() && kind(); as r) { <span class="role">{{ roleLabel[r] }}</span> }
    </div>`,
  styles: [`
    :host { display: block; }
    .frame { position: relative; aspect-ratio: 3 / 4; width: 100%; overflow: hidden; border-radius: var(--ui-radius-sm);
      background: var(--bm-photo-bg); isolation: isolate; }
    .frame.square { aspect-ratio: 1; }
    img { width: 100%; height: 100%; object-fit: contain; }
    .fill { position: absolute; inset: 0; border-radius: 0; }
    .empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 4px;
      color: var(--bm-muted); font-size: 0.75rem; text-align: center; padding: 4px; }
    .empty .icon { font-size: 24px; }
    .retry { min-height: var(--ui-touch-target-min); border: 0; background: none; color: var(--bm-accent); font: inherit;
      font-weight: 600; cursor: pointer; text-decoration: underline; }
    .hit { position: absolute; inset: 0; border: 0; background: transparent; cursor: zoom-in; border-radius: inherit; }
    .more { position: absolute; right: 4px; bottom: 4px; padding: 1px 6px; border-radius: var(--ui-radius-pill);
      background: rgba(15, 23, 42, 0.72); color: #fff; font-size: 0.75rem; font-weight: 700; pointer-events: none; }
    .role { position: absolute; left: 4px; top: 4px; max-width: calc(100% - 8px); padding: 1px 6px; border-radius: var(--ui-radius-pill);
      background: rgba(255, 255, 255, 0.92); color: var(--bm-ink-2); font-size: 0.6875rem; font-weight: 600;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; }
  `],
})
export class BmPhoto implements OnInit, OnDestroy {
  readonly sha = input<string | null>(null);
  readonly alt = input('Producto');
  readonly kind = input<PhotoRole | null>(null);
  readonly showRole = input(false);
  readonly more = input(0);
  readonly size = input<'thumb' | 'full'>('thumb');
  readonly shape = input<'portrait' | 'square'>('portrait');
  readonly zoomable = input(false);
  readonly open = output<void>();
  readonly src = signal<string | null>(null);
  readonly failed = signal(false);
  readonly roleLabel = ROLE;
  private readonly photos = inject(OpsPhotos);
  private readonly host = inject(ElementRef<HTMLElement>);
  private observer: IntersectionObserver | null = null;
  private visible = signal(false);
  private request = 0;

  constructor() {
    effect(() => {
      const sha = this.sha();
      const size = this.size();
      if (!sha || !this.visible()) { this.src.set(null); return; }
      const ticket = ++this.request;
      this.failed.set(false);
      this.photos.url(sha, size).then(url => { if (ticket === this.request) this.src.set(url); },
        () => { if (ticket === this.request) this.failed.set(true); });
    });
  }
  ngOnInit() {
    if (typeof IntersectionObserver === 'undefined') { this.visible.set(true); return; }
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { this.visible.set(true); this.observer?.disconnect(); }
    }, { rootMargin: '300px 0px' });
    this.observer.observe(this.host.nativeElement);
  }
  ngOnDestroy() { this.observer?.disconnect(); this.request++; }
  retry(event: Event) {
    event.stopPropagation();
    const sha = this.sha();
    if (!sha) return;
    const ticket = ++this.request;
    this.failed.set(false);
    this.photos.url(sha, this.size()).then(url => { if (ticket === this.request) this.src.set(url); },
      () => { if (ticket === this.request) this.failed.set(true); });
  }
}
