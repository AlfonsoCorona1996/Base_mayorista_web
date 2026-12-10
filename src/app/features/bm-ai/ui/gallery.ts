import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { ImageZoomViewerComponent } from '../../../shared/components/image-zoom-viewer/image-zoom-viewer.component';
import { OpsPhotos } from '../data/ops-runtime';

// Full-size gallery over the existing zoom viewer (pinch, double tap, swipe, keyboard). Full images are fetched
// only when the person opens it.
@Component({
  selector: 'bm-gallery', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImageZoomViewerComponent],
  template: `
    @if (urls(); as list) {
      <app-image-zoom-viewer [images]="list" [startIndex]="start()" [label]="label()" (closed)="closed.emit()" />
    } @else {
      <div class="loading" role="status">{{ failed() ? 'No se pudieron abrir las fotos.' : 'Abriendo fotos…' }}
        @if (failed()) { <button type="button" (click)="closed.emit()">Cerrar</button> }
      </div>
    }`,
  styles: [`
    .loading { position: fixed; inset: 0; z-index: var(--ui-z-modal); display: grid; place-content: center; gap: 12px;
      background: rgba(15, 23, 42, 0.86); color: #fff; font-weight: 600; text-align: center; }
    button { min-height: 44px; padding: 0 16px; border-radius: 12px; border: 1px solid #fff; background: none; color: #fff; font: inherit; }
  `],
})
export class BmGallery implements OnInit {
  readonly photos = input.required<readonly string[]>();
  readonly start = input(0);
  readonly label = input('Producto');
  readonly closed = output<void>();
  readonly urls = signal<string[] | null>(null);
  readonly failed = signal(false);
  readonly count = computed(() => this.photos().length);
  private readonly cache = inject(OpsPhotos);

  ngOnInit() {
    Promise.allSettled(this.photos().map(sha => this.cache.url(sha, 'full'))).then(results => {
      const ok = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
      if (ok.length) this.urls.set(ok); else this.failed.set(true);
    });
  }
}
