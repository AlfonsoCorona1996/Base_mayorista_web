import { TestBed } from '@angular/core/testing';
import { ActivityLogComponent } from './activity-log.component';
import type { OrderEvent } from '../../../core/orders.service';
import { present } from './activity-presenter';

const event = (type: string, meta: object = {}, message = ''): OrderEvent => ({
  type,
  meta,
  message,
  id: type,
  orderId: 'demo',
  actor: { uid: 'demo', name: 'José' },
  createdAt: '2026-12-23T05:39:00Z',
});
const row = (e: OrderEvent, access = false) => present(e, new Map(), new Map(), access);

describe('Bitácora de pedido', () => {
  it('muestra el nombre histórico antes que la referencia interna', () => {
    const r = row(event('ITEM_PACKED', { itemId: 'item-123' }, 'Empaque: Abrigo negro'));
    expect(r.title).toBe('Producto empacado');
    expect(r.summary).toBe('Abrigo negro');
    expect(r.day).toBe('2026-12-22');
    expect(r.time).toBe('23:39');
  });
  it('distingue pedido cerrado, entrega y conciliación', () => {
    expect(row(event('ORDER_SETTLEMENT_UPDATED', { closed: true })).title).toBe('Pedido cerrado');
    expect(row(event('ORDER_SETTLEMENT_UPDATED', { closed: false })).title).toBe('Conciliación actualizada');
    expect(row(event('ORDER_DELIVERED')).title).toBe('Pedido entregado');
  });
  it('presenta cambios comprobados y evita inferir la cantidad anterior', () => {
    const r = row(
      event('ITEM_UPDATED', { prevQty: 1, nextQty: 2, savedQty: 3, prevColor: 'Azul', color: 'Vino' }),
    );
    expect(r.summary).toContain('1 → 3');
    expect(r.details).toContain('Color · Azul → Vino');
    expect(row(event('ITEM_MERGED_QTY', { addedQty: 2 })).summary).not.toContain('→');
  });
  it('no indexa cantidades de dinero ni metadatos privados sin permiso', () => {
    const e = event(
      'CUSTOMER_COLLECTION_REGISTERED',
      { amount: 345, balance_due: 799, idempotencyKey: 'secreto' },
      'Cobro $345',
    );
    expect(JSON.stringify(row(e))).not.toMatch(/345|799|secreto/);
    expect(row(e, true).summary).toContain('345');
    expect(JSON.stringify(row(e, true))).not.toContain('secreto');
  });
  it('separa las validaciones de servidor de la acción de la persona', () => {
    expect(row(event('ORDER_ITEM_AUTHORITATIVE_ADD')).category).toBe('Sistema');
    expect(row(event('ORDER_ITEM_AUTHORITATIVE_PATCH')).title).toContain('servidor');
    expect(row(event('UNKNOWN')).title).not.toContain('?');
    expect(row({ ...event('UNKNOWN'), createdAt: '' }).day).toBe('');
  });
  it('distingue los renglones validados por el servidor de las piezas', () => {
    const type = 'ORDER_ITEMS_AUTHORITATIVE_UPDATE';
    const r = row(event(type, { item_count: 1, below_cost_items: ['privado'] }));
    expect(r.category).toBe('Sistema');
    expect(r.title).toBe('Artículos y totales validados por el servidor');
    expect(r.summary).toBe('1 renglón en el pedido');
    expect(JSON.stringify(r)).not.toContain('privado');
    expect(row(event(type, { item_count: 2 })).summary).toBe('2 renglones en el pedido');
    expect(row(event(type)).summary).toBe('');
  });
  it('filtra sin acentos, por artículo y por fecha', () => {
    const f = TestBed.createComponent(ActivityLogComponent);
    f.componentRef.setInput('order', { items: [{ item_id: 'a', title: 'Pantalón' }] });
    f.componentRef.setInput('events', [event('ITEM_ADDED', { itemId: 'a' }), event('ORDER_DELIVERED')]);
    const c = f.componentInstance;
    c.query.set('pantalon');
    expect(c.groups()[0].rows.length).toBe(1);
    c.query.set('jose');
    c.product.set('a');
    expect(c.groups()[0].rows.length).toBe(1);
    c.day.set('2026-12-23');
    expect(c.groups()).toEqual([]);
    c.reset();
    expect(c.groups()[0].rows.length).toBe(2);
  });
  it('retira incidencias resueltas sin borrar el historial', () => {
    const f = TestBed.createComponent(ActivityLogComponent);
    f.componentRef.setInput('order', { items: [] });
    f.componentRef.setInput('incidents', [{ id: 'i', status: 'open', title: 'Faltante' }]);
    f.componentRef.setInput('events', [event('INCIDENT_CREATED', { incidentId: 'i' })]);
    expect(f.componentInstance.issues().length).toBe(1);
    f.componentRef.setInput('incidents', [{ id: 'i', status: 'resolved' }]);
    expect(f.componentInstance.issues().length).toBe(0);
    expect(f.componentInstance.rows().length).toBe(1);
  });
  it('diferencia fallo de consulta de historia vacía y permite reintentar', () => {
    const f = TestBed.createComponent(ActivityLogComponent);
    f.componentRef.setInput('order', { items: [] });
    f.componentRef.setInput('failed', true);
    f.detectChanges();
    const retry = spyOn(f.componentInstance.loadMoreRequested, 'emit');
    expect(f.nativeElement.textContent).not.toContain('aún no tiene');
    f.nativeElement.querySelector('[role="alert"]+button').click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("no comunica cero pendientes si falla la lectura de incidencias", () => {
    const f = TestBed.createComponent(ActivityLogComponent);
    f.componentRef.setInput("order", { items: [] });
    f.componentRef.setInput("incidentRead", "failed");
    f.componentInstance.review.set(true);
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain("No hay incidencias");
    expect(f.nativeElement.querySelector('[role="alert"]')).toBeTruthy();
  });
});

describe('Bitácora responsive', () => {
  for (const [width, height] of [[360,800], [390,844], [768,1024], [1024,768], [1440,900]]) {
    it(`conserva filtros y movimientos largos en ${width} × ${height}`, () => {
      const f = TestBed.createComponent(ActivityLogComponent);
      f.componentRef.setInput('order', { items: [] });
      f.componentRef.setInput('events', [event('ITEM_PACKED', { itemId: 'i' }, 'Empaque: Abrigo' + 'X'.repeat(95))]);
      f.detectChanges();
      const frame = document.createElement('iframe');
      frame.width = String(width);
      frame.height = String(height);
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        document.head.querySelectorAll('style').forEach(s => doc.head.append(s.cloneNode(true)));
        doc.body.style.cssText = 'margin:0;padding:24px';
        const log = f.nativeElement.cloneNode(true) as HTMLElement;
        doc.body.append(log);
        expect(log.textContent).toContain('Abrigo');
        expect(log.scrollWidth).toBeLessThanOrEqual(log.clientWidth + 1);
        expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(width);
        const controls = log.querySelectorAll('button, input, select');
        expect(controls.length).toBeGreaterThan(3);
        controls.forEach(el => {
          const box = el.getBoundingClientRect();
          if (box.width) expect(box.height).withContext(el.outerHTML).toBeGreaterThanOrEqual(44);
        });
      } finally {
        frame.remove();
      }
    });
  }
});
