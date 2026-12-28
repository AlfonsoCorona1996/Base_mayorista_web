/**
 * Base Mayorista, cierre administrativo de 2026. PLAN PURO, sin escritura.
 * No es un mecanismo reutilizable de eliminación masiva.
 */
export const BUSINESS = 'bm';
const EXCLUDED = new Set(['cancelado','cancelled','canceled','devuelto','returned']);
const RETURN_OPEN = new Set(['pending_review','inventory_unverified']);
const COLLECTION_OPEN = new Set(['reported','difference','pending','unverified']);
const finite = x => typeof x === 'number' && Number.isFinite(x);
const amount = x => finite(x) ? Math.round(x * 100) / 100 : null;
const q = x => finite(x) && x >= 0 && Number.isInteger(x) ? x : null;
const business = d => String(d.business_id ?? '').trim().toLowerCase();
const isExcluded = d => EXCLUDED.has(String(d.status ?? '').toLowerCase());
const activeSync = d => ['pending','failed'].includes(d.inventory_sync?.status);
const fullyClosed = d => d.status === 'closed' && d.delivery_status === 'delivered'
  && !!d.delivered_at && d.customer_payment_status === 'collected'
  && d.collection_status === 'paid' && !activeSync(d);
const id = r => r.id;
const version = r => r.version ?? null;
const block = (blockers, type, row, detail) => blockers.push({ type, id: row.id, detail });

/**
 * `financials` and `audit` must be the existing canonical pure app functions.
 * Every candidate has a version from the snapshot; the caller must never apply
 * a plan after data changes. All changes here are proposals, never mutations.
 */
export function buildResetPlan(rows, { financials, audit, now }) {
  if (!now || !Number.isFinite(Date.parse(now))) throw new Error('Fecha de regularización inválida');
  const blockers = [];
  const orderUpdates = [], inventoryDeletes = [], allocationUpdates = [], supplierDeletes = [];
  const scope = name => (rows[name] || []).filter(r => business(r.data) === BUSINESS);
  const orders = scope('orders');
  const allOrderIds = new Set(orders.map(id));
  const candidates = new Set();
  const financeComparison = { sale: 0, cost: 0, profit: 0, collected: 0, pending: 0, overpayment: 0 };
  const protectedNames = ['orders', 'inventory_items', 'inventory_allocations', 'supplier_operations',
    'customers','returns','order_collection_events'];
  for (const name of protectedNames) {
    for (const row of rows[name] || []) {
      if (!business(row.data)) block(blockers, 'legacy_scope', row, name + ': sin business_id; clasificación necesaria');
    }
  }
  for (const r of scope('customers')) {
    const credit = r.data.credit_balance ?? 0;
    if (amount(credit) !== 0) block(blockers, 'customer_credit', r, 'Saldo a favor distinto de cero o inválido');
  }
  for (const r of scope('returns')) {
    if (RETURN_OPEN.has(String(r.data.status))) block(blockers, 'open_return', r, String(r.data.status));
  }
  for (const r of scope('order_collection_events')) {
    if (COLLECTION_OPEN.has(String(r.data.verification_status)))
      block(blockers, 'unverified_collection', r, String(r.data.verification_status));
  }
  const allocations = scope('inventory_allocations');
  const inv = scope('inventory_items');
  const inventories = new Set(inv.map(id));
  const activeAllocOrderIds = new Set(allocations.filter(r => (q(r.data.reserved_qty) ?? 0) > 0).map(r => String(r.data.order_id)));
  const supplierOrderIds = new Set(scope('supplier_operations').map(r => String(r.data.order_id)));
  for (const r of orders) {
    const d = r.data;
    if (isExcluded(d)) continue; // History stays exactly as stored.
    const f = financials(d);
    const a = audit({ ...d, order_id: r.id });
    const balance = amount(d.totals?.balance_due);
    const paid = amount(d.totals?.paid_amount);
    const overpayment = amount(d.totals?.overpayment_amount ?? 0);
    if (balance !== 0 || paid === null || paid < 0 || f.balanceDue !== 0
      || f.overpaymentAmount !== 0 || overpayment !== 0 || a.pending !== 0
      || a.overpayment !== 0 || a.incomplete || !Array.isArray(d.items) || !d.items.length) {
      block(blockers, 'order_financial_exception', r,
        { status: d.status ?? null, balance, paid, computedBalance: f.balanceDue,
          auditPending: a.pending, overpayment: f.overpaymentAmount, auditOverpayment: a.overpayment,
          incomplete: a.incomplete });
      continue;
    }
    candidates.add(r.id);
    if (d.settlement_status === 'difference') block(blockers, 'settlement_difference', r, 'Diferencia de conciliación; no debe ocultarse');
    if (Number(d.open_incidents_count || 0) > 0 || d.has_high_incident === true)
      block(blockers, 'open_incident', r, 'Incidente abierto; revisar antes del cierre');
    const packages = Array.isArray(d.packages) ? d.packages : [];
    const hasOpenPackage = packages.some(p => !['entregado','devuelto'].includes(p.state));
    const hasActiveLinks = activeAllocOrderIds.has(r.id) || supplierOrderIds.has(r.id);
    const hasLinkedStock = (d.items || []).some(i => !!i.inventory_id) || hasActiveLinks;
    if (fullyClosed(d) && !hasOpenPackage && !hasActiveLinks) continue;
    const patch = {
      status: 'closed',
      delivery_status: 'delivered',
      customer_payment_status: 'collected',
      collection_status: 'paid',
      collection_reminder_at: null,
      current_holder_location: 'customer',
      ...(d.delivered_at ? {} : { delivered_at: now, delivered_at_quality: 'estimated' }),
      ...(d.closed_at ? {} : { closed_at: now }),
      ...(hasOpenPackage ? { packages: packages.map(p => ['entregado','devuelto'].includes(p.state) ? p : { ...p, state: 'entregado' }) } : {}),
      ...(d.packing?.status === 'in_progress' ? { packing: { ...d.packing, status: 'done', completed_at: d.packing.completed_at || now } } : {}),
      ...(d.dispatch_request?.status === 'requested' ? { dispatch_request: { ...d.dispatch_request, status: 'none' } } : {}),
      ...((activeSync(d) || hasLinkedStock) && !['synced','resolved_manual'].includes(d.inventory_sync?.status)
        ? { inventory_sync: { ...d.inventory_sync, scope: 'close', status: 'resolved_manual',
          resolved_by: 'year_end_reset_2026', resolution_note: 'Cierre administrativo e inventario físico desde cero; sin afirmar consumos o movimientos de entrega no verificados.' } } : {}),
      updated_at: now,
      year_end_reset_2026: { recorded_at: now, previous_status: d.status ?? null,
        delivery_date_estimated: !d.delivered_at, payment_unchanged: true, settlement_unchanged: true },
    };
    // Explicit invariants: do not touch amounts, paid_at, original dates, line items, credit,
    // settlement status, or any finance collection. Compare the app's own calculation.
    const after = { ...d, ...patch };
    const af = financials(after), aa = audit({ ...after, order_id: r.id });
    const keys = Object.keys(financeComparison);
    if (JSON.stringify(f) !== JSON.stringify(af) || keys.some(k => a[k] !== aa[k])
      || JSON.stringify(d.totals) !== JSON.stringify(after.totals)
      || JSON.stringify(d.paid_at) !== JSON.stringify(after.paid_at)
      || JSON.stringify(d.created_at) !== JSON.stringify(after.created_at)
      || d.settlement_status !== after.settlement_status) {
      block(blockers, 'financial_simulation_changed', r, 'Diferencia antes/después');
      continue;
    }
    orderUpdates.push({ id: r.id, version: version(r), patch });
  }
  for (const r of inv) {
    const d = r.data;
    const reserved = q(d.reserved_qty ?? 0), available = q(d.available_qty ?? d.quantity_on_hand ?? 0);
    const review = q(d.in_review_qty ?? 0), damaged = q(d.damaged_qty ?? 0);
    const onHand = d.on_hand_qty == null ? (reserved ?? 0) + (available ?? 0) + (review ?? 0) + (damaged ?? 0) : q(d.on_hand_qty);
    if ([reserved, available, review, damaged, onHand].some(x => x === null)) {
      block(blockers, 'invalid_inventory_quantity', r, 'Cantidad de inventario inválida'); continue;
    }
    if (onHand !== reserved + available + review + damaged)
      block(blockers, 'inventory_quantity_mismatch', r, 'Existencia física guardada no cuadra con estados');
    inventoryDeletes.push({ id: r.id, version: version(r), onHand, reserved, available, review, damaged });
  }
  for (const r of allocations) {
    const d = r.data, reserved = q(d.reserved_qty);
    if (reserved === null) { block(blockers, 'invalid_allocation_quantity', r, 'Reserva inválida'); continue; }
    if (!reserved) continue;
    if (!inventories.has(String(d.inventory_id)) || !allOrderIds.has(String(d.order_id)))
      block(blockers, 'orphaned_allocation', r, 'Reserva sin documento de pedido/inventario en BM');
    if (!candidates.has(String(d.order_id)))
      block(blockers, 'allocation_order_not_eligible', r, 'Pedido vinculado requiere revisión o está cancelado/devuelto');
    const released = q(d.released_qty ?? 0);
    if (released === null) { block(blockers, 'invalid_allocation_history', r, 'Historial de liberación inválido'); continue; }
    allocationUpdates.push({ id: r.id, version: version(r), patch: {
      reserved_qty: 0, released_qty: released + reserved, updated_at: now,
      year_end_reset_2026: { recorded_at: now, administratively_released_qty: reserved },
    } });
  }
  for (const r of scope('supplier_operations')) {
    if (!candidates.has(String(r.data.order_id))) block(blockers, 'supplier_order_not_eligible', r, 'Operación de proveedor sin pedido elegible');
    supplierDeletes.push({ id: r.id, version: version(r), orderId: r.data.order_id ?? null });
  }
  for (const r of rows.shipments || []) {
    if (r.data.status !== 'closed' && (r.data.items || []).some(i => business(i) === BUSINESS || allOrderIds.has(String(i.order_id))))
      block(blockers, 'active_shipment', r, 'Embarque activo; no modificar automáticamente entrega ni otro negocio');
  }
  for (const r of rows.route_stops || []) {
    if (r.data.parent_status !== 'completed' && r.data.parent_status !== 'cancelled'
      && (business(r.data) === BUSINESS || allOrderIds.has(String(r.data.order_id))))
      block(blockers, 'active_route_stop', r, 'Ruta activa; revisar sin afectar rutas compartidas');
  }
  return { business: BUSINESS, mode: 'PLAN_ONLY', generatedAt: now, readyForReview: blockers.length === 0,
    counts: { orders: orders.length, orderUpdates: orderUpdates.length, protectedCancelledReturned: orders.filter(r => isExcluded(r.data)).length,
      inventoryDeletes: inventoryDeletes.length, allocationUpdates: allocationUpdates.length, supplierDeletes: supplierDeletes.length,
      blockers: blockers.length },
    blockers, orderUpdates, allocationUpdates, supplierDeletes, inventoryDeletes,
    financeFieldsChanged: 0, productionWrites: 0,
  };
}
