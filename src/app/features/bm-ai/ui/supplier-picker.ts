import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OpsApi, failure } from '../data/ops-api';
import { SupplierRef, Suppliers } from '../data/ops-models';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Quick supplier choice: recent suppliers first (one tap), search over the business's existing directory and, only
// when nothing matches, a provisional supplier kept in the pilot (never written to the official directory).
@Component({
  selector: 'bm-supplier-picker', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `
    <div class="picker">
      <label class="field">
        <span>Buscar proveedor</span>
        <input class="input" type="search" autocomplete="off" enterkeyhint="search" [value]="query()"
          (input)="query.set($any($event.target).value)" placeholder="Nombre del proveedor" />
      </label>
      @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
      @if (data(); as d) {
        @if (!d.directoryAvailable) { <p class="hint">El directorio de proveedores no respondió. Puedes usar los recientes o uno provisional.</p> }
        @if (!query() && d.recent.length) {
          <section aria-labelledby="recent-title" class="group">
            <h3 id="recent-title" class="meta">Usados recientemente</h3>
            <div class="chips">
              @for (s of d.recent; track s.id) {
                <button type="button" class="chip" [class.current]="s.id === current()" [disabled]="busy()" (click)="pick(s)">
                  <span class="icon" aria-hidden="true">history</span>{{ s.name }}
                </button>
              }
            </div>
          </section>
        }
        <section aria-labelledby="all-title" class="group">
          <h3 id="all-title" class="meta">{{ query() ? 'Resultados' : 'Todos los proveedores' }}</h3>
          <ul class="list">
            @for (s of filtered(); track s.id) {
              <li>
                <button type="button" class="row" [disabled]="busy()" (click)="pick(s)" [attr.aria-current]="s.id === current() ? 'true' : null">
                  <span class="avatar" aria-hidden="true">{{ s.name.slice(0, 1) }}</span>
                  <span class="name">{{ s.name }}</span>
                  @if (s.provisional) { <span class="tag muted">Provisional</span> }
                  @if (s.id === current()) { <span class="icon fill check" aria-label="Actual">check_circle</span> }
                </button>
              </li>
            } @empty {
              <li class="none">No hay proveedores con ese nombre.</li>
            }
          </ul>
          @if (canCreate()) {
            <button type="button" class="btn block create" [disabled]="busy()" (click)="create()">
              <span class="icon" aria-hidden="true">add</span>Usar «{{ query().trim() }}» como proveedor provisional
            </button>
            <p class="hint">Queda solo en el piloto hasta darlo de alta en Proveedores.</p>
          }
        </section>
      } @else if (!error()) {
        <div class="loading" role="status" aria-label="Cargando proveedores">
          @for (i of [1, 2, 3, 4]; track i) { <div class="skeleton bar"></div> }
        </div>
      }
    </div>`,
  styles: [`
    .picker { display: grid; gap: var(--ui-space-16); }
    .group { display: grid; gap: var(--ui-space-8); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ui-space-8); }
    .chip { display: inline-flex; align-items: center; gap: 6px; min-height: var(--ui-touch-target-min); padding: 0 14px;
      border-radius: var(--ui-radius-pill); border: 1px solid var(--bm-line-strong); background: var(--bm-surface);
      font: inherit; font-weight: 600; color: var(--bm-ink); cursor: pointer; }
    .chip .icon { font-size: 18px; color: var(--bm-muted); }
    .chip.current, .row[aria-current] { border-color: var(--bm-accent); background: var(--bm-accent-tint); }
    .list { display: grid; border: 1px solid var(--bm-line); border-radius: var(--ui-radius-md); overflow: hidden; }
    .list li + li { border-top: 1px solid var(--bm-line); }
    .row { width: 100%; display: flex; align-items: center; gap: var(--ui-space-12); min-height: 52px; padding: 0 var(--ui-space-12);
      border: 0; background: var(--bm-surface); font: inherit; color: inherit; text-align: left; cursor: pointer; }
    .row:hover:not(:disabled) { background: var(--bm-surface-2); }
    .avatar { width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; background: var(--bm-wait-tint);
      color: var(--bm-ink-2); font-weight: 700; text-transform: uppercase; flex: none; }
    .name { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
    .check { color: var(--bm-accent); }
    .none { padding: var(--ui-space-16); color: var(--bm-muted); }
    .create { justify-content: flex-start; text-align: left; }
    .loading { display: grid; gap: var(--ui-space-8); }
    .bar { height: 52px; }
  `],
})
export class BmSupplierPicker implements OnInit {
  readonly current = input<string | null>(null);
  readonly busy = input(false);
  readonly picked = output<{ id: string } | { name: string }>();
  readonly query = signal('');
  readonly data = signal<Suppliers | null>(null);
  readonly error = signal('');
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  readonly filtered = computed(() => {
    const q = fold(this.query());
    const items = this.data()?.items ?? [];
    return q ? items.filter(s => fold(s.name).includes(q)) : items;
  });
  readonly canCreate = computed(() => {
    const q = fold(this.query());
    return q.length >= 2 && !(this.data()?.items ?? []).some(s => fold(s.name) === q);
  });

  ngOnInit() {
    this.api.suppliers().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => this.data.set(d), error: e => this.error.set(failure(e).message),
    });
  }
  pick(s: SupplierRef) { this.picked.emit({ id: s.id }); }
  create() { this.picked.emit({ name: this.query().trim() }); }
}
