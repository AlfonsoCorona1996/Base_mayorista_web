/**
 * Preflight de cierre de año exclusivamente de lectura. NO admite --apply.
 * npx tsx scripts/plan-year-end-reset-2026.ts --credentials <ruta-local>
 */
import { cert, initializeApp, deleteApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { calculateOrderFinancials } from '../src/app/core/order-financials';
import { auditOrder, buildProfitAudit, type AuditOrder, type AuditExpense, type AuditWithdrawal } from '../src/app/core/profit-audit';
import { buildResetPlan, BUSINESS } from './year-end-reset-plan.mjs';

const PROJECT = 'base-mayorista';
type Row = { id: string; version: string; data: Record<string, any> };
const collectionNames = ['orders', 'customers', 'inventory_items', 'inventory_allocations', 'supplier_operations',
  'returns', 'shipments', 'route_runs', 'order_collection_events', 'customer_credit_movements',
  'finance_expenses', 'finance_withdrawals', 'finance_ledger_entries', 'finance_periods', 'finance_cuts',
  'finance_accounts', 'finance_refunds', 'finance_commitments', 'inventory_movements'];
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inScope = (row: Row) => row.data.business_id === BUSINESS;
const dateLimit = Date.parse('2027-01-01T06:00:00.000Z');

async function main() {
  if (process.argv.includes('--apply') || process.argv.includes('--execute')) throw new Error('El plan no admite escrituras.');
  if (process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST está activo: no ejecutar contra producción sin confirmar el destino.');
  const now = new Date().toISOString();
  if (Date.parse(now) >= dateLimit) throw new Error('Este plan está limitado al cierre de 2026; no puede usarse para afectar operaciones de 2027.');
  const i = process.argv.indexOf('--credentials');
  const path = i >= 0 ? process.argv[i + 1] : process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!path) throw new Error('Indica una credencial local autorizada mediante --credentials o GOOGLE_APPLICATION_CREDENTIALS.');
  const credentials = JSON.parse(readFileSync(path, 'utf8'));
  if (credentials.project_id !== PROJECT) throw new Error('Proyecto incorrecto.');
  const app = initializeApp({ credential: cert(credentials as ServiceAccount), projectId: PROJECT });
  try {
    const db = getFirestore(app);
    const entries = await Promise.all(collectionNames.map(async name => {
      const snapshot = await db.collection(name).get();
      return [name, snapshot.docs.map(d => ({
        id: d.id, version: d.updateTime.toDate().toISOString() + '/' + d.updateTime.nanoseconds, data: d.data(),
      }))] as const;
    }));
    const rows = Object.fromEntries(entries) as Record<string, Row[]>;
    const routeStops: Row[] = [];
    // Only scan non-terminal runs. A route can mix both businesses: never propose
    // automatically changing a route, a shipment, or another business.
    for (const run of rows.route_runs.filter(r => !['completed', 'cancelled'].includes(String(r.data.status)))) {
      const stops = await db.collection('route_runs').doc(run.id).collection('stops').get();
      for (const stop of stops.docs) routeStops.push({
        id: run.id + '/' + stop.id,
        version: stop.updateTime.toDate().toISOString() + '/' + stop.updateTime.nanoseconds,
        data: { ...stop.data(), parent_status: run.data.status ?? null },
      });
    }
    rows.route_stops = routeStops;
    const plan = buildResetPlan(rows, { financials: calculateOrderFinancials, audit: auditOrder, now });
    const orders = rows.orders.filter(inScope);
    const expenses = rows.finance_expenses.filter(inScope).map(r => ({ ...r.data, expense_id: r.id }) as AuditExpense);
    const withdrawals = rows.finance_withdrawals.filter(inScope).map(r => ({ ...r.data, withdrawal_id: r.id }) as AuditWithdrawal);
    const byId = new Map(plan.orderUpdates.map(p => [p.id, p.patch]));
    const profitReport = (orderRows: AuditOrder[]) => {
      const result = buildProfitAudit(orderRows, expenses, withdrawals);
      return { totals: result.totals, months: result.months.map(({ orders: _o, movements: _m, ...month }) => month) };
    };
    const before = profitReport(orders.map(r => ({ ...r.data, order_id: r.id }) as AuditOrder));
    const after = profitReport(orders.map(r => ({ ...r.data, ...(byId.get(r.id) ?? {}), order_id: r.id }) as AuditOrder));
    const financialUnchanged = digest(before) === digest(after);
    const snapshots = Object.fromEntries(Object.entries(rows).map(([name, docs]) => [
      name, { count: docs.length, versionDigest: digest(docs.map(d => [d.id, d.version]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) },
    ]));
    const report = {
      ...plan, readyForReview: plan.readyForReview && financialUnchanged, financialUnchanged,
      project: PROJECT, snapshotVersions: snapshots,
      financialBaseline: before, financialSimulation: after,
      planFingerprint: digest(plan), readOnly: true,
    };
    const dir = resolve('tmp', 'year-end-reset-plan-' + now.replace(/[:.]/g, '-'));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(resolve(dir, 'plan-private.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    // The shareable summary includes aggregate counts and no customer names/IDs.
    const blockerCounts: Record<string, number> = {};
    for (const b of plan.blockers) blockerCounts[b.type] = (blockerCounts[b.type] || 0) + 1;
    const summary = {
      project: PROJECT, business: BUSINESS, generatedAt: now, readyForReview: report.readyForReview,
      counts: plan.counts, blockerCounts, financialUnchanged,
      before: before.totals, simulatedAfter: after.totals,
      planFingerprint: report.planFingerprint, productionWrites: 0, localReportDirectory: dir,
    };
    writeFileSync(resolve(dir, 'summary.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
    console.log(JSON.stringify(summary, null, 2));
  } finally { await deleteApp(app); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
