/** Read-only simulation of user-authorized year-end paid regularization + stock reset. */
import { cert, initializeApp, deleteApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { calculateOrderFinancials } from '../src/app/core/order-financials';
import { auditOrder, buildProfitAudit, auditPartners, type AuditOrder, type AuditExpense, type AuditWithdrawal } from '../src/app/core/profit-audit';
import { simulatePaidOrders, analyzeReservationGap, analyzeProviders } from './year-end-reset-v2.mjs';

type Row = { id: string; version: string; data: Record<string, any> };
const PROJECT='base-mayorista';
const names=['orders','inventory_items','inventory_allocations','supplier_operations','customers','returns','order_collection_events','finance_expenses','finance_withdrawals'];
const isBM=(r:Row)=>String(r.data.business_id??'').trim().toLowerCase()==='bm';
const sumMoney=(a:number[])=>Math.round(a.reduce((s,n)=>s+n,0)*100)/100;
async function run() {
 if(process.argv.some(x=>['--apply','--execute'].includes(x))) throw new Error('Simulación exclusivamente de lectura.');
 if(process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Emulador activo: confirma el entorno.');
 const i=process.argv.indexOf('--credentials');
 const path=i>=0?process.argv[i+1]:process.env.GOOGLE_APPLICATION_CREDENTIALS;
 if(!path)throw new Error('Usa una credencial local autorizada.');
 const cred=JSON.parse(readFileSync(path,'utf8'));
 if(cred.project_id!==PROJECT)throw new Error('Proyecto incorrecto.');
 const now=new Date().toISOString();
 if(Date.parse(now)>=Date.parse('2027-01-01T06:00:00.000Z'))throw new Error('Este plan solo corresponde al cierre 2026.');
 const v=process.argv.indexOf('--approved-v2');
 const approved = new Map();
 let prior;
 if(v>=0){
  prior=JSON.parse(readFileSync(process.argv[v+1],'utf8'));
  const summary=prior.summary;
  if(summary?.project!==PROJECT || summary.business!=='bm' || summary.mode!=='READ_ONLY_V2'
    || summary.generatedAt!=='2026-12-28T19:25:44.167Z' || prior.payments.exceptions.length!==96)
    throw new Error('Se requiere el plan privado original de v2 del 28 de diciembre.');
  for(const x of prior.payments.exceptions) approved.set(x.id,x);
  const gap=prior.payments.exceptions.filter((x:any)=>x.auditedSale>x.canonicalSale);
  if(approved.size!==96 || gap.length!==28 || sumMoney(gap.map((x:any)=>x.auditedSale-x.canonicalSale))!==35614.5)
    throw new Error('Las diferencias no corresponden al informe autorizado.');
 }
 const app=initializeApp({credential:cert(cred as ServiceAccount),projectId:PROJECT});
 try {
  const db=getFirestore(app);
  const results=await Promise.all(names.map(async name=>{
   const s=await db.collection(name).get();
   return [name,s.docs.map(d=>({id:d.id,version:d.updateTime.toDate().toISOString()+'/'+d.updateTime.nanoseconds,data:d.data()}))] as const;
  }));
  const rows=Object.fromEntries(results) as Record<string,Row[]>;
  const payments=simulatePaidOrders(rows.orders,{financials:calculateOrderFinancials,audit:auditOrder,now,approved});
  const gap=analyzeReservationGap(rows), providers=analyzeProviders(rows);
  const byId=new Map(payments.updates.map(r=>[r.id,r.patch]));
  const orders=rows.orders.filter(isBM);
  const expenses=rows.finance_expenses.filter(isBM).map(r=>({...r.data,expense_id:r.id}) as AuditExpense);
  const withdrawals=rows.finance_withdrawals.filter(isBM).map(r=>({...r.data,withdrawal_id:r.id}) as AuditWithdrawal);
  const before=buildProfitAudit(orders.map(r=>({...r.data,order_id:r.id}) as AuditOrder),expenses,withdrawals);
  const after=buildProfitAudit(orders.map(r=>({...r.data,...(byId.get(r.id)||{}),order_id:r.id}) as AuditOrder),expenses,withdrawals);
  const invariantFields=['sale','cost','profit','expenses','netProfit','blancaWithdrawn','andreaPepeWithdrawn','unclassified','capital'] as const;
  const salesAndProfitUnchanged=invariantFields.every(k=>before.totals[k]===after.totals[k])
   &&before.months.every(m=>{
    const a=after.months.find(n=>n.id===m.id);
    return !!a && invariantFields.every(k=>m[k]===a[k]);
   });
  const nonzeroCredits=rows.customers.filter(isBM).filter(r=>Number(r.data.credit_balance||0)!==0);
  const outstandingReturns=rows.returns.filter(isBM).filter(r=>['pending_review','inventory_unverified'].includes(String(r.data.status)));
  const unverifiedCollections=rows.order_collection_events.filter(isBM).filter(r=>['reported','difference','pending','unverified'].includes(String(r.data.verification_status)));
  const adjusted=payments.updates.filter(r=>r.patch.historical_basis_2026);
  const validated=!!prior && prior.payments.updates.length===805 && prior.payments.protectedOrders.length===2
   && nonzeroCredits.length===0 && outstandingReturns.length===0 && unverifiedCollections.length===0
   && gap.summary.inventoryDocuments===1226 && gap.summary.inventoryReserved===2790
   && gap.summary.activeAllocationDocuments===690 && gap.summary.activeAllocationReserved===829
   && providers.summary.documents===2036 && orders.length===903
   && before.totals.pending===645267.83 && before.totals.collected===521254.36
   && after.totals.collected===1166522.19 && after.totals.cost===786418.12
   && after.totals.profit===377783.82 && after.totals.expenses===46045.30
   && after.totals.blancaWithdrawn===75888.71 && after.totals.andreaPepeWithdrawn===126139.86 && payments.updates.length===901
   && payments.exceptions.length===0 && adjusted.length===28 && salesAndProfitUnchanged
   && after.totals.pending===0 && after.totals.sale===1166522.19 && after.totals.netProfit===331738.52
   && prior.payments.updates.every((u:Row)=>orders.some(o=>o.id===u.id && o.version===u.version))
   && prior.payments.protectedOrders.every((id:string)=>payments.protectedOrders.includes(id))
   && [...approved.keys()].every(id=>byId.has(id));
  const summary={validated,adjustedOrders:adjusted.length,project:PROJECT,business:'bm',generatedAt:now,mode:prior?'READ_ONLY_V3':'READ_ONLY_V2',productionWrites:0,
    counts:payments.counts,amounts:payments.amounts,financialBefore:before.totals,financialAfterSimulation:after.totals,
    salesAndProfitUnchanged,partnersBefore:auditPartners(before.totals),partnersAfterSimulation:auditPartners(after.totals),
    reservations:gap.summary,providers:providers.summary,
    anomalies:{nonzeroCustomerCredits:nonzeroCredits.length,totalCustomerCredit:sumMoney(nonzeroCredits.map(r=>Number(r.data.credit_balance)||0)),
      outstandingReturns:outstandingReturns.length,unverifiedCollectionEvents:unverifiedCollections.length,
      unscoped:Object.fromEntries(names.map(n=>[n,rows[n].filter(r=>!r.data.business_id).length]))},
    amountDisagreements:{count:payments.exceptions.length,canonicalSale:sumMoney(payments.exceptions.map(r=>r.canonicalSale||0)),
      auditedSale:sumMoney(payments.exceptions.map(r=>r.auditedSale||0)),storedSale:sumMoney(payments.exceptions.map(r=>r.storedSale||0))}};
  const dir=resolve('tmp',(prior?'year-end-reset-v3-':'year-end-reset-v2-')+now.replace(/[:.]/g,'-'));
  mkdirSync(dir,{recursive:true,mode:0o700});
  writeFileSync(resolve(dir,'summary.json'),JSON.stringify(summary,null,2),{mode:0o600});
  writeFileSync(resolve(dir,'plan-private.json'),JSON.stringify({summary,payments,gap,providers,
   credits:nonzeroCredits.map(r=>({id:r.id,amount:r.data.credit_balance})),
   outstandingReturnIds:outstandingReturns.map(r=>r.id),unverifiedCollectionIds:unverifiedCollections.map(r=>r.id)},null,2),{mode:0o600});
  if(prior && !validated) process.exitCode=1;
  console.log(JSON.stringify({...summary,localReportDirectory:dir},null,2));
 }finally{await deleteApp(app)}
}
run().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
