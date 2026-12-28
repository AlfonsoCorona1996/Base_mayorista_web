/**
 * Cierre administrativo solicitado de 2026: simulación solamente.
 * No registra efectivo ni modifica ventas, costos, fechas o liquidaciones internas.
 */
const TERMINAL = new Set(['cancelado','cancelled','canceled','devuelto','returned']);
const bm = r => String(r.data.business_id ?? '').trim().toLowerCase() === 'bm';
const terminal = d => TERMINAL.has(String(d.status ?? '').toLowerCase());
const cash = x => (typeof x === 'number' && Number.isFinite(x)) ? Math.round(x * 100) / 100 : null;
const qty = x => Math.max(0, Math.trunc(Number(x) || 0));
const moneySum = xs => Math.round(xs.reduce((s,x) => s+(x ?? 0),0)*100)/100;
const key = x => String(x ?? '').trim();
const increment = (map, k, n=1) => map.set(k,(map.get(k)||0)+n);
const object = map => Object.fromEntries(map);
const orderKey = (raw, orders) => {
  const s = key(raw);
  if (orders.has(s)) return s;
  const prefix = s.split(':')[0];
  return orders.has(prefix) ? prefix : s;
};

export function simulatePaidOrders(rows, { financials, audit, now, approved = new Map() }) {
  const orders = rows.filter(bm);
  const updates = [], exceptions = [], protectedOrders = [];
  for (const row of orders) {
    const d = { ...row.data, order_id: row.id };
    if (terminal(d)) { protectedOrders.push(row.id); continue; }
    const f = financials(d);
    const a = audit({ ...d, order_id: row.id });
    const canonicalSale = cash(f.netAmount), auditedSale = cash(a.sale);
    const storedSale = cash(d.totals?.net_amount ?? d.totals?.total_amount);
    const previousPaid = cash(d.totals?.paid_amount);
    const ref = approved.get(row.id);
    const authorized = ref && ref.reason === 'amount_disagreement' && d.business_id === 'bm'
      && ref.auditedSale === auditedSale && ref.canonicalSale === canonicalSale
      && ref.storedSale === storedSale && ref.previousPaid === previousPaid;
    const disputed = canonicalSale !== auditedSale || (storedSale !== null && storedSale !== canonicalSale);
    if (canonicalSale === null || auditedSale === null || canonicalSale < 0 || auditedSale < canonicalSale
      || (disputed && !authorized) || (ref && !authorized)) {
      exceptions.push({ id: row.id, status: d.status ?? null, reason: 'amount_disagreement',
        canonicalSale, auditedSale, storedSale, previousPaid, incomplete: !!a.incomplete });
      continue;
    }
    const targetPaid = authorized ? auditedSale : canonicalSale;
    const useBasis = authorized && auditedSale > canonicalSale;
    const patch = {
      ...(useBasis ? {historical_basis_2026:{source:'bm-admin-v2-20261228',order_id:row.id,
        operational:canonicalSale,audited:auditedSale}} : {}),
      status: 'closed', delivery_status: 'delivered', customer_payment_status: 'collected',
      collection_status: 'paid', collection_reminder_at: null, current_holder_location: 'customer',
      totals: { ...(d.totals || {}), paid_amount: targetPaid, balance_due: 0, overpayment_amount: 0 },
      ...(d.delivered_at ? {} : { delivered_at: now, delivered_at_quality: 'estimated' }),
      ...(d.closed_at ? {} : { closed_at: now }),
      ...(Array.isArray(d.packages) && d.packages.some(p => !['entregado','devuelto'].includes(p.state))
        ? { packages: d.packages.map(p => ['entregado','devuelto'].includes(p.state) ? p : { ...p, state: 'entregado' }) } : {}),
      ...(d.packing?.status === 'in_progress' ? { packing: {...d.packing,status:'done',completed_at:d.packing.completed_at||now} } : {}),
      ...(d.dispatch_request?.status === 'requested' ? {dispatch_request:{...d.dispatch_request,status:'none'}} : {}),
      // Administrative resolution is not proof that a stock consumption occurred.
      ...((['pending','failed'].includes(d.inventory_sync?.status) || (!d.inventory_sync && (d.items || []).some(i => i.inventory_id)))
        ? {inventory_sync:{...(d.inventory_sync || {}),status:'resolved_manual',scope:'close',
          resolved_by:'year_end_reset_2026',resolution_note:'Reinicio de inventario físico solicitado; sin crear consumos históricos ficticios.'}} : {}),
      year_end_reset_2026:{recorded_at:now, canonicalSale, auditedSale, storedSale, previousPaid, previous_status:d.status??null, previous_totals:d.totals??null,
        no_cash_receipt_created:true, settlement_unchanged:true, delivery_date_estimated:!d.delivered_at},
    };
    const next = { ...d, ...patch };
    const nf = financials(next), na = audit({...next,order_id:row.id});
    // Ensure money reported as collectible is normalized, but the underlying
    // sales, costs, profit and ownership don't change; no fabricated line items.
    if (['sale','cost','profit'].some(k=>a[k]!==na[k]) ||
      ['grossClient','netAmount','netCost','grossProfit'].some(k=>f[k]!==nf[k]) ||
      nf.balanceDue!==0 || nf.overpaymentAmount!==0 || na.pending!==0 || na.overpayment!==0 ||
      d.created_at!==next.created_at || d.paid_at!==next.paid_at || d.settlement_status!==next.settlement_status) {
      exceptions.push({id:row.id,reason:'simulation_invariant',canonicalSale,auditedSale,storedSale,previousPaid});
      continue;
    }
    const unchanged = !authorized && d.status === 'closed' && d.delivery_status === 'delivered' && d.delivered_at
      && d.customer_payment_status === 'collected' && d.collection_status === 'paid'
      && previousPaid === targetPaid && cash(d.totals?.balance_due) === 0 && cash(d.totals?.overpayment_amount ?? 0) === 0
      && !patch.packages && !patch.packing && !patch.dispatch_request && !patch.inventory_sync;
    if (unchanged) continue;
    updates.push({id:row.id,version:row.version,patch,previousPaid,targetPaid,deltaPaid:cash(targetPaid-(previousPaid??0)),
      previousAuditCollected:a.collected, nextAuditCollected:na.collected, openIncidents:qty(d.open_incidents_count),incomplete:!!a.incomplete});
  }
  return {updates,exceptions,protectedOrders,counts:{orders:orders.length,updates:updates.length,
    protectedCancelledReturned:protectedOrders.length,exceptions:exceptions.length,
    paymentAmountChanges:updates.filter(r=>r.previousPaid!==r.targetPaid).length,
    incompleteButAmountAgrees:updates.filter(r=>r.incomplete).length,
    withOpenIncidents:updates.filter(r=>r.openIncidents>0).length},
    amounts:{previousPaid:moneySum(updates.map(r=>r.previousPaid)),targetPaid:moneySum(updates.map(r=>r.targetPaid)),
      deltaPaid:moneySum(updates.map(r=>r.deltaPaid)),estimatedCollectedChange:moneySum(updates.map(r=>r.nextAuditCollected-r.previousAuditCollected))}};
}

export function analyzeReservationGap(rows) {
  const inv = (rows.inventory_items || []).filter(bm), allocs=(rows.inventory_allocations||[]).filter(bm);
  const orders=new Set((rows.orders||[]).filter(bm).map(r=>r.id));
  const invById=new Map(inv.map(r=>[r.id,r]));
  const byInventory=new Map(), byInventoryOrder=new Map();
  const orphan=[], missingRef=[], outsideScope=[];
  const allInventory=new Map((rows.inventory_items||[]).map(r=>[r.id,r]));
  for(const r of allocs) {
    const a=r.data, n=qty(a.reserved_qty);
    if(!n) continue;
    const iid=key(a.inventory_id), oid=orderKey(a.order_id,orders);
    if(!iid){missingRef.push({id:r.id,orderId:oid,qty:n});continue;}
    if(!invById.has(iid)){
      (allInventory.has(iid)?outsideScope:orphan).push({id:r.id,inventoryId:iid,orderId:oid,qty:n});
      continue;
    }
    increment(byInventory,iid,n);
    if(!byInventoryOrder.has(iid)) byInventoryOrder.set(iid,new Map());
    increment(byInventoryOrder.get(iid),oid,n);
  }
  const detail=[];
  for(const r of inv){
    const d=r.data, reserved=qty(d.reserved_qty), allocated=byInventory.get(r.id)||0;
    const mapByOrder=new Map();
    for(const [raw,v] of Object.entries(d.reservations||{})){
      const n=qty(typeof v==='number'?v:v?.qty);
      if(n && (!v?.status || !['released','consumed'].includes(v.status))) increment(mapByOrder,orderKey(raw,orders),n);
    }
    const mapReserved=[...mapByOrder.values()].reduce((a,b)=>a+b,0);
    const allocByOrder=byInventoryOrder.get(r.id)||new Map();
    const matched=[...mapByOrder].reduce((s,[oid,n])=>s+Math.min(n,allocByOrder.get(oid)||0),0);
    detail.push({id:r.id,reserved,allocated,mapReserved,difference:reserved-allocated,
      mapNotMatchedByAllocation:mapReserved-matched,allocationNotMatchedByMap:allocated-matched,
      storedNotExplainedByMap:Math.max(0,reserved-mapReserved),mapOverStored:Math.max(0,mapReserved-reserved),
      legacyReservationsWithoutOrder:[...mapByOrder].reduce((s,[oid,n])=>s+(orders.has(oid)?0:n),0)});
  }
  const sum=(k)=>detail.reduce((s,r)=>s+r[k],0);
  const totalActiveAlloc=allocs.reduce((s,r)=>s+qty(r.data.reserved_qty),0);
  const missing=orphan.concat(missingRef,outsideScope).reduce((s,r)=>s+r.qty,0);
  const inventoryReserved=sum('reserved');
  const linkedAllocations=sum('allocated');
  const positiveGap=detail.reduce((s,r)=>s+Math.max(0,r.difference),0);
  const negativeGap=detail.reduce((s,r)=>s+Math.max(0,-r.difference),0);
  return {summary:{inventoryDocuments:inv.length,activeAllocationDocuments:allocs.filter(r=>qty(r.data.reserved_qty)>0).length,
    inventoryReserved,activeAllocationReserved:totalActiveAlloc,linkedAllocationReserved:linkedAllocations,
    unlinkedAllocationReserved:missing,netGap:inventoryReserved-totalActiveAlloc,positiveGap,negativeGap,
    identityCheck:inventoryReserved-totalActiveAlloc===positiveGap-negativeGap-missing,
    storedReservationMapUnits:sum('mapReserved'),mapNotMatchedByAllocation:sum('mapNotMatchedByAllocation'),
    allocationNotMatchedByMap:sum('allocationNotMatchedByMap'),
    storedNotExplainedByMap:sum('storedNotExplainedByMap'),mapOverStored:sum('mapOverStored'),
    legacyReservationsWithoutOrder:sum('legacyReservationsWithoutOrder'),
    orphanAllocationDocuments:orphan.length,missingInventoryRefDocuments:missingRef.length,crossScopeAllocationDocuments:outsideScope.length},
    detail:detail.filter(r=>r.reserved||r.allocated||r.mapReserved),orphan,missingRef,outsideScope};
}
export function analyzeProviders(rows) {
  const orders=new Map((rows.orders||[]).map(r=>[r.id,r.data]));
  const byLink=new Map(), byStatus=new Map(), distinct=new Set();
  const affected=[];
  for(const r of (rows.supplier_operations||[]).filter(bm)){
    const oid=key(r.data.order_id); const o=orders.get(oid); if(oid)distinct.add(oid);
    const link=!o?'missing_order':!bm({data:o})?'other_or_unscoped':terminal(o)?'cancelled_or_returned':'bm_order';
    increment(byLink,link);increment(byStatus,key(r.data.status)||'missing_status');
    affected.push({id:r.id,orderId:oid,link,status:r.data.status??null});
  }
  return {summary:{documents:affected.length,distinctOrderRefs:distinct.size,byLink:object(byLink),byStatus:object(byStatus)},affected};
}
