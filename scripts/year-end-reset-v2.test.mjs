import test from 'node:test';
import assert from 'node:assert/strict';
import {simulatePaidOrders,analyzeReservationGap,analyzeProviders} from './year-end-reset-v2.mjs';
const row=(id,data)=>({id,version:'v',data:{business_id:'bm',...data}});
const order=(id,data={})=>row(id,{status:'empaque',items:[{quantity:1}],totals:{total_amount:100,paid_amount:20,balance_due:80},created_at:'2026-11-01',paid_at:'old',settlement_status:'pending',...data});
const api={
 now:'2026-12-28T15:00:00Z',
 financials:o=>({netAmount:100,netCost:60,grossProfit:40,grossClient:100,balanceDue:Math.max(0,100-(o.totals?.paid_amount||0)),overpaymentAmount:Math.max(0,(o.totals?.paid_amount||0)-100)}),
 audit:o=>({sale:100,cost:60,profit:40,collected:Math.min(100,o.totals?.paid_amount||0),pending:Math.max(0,100-(o.totals?.paid_amount||0)),overpayment:Math.max(0,(o.totals?.paid_amount||0)-100),incomplete:false})};
test('regularizes existing recorded balances to 100% without altering other financial fields',()=>{
 const r=simulatePaidOrders([order('a'),order('b',{totals:{total_amount:100,paid_amount:110,balance_due:0,overpayment_amount:10}})],api);
 assert.equal(r.updates.length,2);assert.equal(r.amounts.deltaPaid,70);assert.equal(r.updates[0].patch.totals.paid_amount,100);assert.equal(r.updates[1].patch.totals.overpayment_amount,0);
 for(const u of r.updates){assert.equal(u.patch.status,'closed');assert.equal(u.patch.delivery_status,'delivered');assert.equal(u.patch.totals.balance_due,0);assert(!('paid_at'in u.patch));assert(!('settlement_status'in u.patch));assert(!('items'in u.patch));assert.equal(u.patch.year_end_reset_2026.no_cash_receipt_created,true)}
});
test('does not change excluded, other-business or ambiguous orders',()=>{
 const r=simulatePaidOrders([order('a',{status:'devuelto'}),order('b',{business_id:'catalogo'}),order('c',{totals:{total_amount:101,paid_amount:0,balance_due:101}})],api);
 assert.equal(r.updates.length,0);assert.equal(r.protectedOrders.length,1);assert.equal(r.exceptions.length,1);
});
test('reservation gap decomposes positive and negative mismatches plus orphan allocations',()=>{
 const r=analyzeReservationGap({orders:[order('o')],inventory_items:[row('i',{reserved_qty:10,reservations:{o:{qty:8,status:'reserved'},bad:{qty:1,status:'reserved'},old:{qty:2,status:'consumed'}}}),row('j',{reserved_qty:1}),row('other',{business_id:'catalogo',reserved_qty:99})],inventory_allocations:[row('a',{inventory_id:'i',order_id:'o',reserved_qty:3}),row('b',{inventory_id:'j',order_id:'o',reserved_qty:2}),row('c',{inventory_id:'missing',reserved_qty:1}),row('d',{inventory_id:'other',reserved_qty:1})]});
 assert.equal(r.summary.inventoryReserved,11);assert.equal(r.summary.activeAllocationReserved,7);assert.equal(r.summary.netGap,4);assert.equal(r.summary.positiveGap,7);assert.equal(r.summary.negativeGap,1);assert.equal(r.summary.unlinkedAllocationReserved,2);assert.equal(r.summary.identityCheck,true);assert.equal(r.summary.mapNotMatchedByAllocation,6);assert.equal(r.summary.storedNotExplainedByMap,2);
});
test('provider audit distinguishes missing orders and business boundaries',()=>{
 const r=analyzeProviders({orders:[order('o'),order('x',{business_id:'catalogo'}),order('y',{status:'cancelado'})],supplier_operations:[row('a',{order_id:'o'}),row('b',{order_id:'missing'}),row('c',{order_id:'x'}),row('d',{order_id:'y'})]});
 assert.deepEqual(r.summary.byLink,{bm_order:1,missing_order:1,other_or_unscoped:1,cancelled_or_returned:1});
});
