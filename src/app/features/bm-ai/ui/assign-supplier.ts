import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OpsApi } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { OpsFeedback } from '../data/ops-runtime';
import { BmPhoto } from './photo';
import { BmSheet } from './sheet';
import { BmSupplierPicker } from './supplier-picker';

export interface SupplierTarget { id: string; title: string | null; photo: string | null; version: number; supplierId?: string | null }

// One assignment per product (and its commercial offer), never per client: every request of the product is
// unlocked at once. Previously decided pieces keep the supplier they were confirmed with.
@Component({
  selector: 'bm-assign-supplier', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet, BmPhoto, BmSupplierPicker], styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet [heading]="products().length === 1 ? 'Asignar proveedor' : 'Asignar proveedor a ' + products().length + ' productos'"
      [subheading]="products().length === 1 ? (products()[0].title ?? 'Producto sin nombre') : null" (closed)="closed.emit()">
      <ul class="strip" aria-label="Productos seleccionados">
        @for (p of shown(); track p.id) {
          <li><bm-photo [sha]="p.photo" [alt]="p.title ?? 'Producto'" /></li>
        }
        @if (products().length > shown().length) { <li class="extra num">+{{ products().length - shown().length }}</li> }
      </ul>
      <bm-supplier-picker [current]="current()" [busy]="saving()" (picked)="assign($event)" />
    </bm-sheet>`,
  styles: [`
    .strip { display: flex; gap: var(--ui-space-8); margin-bottom: var(--ui-space-16); overflow: hidden; }
    .strip li { width: 56px; flex: none; }
    .extra { display: grid; place-items: center; border-radius: var(--ui-radius-sm); background: var(--bm-surface-2); font-weight: 700; color: var(--bm-ink-2); }
  `],
})
export class BmAssignSupplier {
  readonly products = input.required<SupplierTarget[]>();
  readonly done = output<void>();
  readonly closed = output<void>();
  readonly saving = signal(false);
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly feedback = inject(OpsFeedback);
  readonly shown = computed(() => this.products().slice(0, 6));
  readonly current = computed(() => {
    const ids = new Set(this.products().map(p => p.supplierId ?? null));
    return ids.size === 1 ? [...ids][0] : null;
  });

  async assign(supplier: { id: string } | { name: string }) {
    const products = this.products();
    const body = { products: products.map(p => p.id), supplier, versions: Object.fromEntries(products.map(p => [p.id, p.version])) };
    this.saving.set(true);
    try {
      const result = await this.actions.run('supplier:' + body.products.join(','), ['supplier', body],
        key => firstValueFrom(this.api.assignSupplier(body, key)), null, () => undefined);
      if (result) {
        const name = result.supplier?.name ?? 'el proveedor';
        const kept = result.keptPrevious ? ` ${result.keptPrevious} solicitudes ya decididas conservan su proveedor anterior.` : '';
        this.feedback.show(`${products.length === 1 ? 'Producto asignado' : products.length + ' productos asignados'} a ${name}.${kept}`);
        this.done.emit();
      }
    } catch { /* The error was already shown; the sheet stays open to retry. */ }
    finally { this.saving.set(false); }
  }
}
