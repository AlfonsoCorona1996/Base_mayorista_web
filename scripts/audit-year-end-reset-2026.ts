/**
 * Cierre 2026: auditoría exclusivamente de lectura, NO modifica Firestore.
 * Ejecutar desde la raíz de Base_mayorista_web:
 * npx tsx scripts/audit-year-end-reset-2026.ts --credentials <ruta-local>
 */
import { cert, initializeApp, deleteApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { calculateOrderFinancials, money } from '../src/app/core/order-financials';
import { auditOrder, buildProfitAudit, auditPartners, type AuditOrder, type AuditExpense, type AuditWithdrawal } from '../src/app/core/profit-audit';

const PROJECT = 'base-mayorista';
const BUSINESS = 'bm';
const excludedStatuses = new Set(['cancelado', 'cancelled', 'canceled', 'devuelto', 'returned']);
type Row = { id: string; data: Record<string, any> };
const scope = (r: Row) => String(r.data.business_id ?? '').trim().toLowerCase();
const asMoney = (v: unknown) => Math.round(money(v) * 100) / 100;
const sumMoney = (v: number[]) => asMoney(v.reduce((a, b) => a + b, 0));
const qty = (v: unknown) => Math.max(0, Math.trunc(Number(v) || 0));
const countBy = (values: string[]) => values.reduce<Record<string, number>>((acc, v) => {
  acc[v] = (acc[v] || 0) + 1; return acc;
}, {});
const status = (v: unknown) => String(v ?? '(sin estado)');
const inventorySyncOpen = (data: Record<string, any>) => ['pending', 'failed'].includes(String(data.inventory_sync?.status));

async function main() {
  if (process.argv.includes('--apply')) throw new Error('La auditoría no admite --apply.');
  if (process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST está activo; no es producción.');
  const i = process.argv.indexOf('--credentials');
  const path = i >= 0 ? process.argv[i + 1] : process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!path) throw new Error('Indica --credentials <ruta-local> o GOOGLE_APPLICATION_CREDENTIALS.');
  const serviceAccount = JSON.parse(readFileSync(path, 'utf8'));
  if (serviceAccount.project_id !== PROJECT) throw new Error('Proyecto incorrecto; auditoría abortada.');
  const app = initializeApp({ credential: cert(serviceAccount as ServiceAccount), projectId: PROJECT });
  try {
    const db = getFirestore(app);
    // Consulta completa para detectar también documentos legacy sin business_id.
    // No se accede a Storage, ni se crea, actualiza o elimina documento alguno.
    const collections = ['orders', 'customers', 'inventory_items', 'inventory_allocations',
      'supplier_operations', 'shipments', 'order_collection_events', 'finance_expenses',
      'finance_withdrawals', 'finance_ledger_entries', 'finance_periods', 'finance_cuts'];
    const entries = await Promise.all(collections.map(async name => {
      const s = await db.collection(name).get();
      return [name, s.docs.map(d => ({ id: d.id, data: d.data() }))] as const;
    }));
    const rows = Object.fromEntries(entries) as Record<string, Row[]>;
    const bm = (name: string) => rows[name].filter(r => scope(r) === BUSINESS);
    const legacy = (name: string) => rows[name].filter(r => !scope(r));
    const orders = bm('orders');
    const nonterminal = orders.filter(r => !excludedStatuses.has(status(r.data.status).toLowerCase()));
    // No usar el estado pagado como evidencia de dinero. Comprobar importe persistido,
    // cálculo canónico y auditoría de utilidad; si difieren, dejar una excepción.
    const orderIssues = nonterminal.flatMap(r => {
      const d = r.data;
      const f = calculateOrderFinancials(d);
      const audit = auditOrder({ ...d, order_id: r.id } as AuditOrder);
      const reasons: string[] = [];
      if (Math.abs(asMoney(d.totals?.balance_due)) > 0) reasons.push('saldo_guardado_no_cero');
      if (f.balanceDue > 0) reasons.push('saldo_calculado_no_cero');
      if (audit.pending > 0) reasons.push('saldo_auditoria_no_cero');
      if (f.overpaymentAmount > 0 || audit.overpayment > 0 || asMoney(d.totals?.overpayment_amount) > 0)
        reasons.push('excedente_de_pago');
      if (!d.totals || !Number.isFinite(Number(d.totals.paid_amount))) reasons.push('importe_pagado_ausente_o_inválido');
      if (!Array.isArray(d.items) || !d.items.length) reasons.push('pedido_sin_articulos');
      if (audit.incomplete) reasons.push('auditoria_financiera_incompleta');
      return reasons.length ? [{ id: r.id, status: status(d.status), reasons, storedBalance: asMoney(d.totals?.balance_due),
        calculatedBalance: f.balanceDue, auditPending: audit.pending, overpayment: Math.max(f.overpaymentAmount, audit.overpayment) }] : [];
    });
    const credits = bm('customers').filter(r => asMoney(r.data.credit_balance) !== 0)
      .map(r => ({ id: r.id, creditBalance: asMoney(r.data.credit_balance) }));
    const candidates = nonterminal.filter(r =>
      !(r.data.status === 'closed' && r.data.delivery_status === 'delivered'
        && r.data.delivered_at && r.data.customer_payment_status === 'collected'
        && r.data.collection_status === 'paid' && !inventorySyncOpen(r.data)));
    const allocations = bm('inventory_allocations').filter(r => qty(r.data.reserved_qty) > 0);
    const inventory = bm('inventory_items');
    const operations = bm('supplier_operations');
    const openShipments = rows.shipments.filter(r => r.data.status !== 'closed'
      && Array.isArray(r.data.items) && r.data.items.some((it: any) => it.business_id === BUSINESS));
    const unverifiedCollections = bm('order_collection_events').filter(r =>
      ['pending', 'reported', 'unverified'].includes(String(r.data.verification_status ?? '')));
    const audit = buildProfitAudit(
      orders.map(r => ({ ...r.data, order_id: r.id } as AuditOrder)),
      bm('finance_expenses').map(r => ({ ...r.data, expense_id: r.id } as AuditExpense)),
      bm('finance_withdrawals').map(r => ({ ...r.data, withdrawal_id: r.id } as AuditWithdrawal)),
    );
    const summary = {
      mode: 'READ_ONLY', firebaseProject: PROJECT, business: BUSINESS,
      generatedAt: new Date().toISOString(),
      reads: Object.fromEntries(collections.map(n => [n, { all: rows[n].length, bm: bm(n).length, legacyUnscoped: legacy(n).length }])),
      orders: {
        total: orders.length, excludedCancelledReturned: orders.length - nonterminal.length,
        closureCandidates: candidates.length, byStatus: countBy(orders.map(r => status(r.data.status))),
        bySettlement: countBy(nonterminal.map(r => status(r.data.settlement_status))),
        financialExceptions: orderIssues.length,
        recordedBalance: sumMoney(orderIssues.map(r => r.storedBalance)),
        calculatedBalance: sumMoney(orderIssues.map(r => r.calculatedBalance)),
        auditPending: sumMoney(orderIssues.map(r => r.auditPending)),
        openInventorySync: nonterminal.filter(r => inventorySyncOpen(r.data)).length,
        pendingOrUnverifiedCollectionEvents: unverifiedCollections.length,
      },
      customers: { nonzeroCreditBalances: credits.length, totalCredit: sumMoney(credits.map(r => r.creditBalance)) },
      inventory: {
        documents: inventory.length,
        availableUnits: inventory.reduce((t, r) => t + qty(r.data.available_qty ?? r.data.quantity_on_hand), 0),
        reservedUnits: inventory.reduce((t, r) => t + qty(r.data.reserved_qty), 0),
        activeAllocations: allocations.length,
        allocatedReservedUnits: allocations.reduce((t, r) => t + qty(r.data.reserved_qty), 0),
        supplierOperations: operations.length, openShipmentsWithBM: openShipments.length,
      },
      financialBaseline: { totals: audit.totals, months: audit.months.map(({ orders: _, movements: __, ...m }) => m),
        partners: auditPartners(audit.totals) },
      writes: 0,
    };
    const dir = resolve('tmp', 'year-end-reset-2026-' + new Date().toISOString().replace(/[:.]/g, '-'));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(resolve(dir, 'summary.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
    writeFileSync(resolve(dir, 'exceptions-private.json'), JSON.stringify({ orderIssues, credits,
      candidates: candidates.map(r => ({ id: r.id, status: status(r.data.status) })),
      activeAllocations: allocations.map(r => ({ id: r.id, orderId: r.data.order_id, reserved: qty(r.data.reserved_qty) })),
      openShipmentIds: openShipments.map(r => r.id),
      unverifiedCollectionEventIds: unverifiedCollections.map(r => r.id),
      unscopedIds: Object.fromEntries(collections.filter(n => n !== 'shipments').map(n => [n, legacy(n).map(r => r.id)])),
    }, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ ...summary, localReportDirectory: dir }, null, 2));
  } finally { await deleteApp(app); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
