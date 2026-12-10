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
  selector: 'app-observer-page', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [ObserverConsole],
  styleUrl: './observer.css',
  template: `@if (access.state() === 'ready') {
    <app-observer-console />
  } @else {
    <section class="console" aria-labelledby="observer-access-title">
      <h1 id="observer-access-title">Base Mayorista AI</h1>
      @switch (access.state()) {
        @case ('chooseBusiness') {
          <p>El observador está disponible en el negocio Base Mayorista.</p>
          <button type="button" (click)="access.selectBusiness()">Usar Base Mayorista</button>
        }
        @case ('localFlag') {
          <p>El piloto TEST está desactivado en este navegador.</p>
          <button type="button" (click)="access.enableLocalFlag()">Activar piloto local</button>
        }
        @case ('impersonating') { <p>Sal de la suplantación para abrir el observador con tu propia cuenta.</p> }
        @case ('membership') { <p>Tu cuenta necesita una membresía habilitada en el negocio Base Mayorista.</p> }
        @case ('account') { <p>El observador requiere una cuenta superadministradora activa y con la activación completada.</p> }
        @case ('lockedScope') { <p>Termina la operación que mantiene fijo el negocio actual antes de cambiar a Base Mayorista.</p> }
        @case ('unavailable') { <p>El piloto está deshabilitado en esta configuración de la aplicación.</p> }
      }
    </section>
  }`,
})
export class ObserverPage { readonly access = inject(ObserverAccess); }
