// Run via node scripts/verify-historical-basis-2026.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { require as loadTS } from 'tsx/cjs/api';
const { calculateOrderFinancials: financials } = loadTS('../src/app/core/order-financials.ts', import.meta.url);
const { auditOrder: audit } = loadTS('../src/app/core/profit-audit.ts', import.meta.url);
const { isTrulyClosed } = loadTS('../src/app/core/order-closure.ts', import.meta.url);
import {simulatePaidOrders} from './year-end-reset-v2.mjs';
const now='2026-12-28T19:25:44.167Z';
const item={quantity:1,price_clienta:100,price_cost:60};
const data={business_id:'bm',status:'empaque',created_at:now,items:[item,
  {...item,confirmation_state:'pending',confirmed_qty:0}],totals:{paid_amount:25,total_amount:100}};
const row={id:'test',data};
const run=(rows,approved)=>simulatePaidOrders(rows,{financials,audit,now,approved});
const ref=run([row]).exceptions[0];
const approved=new Map([[row.id,ref]]);
const next={...data,...run([row],approved).updates[0].patch,order_id:row.id};
test('only an approved matching snapshot can change the collection basis',()=>{
 assert.equal(ref.auditedSale,200);
 assert.equal(ref.canonicalSale,100);
 assert.equal(run([row]).updates.length,0);
 assert.equal(run([{...row,id:'new'}],approved).updates.length,0);
 assert.equal(run([{...row,data:{...data,totals:{...data.totals,paid_amount:26}}}],approved).updates.length,0);
 assert.equal(run([{...row,data:{...data,business_id:'catalogo'}}],approved).updates.length,0);
});
test('round trip leaves prices, profit, settlement and stored sale intact',()=>{
 const saved=JSON.parse(JSON.stringify(next));
 assert.equal(isTrulyClosed(saved),true);
 assert.equal(financials(saved).overpaymentAmount,0);
 assert.equal(financials(saved).netAmount,100);
 assert.equal(saved.totals.total_amount,100);
 assert.equal(saved.totals.paid_amount,200);
 assert.equal(saved.year_end_reset_2026.previous_totals.paid_amount,25);
 assert.equal(audit(saved).pending,0);
 assert.equal(audit(saved).profit,audit(data).profit);
 assert.equal(audit(saved).sale,audit(data).sale);
 assert.deepEqual(saved.items,data.items);
 assert.equal(saved.paid_at,undefined);
 assert.equal(saved.settlement_status,undefined);
});
test('real short and excess payments remain visible',()=>{
 const pay=n=>({...next,totals:{...next.totals,paid_amount:n}});
 assert.equal(financials(pay(199)).balanceDue,1);
 assert.equal(isTrulyClosed(pay(199)),false);
 assert.equal(financials(pay(205)).overpaymentAmount,5);
 assert.equal(financials({...next,items:[{...item,returned_qty:1},next.items[1]]}).overpaymentAmount,100);
});
test('marker cannot be reused on another order, business or open order',()=>{
 for(const override of [{business_id:'catalogo'},{order_id:'new'},{status:'empaque'},{historical_basis_2026:null}]){
  assert.equal(financials({...next,...override}).overpaymentAmount,100);
 }
});
test('stored sale mismatch alone requires no special calculation',()=>{
 const other={id:'other',data:{...data,items:[item],totals:{total_amount:75,paid_amount:25}}};
 const patch=run([other],new Map([[other.id,run([other]).exceptions[0]]])).updates[0].patch;
 assert.equal(patch.historical_basis_2026,undefined);
 assert.equal(patch.totals.paid_amount,100);
 assert.equal(patch.totals.total_amount,75);
});
