import { Component, computed, input, output, signal, ChangeDetectionStrategy } from '@angular/core';
import type { Incident, Order, OrderEvent } from '../../../core/orders.service';
import { deliveryInventoryOpen } from '../../../core/delivery-inventory';
import { categories, dateKey, normalize, present } from './activity-presenter';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-activity-log',
  standalone: true,
  templateUrl: './activity-log.component.html',
  styleUrl: './activity-log.component.css',
})
export class ActivityLogComponent {
  order = input.required<Order>();
  events = input<OrderEvent[]>([]);
  incidents = input<Incident[]>([]);
  incidentRead = input<"loading" | "ready" | "failed">("ready");
  payments = input(false);
  hasMore = input(false);
  loading = input(false);
  failed = input(false);
  loadMoreRequested = output<void>();
  refreshRequested = output<void>();
  categories = categories;
  filters = signal(false);
  review = signal(false);
  query = signal('');
  category = signal('');
  day = signal('');
  product = signal('');
  issues = computed(() => {
    const order = this.order();
    const alerts = this.incidents()
      .filter((i) => i.status === 'open')
      .map((i) => i.title || 'Incidencia abierta');
    if (deliveryInventoryOpen(order)) alerts.push('Falta confirmar el ajuste de inventario de la entrega.');
    for (const i of order.items || []) {
      if ((i.returned_unverified_qty ?? 0) > 0)
        alerts.push(i.title + ' · Devolución pendiente de verificación');
    }
    return alerts;
  });
  rows = computed(() => {
    const items = new Map((this.order().items || []).map((i) => [i.item_id, i]));
    const incidents = new Map(this.incidents().map((i) => [i.id, i]));
    return this.events()
      .map((e) => present(e, items, incidents, this.payments()))
      .sort((a, b) => b.stamp - a.stamp);
  });
  products = computed(() => {
    const seen = new Map<string, string>();
    for (const r of this.rows()) if (r.itemId && r.name && !seen.has(r.itemId)) seen.set(r.itemId, r.name);
    return Array.from(seen, ([id, name]) => ({ id, name }));
  });
  groups = computed(() => {
    const groups = new Map<string, ReturnType<typeof present>[]>();
    const q = normalize(this.query());
    for (const r of this.rows()) {
      if (
        (this.category() && this.category() !== r.category) ||
        (this.day() && this.day() !== r.day) ||
        (this.product() && this.product() !== r.itemId) ||
        !r.search.includes(q)
      )
        continue;
      if (!groups.has(r.day)) groups.set(r.day, []);
      groups.get(r.day)!.push(r);
    }
    const today = dateKey(new Date());
    return Array.from(groups, ([day, rows]) => ({
      day,
      label: day
        ? (day === today ? 'Hoy · ' : '') + day.split('-').reverse().join('/')
        : 'Fecha no disponible',
      rows,
    }));
  });
  filtered = computed(() => !!(this.category() || this.product() || this.day() || this.query()));
  reset() {
    this.category.set('');
    this.product.set('');
    this.day.set('');
    this.query.set('');
    this.review.set(false);
  }
}
