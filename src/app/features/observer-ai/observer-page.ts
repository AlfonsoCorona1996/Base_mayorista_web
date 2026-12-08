import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { ObserverAccess } from '../../core/observer-access';
import { Dashboard, Item, Kind, ObserverApi, errorText, label } from './observer-api';
import { ReviewPanel } from './review-panel';

@Component({
  selector: 'app-observer-console', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ReviewPanel], templateUrl: './observer-console.html', styleUrl: './observer.css',
})
export class ObserverConsole {
  private readonly api = inject(ObserverApi);
  private readonly destroy = inject(DestroyRef);
  readonly data = signal<Dashboard | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly section = signal<Kind | 'purchases'>('publications');
  readonly selected = signal<Item | null>(null);
  readonly tabs = [{ id: 'publications', name: 'Publicaciones' }, { id: 'requests', name: 'Solicitudes' },
    { id: 'purchases', name: 'Compras' }] as const;
  readonly buckets = [{ key: 'confirmed', title: 'Confirmadas' }, { key: 'complete', title: 'Completas sin revisar' },
    { key: 'pending', title: 'Por confirmar' }] as const;
  readonly label = label;
  ngOnInit() { this.refresh(); }
  refresh() {
    if (this.loading()) return;
    this.selected.set(null);
    this.loading.set(true);
    this.error.set('');
    this.data.set(null);
    this.api.dashboard().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: data => { this.data.set(data); this.loading.set(false); },
      error: err => { this.error.set(errorText(err)); this.loading.set(false); },
    });
  }
  tab(id: Kind | 'purchases') { this.section.set(id); this.selected.set(null); this.notice.set(''); }
  saved(reviewId: number) { this.notice.set('Revisión registrada · ' + reviewId); this.refresh(); }
}

@Component({
  standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [ObserverConsole],
  template: `@if (access.allowed()) { <app-observer-console /> }
    @else { <p role="status">El observador requiere el negocio Base Mayorista y una sesión autorizada.</p> }`,
})
export class ObserverPage { readonly access = inject(ObserverAccess); }
