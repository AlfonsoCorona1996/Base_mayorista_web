import type { Incident, OrderEvent, OrderItem } from '../../../core/orders.service';
const labels = {
  Productos: {
    ITEM_ADDED: 'Producto agregado',
    CROSS_BUSINESS_ITEM_ADDED: 'Producto de catálogo agregado',
    ITEM_ADDED_LATE: 'Producto agregado después del corte',
    ITEM_UPDATED: 'Producto editado',
    ITEM_UPDATED_QTY: 'Cantidad modificada',
    ITEM_MERGED_QTY: 'Cantidad ampliada',
    ITEM_REMOVED: 'Producto eliminado',
    ITEM_IMAGE_UPDATED: 'Foto actualizada',
    ITEM_CONVERTED: 'Producto convertido',
    ITEM_MARKED_AVAILABLE: 'Producto disponible',
    ITEM_MARKED_OUT_OF_STOCK: 'Producto agotado',
    ITEM_REVERTED_PENDING: 'Pendiente de confirmación',
    OUT_OF_STOCK_MARKED: 'Producto agotado',
    EXISTENCE_CONFIRMED: 'Disponibilidad confirmada',
    EXISTENCES_CONFIRMED: 'Existencias confirmadas',
  },
  Proveedor: {
    SUPPLIER_LINE_RECEIVED: 'Mercancía recibida del proveedor',
    SUPPLIER_LINE_DELIVERED: 'Línea de proveedor entregada',
    SUPPLIER_OP_STATUS_CHANGED: 'Estado de proveedor actualizado',
    SUPPLIER_STATE_CHANGED: 'Estado de proveedor actualizado',
    SUPPLIER_OP_DETACHED_ORDER: 'Línea separada del pedido',
    SUPPLIER_OP_DELETED: 'Línea de proveedor eliminada',
    PROCUREMENT_CREATED: 'Solicitud a proveedor creada',
    MARKED_INBOUND: 'Mercancía en tránsito',
    INBOUND_RECEIVED_PARTIAL: 'Recepción parcial',
  },
  Inventario: {
    ITEM_RECEIVED_QA: 'Producto recibido para revisión',
    INVENTORY_INBOUND_RECEIVED: 'Entrada de inventario',
    INVENTORY_INBOUND_ROLLBACK: 'Recepción revertida',
    INVENTORY_RESERVED: 'Inventario reservado',
    INVENTORY_RECEIVED: 'Inventario recibido',
    INVENTORY_RESERVATION_RELEASED: 'Reserva liberada',
    INVENTORY_RELEASED: 'Reserva liberada',
    INVENTORY_ITEM_DELETED: 'Registro de inventario eliminado',
    INVENTORY_DELIVERY_SYNC_FAILED: 'Falló el ajuste de inventario',
    INVENTORY_DELIVERY_SHORTFALL: 'Entrega con faltante de reserva',
    INVENTORY_DELIVERY_SYNCED: 'Inventario sincronizado',
    INVENTORY_DELIVERY_RESOLVED_MANUAL: 'Inventario ajustado manualmente',
    ITEM_LATE_ARRIVAL_CONFIRMED: 'Llegada confirmada manualmente',
  },
  Empaque: {
    ITEM_PACKED: 'Producto empacado',
    ITEM_REMOVED_FROM_PACKAGES: 'Producto retirado de cajas',
    PACKAGE_CREATED: 'Paquete creado',
    PACKAGE_UPDATED: 'Paquete actualizado',
    ITEM_PACK_OVERRIDE: 'Empaque sin confirmar recepción',
    LABEL_PRINTED: 'Etiqueta impresa',
  },
  Entrega: {
    DISPATCH_REQUESTED: 'Salida solicitada',
    DISPATCH_ACCEPTED: 'Pedido agregado a salida',
    DISPATCH_READY: 'Pedido listo para ruta',
    DISPATCH_BLOCKED: 'Salida bloqueada',
    DISPATCH_OVERRIDE: 'Salida con pendientes',
    ORDER_DELIVERED: 'Pedido entregado',
    DELIVERED: 'Pedido entregado',
    PACKAGE_DELIVERED: 'Paquete entregado',
  },
  Pagos: {
    ORDER_DISCOUNT_SET: 'Descuento actualizado',
    ORDER_SHIPPING_FEE_SET: 'Envío actualizado',
    ORDER_SETTLEMENT_UPDATED: 'Conciliación actualizada',
    PAYMENT_REGISTERED: 'Pago registrado',
    PAYMENT_REFUNDED: 'Reembolso aplicado',
    PAYMENT_FAILED: 'Pago fallido',
    CUSTOMER_COLLECTION_REGISTERED: 'Cobro registrado',
    CUSTOMER_COLLECTION_REJECTED: 'Cobro rechazado',
  },
  Devoluciones: {
    RETURN_REGISTERED: 'Devolución registrada',
    RETURN_INVENTORY_UNVERIFIED: 'Devolución sin ingreso a inventario',
  },
  Incidencias: {
    ITEM_MISSING: 'Producto faltante',
    ITEM_DAMAGED: 'Producto dañado',
    INCIDENT_CREATED: 'Incidencia abierta',
    INCIDENT_UPDATED: 'Incidencia actualizada',
    INCIDENT_RESOLVED: 'Incidencia resuelta',
    WARNING: 'Aviso',
  },
  Estados: {
    ORDER_OPERATION_UPDATED: 'Operación actualizada',
    ORDER_STATUS_DERIVED: 'Etapa modificada',
    ORDER_CUSTOMER_CHANGED: 'Clienta modificada',
    LATE_CHANGE_REQUESTED: 'Cambio tardío solicitado',
    STATUS_CHANGED: 'Etapa modificada',
    ORDER_CREATED: 'Pedido creado',
  },
  Sistema: {
    SYSTEM_ERROR: 'Error del sistema',
    ORDER_ITEM_AUTHORITATIVE_ADD: 'Alta validada por el servidor',
    ORDER_ITEM_AUTHORITATIVE_PATCH: 'Edición validada por el servidor',
    ORDER_ITEMS_AUTHORITATIVE_UPDATE: 'Artículos y totales validados por el servidor',
    SALES_NOTE_GENERATED: 'Nota de venta generada',
    NOTE_ADDED: 'Nota agregada',
  },
};
export const categories = Object.keys(labels);
const catalog = new Map<string, { category: string; title: string }>();
for (const [category, entries] of Object.entries(labels))
  for (const [type, title] of Object.entries(entries)) catalog.set(type, { category, title });
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const clock = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Mexico_City',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const dateKey = (d: Date) => calendar.format(d);
export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const friendly = (x: unknown) => str(x).replace(/_/g, ' ');
const legacy: Array<[RegExp, string]> = [
  [/^item agregado/i, 'ITEM_ADDED'],
  [/^item (removido|eliminado)/i, 'ITEM_REMOVED'],
  [/^cantidad actualizada/i, 'ITEM_UPDATED_QTY'],
  [/^existencias confirmadas/i, 'EXISTENCES_CONFIRMED'],
  [/^reserva inventario/i, 'INVENTORY_RESERVED'],
  [/^recepci[oó]n inventario/i, 'INVENTORY_RECEIVED'],
  [/^paquete creado/i, 'PACKAGE_CREATED'],
  [/^paquete entregado/i, 'PACKAGE_DELIVERED'],
  [/^(pago|cobro) registrado/i, 'PAYMENT_REGISTERED'],
  [/^incidencia creada/i, 'INCIDENT_CREATED'],
  [/^empaque:/i, 'ITEM_PACKED'],
  [/^pedido marcado como entregado/i, 'ORDER_DELIVERED'],
];
export function present(
  e: OrderEvent,
  items: Map<string, OrderItem>,
  incidents: Map<string, Incident>,
  payments: boolean,
) {
  const type =
    str(e.type)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_') ||
    legacy.find(([re]) => re.test(str(e.message)))?.[1] ||
    '';
  const m = e.meta ?? {};
  const spec = catalog.get(type);
  const category = spec?.category ?? 'Sistema';
  let title = spec?.title ?? 'Movimiento sin clasificar';
  const incident = incidents.get(m.incidentId);
  const itemId = str(m.itemId || m.item_id || m.orderItemId || incident?.itemId);
  const item = items.get(itemId);
  const message = str(e.message);
  const named =
    /^(?:Item agregado|Item editado|Item removido|Cantidad actualizada|Empaque|Disponible \(menu\)|Agotado \(menu\)|Regresado a pendiente|Linea de proveedor recibida|Reserva inventario|Descuento actualizado):\s*(.+)$/i.exec(
      message,
    )?.[1];
  const name =
    str(m.itemTitle || m.item_title || m.productName || m.product_name || m.title) ||
    named ||
    item?.title ||
    '';
  const attrs = [str(m.variant), str(m.color)].filter(Boolean);
  const parts = [name, ...attrs].filter(Boolean);
  const details: string[] = [];
  if (str(m.prevColor) && str(m.color) && m.prevColor !== m.color)
    details.push('Color · ' + m.prevColor + ' → ' + m.color);
  if (str(m.prevVariant) && str(m.variant) && m.prevVariant !== m.variant)
    details.push('Talla · ' + m.prevVariant + ' → ' + m.variant);
  const qty = m.savedQty ?? m.nextQty;
  if (num(m.prevQty) && num(qty) && m.prevQty !== qty) {
    title = 'Cantidad modificada';
    parts.push(m.prevQty + ' → ' + qty + ' piezas');
  } else if (num(m.addedQty)) parts.push('+' + m.addedQty + ' piezas');
  else if (num(m.receivedNow ?? m.qty)) {
    const n = m.receivedNow ?? m.qty;
    parts.push(n + (n === 1 ? ' pieza' : ' piezas'));
  }
  if (num(m.item_count))
    parts.push(m.item_count === 1 ? '1 renglón en el pedido' : m.item_count + ' renglones en el pedido');
  if (type === 'ORDER_SETTLEMENT_UPDATED' && m.closed === true) title = 'Pedido cerrado';
  if (type === 'ORDER_STATUS_DERIVED' && m.previous_status && m.next_status)
    parts.push(friendly(m.previous_status) + ' → ' + friendly(m.next_status));
  if (m.nextStatus) parts.push(friendly(m.nextStatus));
  if (payments) {
    if (num(m.amount)) parts.push(money.format(m.amount));
    if (category === 'Pagos' && m.method) details.push('Método · ' + friendly(m.method));
    if (num(m.balance_due)) details.push('Saldo al registrar el cobro · ' + money.format(m.balance_due));
    if (
      num(m.previousClientaPrice) &&
      num(m.nextClientaPrice) &&
      m.previousClientaPrice !== m.nextClientaPrice
    )
      details.push(
        'Precio clienta · ' + money.format(m.previousClientaPrice) + ' → ' + money.format(m.nextClientaPrice),
      );
  }
  if (itemId) details.push('Referencia · ' + itemId);
  if (type === 'ORDER_SETTLEMENT_UPDATED' && m.settlement_status) {
    const states: Record<string, string> = {
      reconciled: 'Conciliado',
      pending: 'Pendiente',
      sent_to_gdl: 'Enviado a Guadalajara',
      received: 'Recibido',
      difference: 'Con diferencia',
      not_applicable: 'No aplica',
    };
    if (Object.hasOwn(states, m.settlement_status)) details.push(states[m.settlement_status]);
  }
  if (!spec && type) details.push('Tipo registrado · ' + type);
  const stamp = Date.parse(e.createdAt);
  const d = Number.isFinite(stamp) ? new Date(stamp) : null;
  const actor = str(e.actor?.name) || 'Sin autor registrado';
  const summary = parts.join(' · ') || (incident ? friendly(incident.type) : '');
  return {
    id: e.id,
    type,
    category,
    title,
    actor,
    summary,
    details,
    itemId,
    name,
    stamp: stamp || 0,
    day: d ? dateKey(d) : '',
    time: d ? clock.format(d) : 'Hora no disponible',
    search: normalize([title, summary, actor, category, itemId, ...details].join(' ')),
  };
}
