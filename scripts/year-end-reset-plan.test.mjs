import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResetPlan } from './year-end-reset-plan.mjs';
const now = '2026-12-28T15:00:00.000Z';
const row = (id, data) => ({ id, version: 'v1', data: { business_id: 'bm', ...data } });
const order = (id, data = {}) => row(id, {
  status: 'empaque', items: [{ item_id: 'a', quantity: 1, price_clienta: 100, price_cost: 60 }],
  totals: { total_amount: 100, paid_amount: 100, balance_due: 0 }, created_at: '2026-12-10T12:00:00Z',
  paid_at: '2026-12-11T12:00:00Z', settlement_status: 'pending', packages: [{ state: 'open', amount_due: 100 }], ...data,
});
const inputs = {
  now,
  financials: o => ({ balanceDue: Math.max(0, 100 - o.totals.paid_amount),
    overpaymentAmount: Math.max(0, o.totals.paid_amount - 100) }),
  audit: o => ({ sale: 100, cost: 60, profit: 40, collected: o.totals.paid_amount,
    pending: Math.max(0, 100 - o.totals.paid_amount), overpayment: Math.max(0, o.totals.paid_amount - 100), incomplete: false }),
};
test('paid orders close without touching original financial data, other business or canceled orders', () => {
  const orders = [order('a'), order('b', { business_id: 'catalogo' }), order('c', { status: 'cancelado' })];
  const p = buildResetPlan({ orders }, inputs);
  assert.equal(p.readyForReview, true);
  assert.deepEqual(p.orderUpdates.map(x => x.id), ['a']);
  const patch = p.orderUpdates[0].patch;
  assert.equal(patch.status, 'closed');
  assert.equal(patch.delivery_status, 'delivered');
  assert.equal(patch.customer_payment_status, 'collected');
  assert.equal(patch.packages[0].state, 'entregado');
  assert.equal(patch.packages[0].amount_due, 100);
  for (const k of ['totals','paid_at','created_at','settlement_status','items']) assert.equal(k in patch, false);
  assert.equal(orders[0].data.status, 'empaque');
});
test('unpaid, excess payments and nonzero credit block any apply proposal', () => {
  const p = buildResetPlan({ orders: [order('a', { totals: { paid_amount: 50, balance_due: 50 } }),
    order('b', { totals: { paid_amount: 120, balance_due: 0 } })],
    customers: [row('c', { credit_balance: 12 })] }, inputs);
  assert.equal(p.readyForReview, false);
  assert.equal(p.orderUpdates.length, 0);
  assert.equal(p.blockers.length, 3);
});
test('previous closed orders are not rewritten from historical inventory links', () => {
  const p = buildResetPlan({ orders: [order('a', { status: 'closed', delivery_status: 'delivered', delivered_at: now,
    customer_payment_status: 'collected', collection_status: 'paid', packages: [{ state: 'entregado' }],
    items: [{ inventory_id: 'old' }] })] }, inputs);
  assert.equal(p.orderUpdates.length, 0);
});
test('inventory proposal deletes only BM live inventory, releases reservation without fabricating a delivery', () => {
  const p = buildResetPlan({ orders: [order('o')], inventory_items: [
    row('i', { reserved_qty: 1, on_hand_qty: 3, available_qty: 2 }),
    row('other', { business_id: 'catalogo', on_hand_qty: 5, available_qty: 5 })],
    inventory_allocations: [row('al', { inventory_id: 'i', order_id: 'o', reserved_qty: 1, released_qty: 4, delivered_qty: 2 })],
    supplier_operations: [row('su', { order_id: 'o' })] }, inputs);
  assert.equal(p.readyForReview, true);
  assert.deepEqual(p.inventoryDeletes.map(x => x.id), ['i']);
  assert.equal(p.allocationUpdates[0].patch.reserved_qty, 0);
  assert.equal(p.allocationUpdates[0].patch.released_qty, 5);
  assert.equal('delivered_qty' in p.allocationUpdates[0].patch, false);
  assert.equal(p.supplierDeletes.length, 1);
  assert.equal(p.orderUpdates[0].patch.inventory_sync.status, 'resolved_manual');
});
test('orphan reservations, unclassified business, open returns, routes and collections block', () => {
  const p = buildResetPlan({ orders: [order('o'), order('legacy', { business_id: '' })],
    inventory_allocations: [row('al', { inventory_id: 'missing', order_id: 'o', reserved_qty: 1 })],
    returns: [row('r', { status: 'pending_review' })],
    order_collection_events: [row('ce', { verification_status: 'difference' })],
    shipments: [row('ship', { status: 'draft', items: [{ order_id: 'o' }] })],
    route_stops: [row('stop', { parent_status: 'scheduled', order_id: 'o' })] }, inputs);
  assert.equal(p.readyForReview, false);
  for (const x of ['legacy_scope','orphaned_allocation','open_return','unverified_collection','active_shipment','active_route_stop']) assert(p.blockers.some(b => b.type === x));
});
test('financial simulation that would change reported profit blocks the order', () => {
  const p = buildResetPlan({ orders: [order('o')] }, { ...inputs, audit: o => ({
    ...inputs.audit(o), profit: o.status === 'closed' ? 50 : 40,
  }) });
  assert.equal(p.readyForReview, false);
  assert.equal(p.orderUpdates.length, 0);
  assert.equal(p.blockers[0].type, 'financial_simulation_changed');
});
