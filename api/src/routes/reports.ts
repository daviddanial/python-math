// The 14 reports of the old system's "Reports" menu, rebuilt on DESTABET's data.
// What each one is for, and how sure we are about the old meaning: docs/REPORTS.md (also returned as `purpose` / `sure`).
// Money received is counted by the day it was recorded (cash basis), in Addis Ababa time.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { pettyCash } from './ops.js';

type ColType = 'text' | 'money' | 'date' | 'int' | 'num' | 'pct';
export interface Col { key: string; label: string; type?: ColType }
export interface Report {
  key: string; title: string; purpose: string; sure: 'high' | 'medium' | 'low'; columns: Col[];
  rows: Record<string, unknown>[]; totals?: Record<string, number>; groupBy?: string;
  summary?: { label: string; value: number; type?: ColType }[]; notes?: string[];
}
interface Ctx { db: Db; companyId: string; from: string; to: string; ownerId?: number }

const ADDIS_DAY = (col: string) => `(${col} AT TIME ZONE 'Africa/Addis_Ababa')::date`;
const r2 = (x: number) => Math.round(x * 100) / 100;
const sum = (rows: Record<string, unknown>[], k: string) => r2(rows.reduce((a, r) => a + (Number(r[k]) || 0), 0));
const totals = (rows: Record<string, unknown>[], keys: string[]) => Object.fromEntries(keys.map((k) => [k, sum(rows, k)]));

export const REPORTS: { key: string; title: string; group: string; purpose: string; sure: Report['sure'] }[] = [
  { key: 'govt-bills', title: 'Government Bill Report', group: 'Utility', sure: 'medium',
    purpose: 'Bills the building itself receives from government offices and utilities (EEU electricity, AAWSA water, land lease, property tax, telecom, waste): what was billed, paid and still due, and how much of the electricity and water was collected back from tenants.' },
  { key: 'tenant-bills', title: 'Tenant Bill Report', group: 'Utility', sure: 'high',
    purpose: 'For each rented unit: the monthly bill amounts set when renting started (service, water, electricity, other), the date bills are paid up to, what was collected in the period and what is owed now.' },
  { key: 'charging', title: 'Charging Report', group: 'Utility', sure: 'low',
    purpose: 'Charges put on tenants outside rent and monthly bills — mostly prepaid electricity meter top-ups ("charge") the office bought for a shop, plus generator, repair, key card and cleaning charges — and whether each was paid back.' },
  { key: 'tenants', title: 'Tenant Report', group: 'Tenants', sure: 'high',
    purpose: 'Every tenant with unit, floor, contract dates, rent, monthly bills, days left on the contract and status.' },
  { key: 'tenants-by-owner', title: 'Tenant Report By Owner', group: 'Tenants', sure: 'medium',
    purpose: 'Units grouped by the person who owns them (malls where shops were sold to separate owners): tenant, rent, rent collected in the period, the management fee kept and the amount to pass to the owner.' },
  { key: 'payments', title: 'Payment Report', group: 'Money in', sure: 'high',
    purpose: 'Every payment received in the period — rent, bills, charges and parking — with method (cash, bank, telebirr …), Transaction ID / FS number and who recorded it. Use it to match the cash box and the bank statement.' },
  { key: 'revenue', title: 'Revenue Report', group: 'Money in', sure: 'high',
    purpose: 'Money received per month by source: rent (without VAT), VAT on rent, bills, charges and parking.' },
  { key: 'expenses', title: 'Expense Report', group: 'Money out', sure: 'high',
    purpose: 'Running costs of the building in the period (cleaning, security, repairs, salaries, fuel …) by category, with VAT, supplier and how it was paid.' },
  { key: 'petty-cash', title: 'Petty Cash Report', group: 'Money out', sure: 'high',
    purpose: 'The petty cash box: balance at the start, money put in, small payments taken out (each with its receipt number) and the balance that should be in the box now.' },
  { key: 'purchases', title: 'Purchase Report', group: 'Money out', sure: 'high',
    purpose: 'Goods bought in the period (furniture, equipment, electrical, plumbing, cleaning supplies …) with supplier, quantity, price, VAT and receipt number.' },
  { key: 'income-statement', title: 'Income Statement', group: 'Money out', sure: 'high',
    purpose: 'Profit for the period: money earned (without VAT) minus money spent (without VAT). Cash basis: what was actually received and paid in the period.' },
  { key: 'maintenance', title: 'Maintenance Report', group: 'Assets', sure: 'high',
    purpose: 'Repairs reported in the period and all still open: where, what, priority, who works on it, days open, cost and who pays.' },
  { key: 'item-assignments', title: 'Item Assignment Report', group: 'Assets', sure: 'high',
    purpose: 'Building items given to tenants, units or staff (keys, furniture, fire extinguishers, tools …): what, how many, to whom, since when and in what condition. Open ones first.' },
  { key: 'returns', title: 'Return Report', group: 'Assets', sure: 'medium',
    purpose: 'Items that came back in the period: from whom, how many of how many, condition on return, and what is missing or damaged.' },
];

const AUTH_LABEL: Record<string, string> = { electricity: 'Electricity (EEU)', water: 'Water (AAWSA)', land_lease: 'Land lease', property_tax: 'Property tax', telecom: 'Telecom', waste: 'Waste', other: 'Other' };

async function build(key: string, c: Ctx): Promise<Omit<Report, 'key' | 'title' | 'purpose' | 'sure'>> {
  const { db, companyId: cid, from, to } = c;
  switch (key) {
    case 'govt-bills': {
      const rows = (await db.query(
        `SELECT g.authority, g.account_no AS "accountNo", g.period_from AS "periodFrom", g.period_to AS "periodTo", g.amount, g.due_on AS "dueOn",
                g.paid_on AS "paidOn", CASE WHEN g.paid_on IS NOT NULL THEN 'paid' WHEN g.due_on < CURRENT_DATE THEN 'overdue' ELSE 'unpaid' END AS status, g.reference
           FROM govt_bill g WHERE g.company_id = $1 AND g.voided_at IS NULL AND g.period_to >= $2 AND g.period_from <= $3
          ORDER BY g.authority, g.period_from`, [cid, from, to])).rows.map((r) => ({ ...r, authority: AUTH_LABEL[r.authority] ?? r.authority }));
      const paid = r2(rows.filter((r) => r.status === 'paid').reduce((a, r) => a + Number(r.amount), 0));
      const billed = sum(rows, 'amount');
      const util = (await db.query(
        `SELECT bp.bill_type AS type, COALESCE(sum(bp.amount_paid), 0) AS amt FROM bill_payment bp JOIN lease l ON l.id = bp.lease_id JOIN tenant t ON t.id = l.tenant_id
          WHERE t.company_id = $1 AND bp.voided_at IS NULL AND bp.bill_type IN ('electricity','water') AND ${ADDIS_DAY('bp.created_at')} BETWEEN $2 AND $3
          GROUP BY bp.bill_type`, [cid, from, to])).rows;
      const back = (t: string) => Number(util.find((u) => u.type === t)?.amt ?? 0);
      const govt = (a: string) => r2(rows.filter((r) => r.authority === AUTH_LABEL[a]).reduce((s, r) => s + Number(r.amount), 0));
      return {
        columns: [{ key: 'authority', label: 'Office' }, { key: 'accountNo', label: 'Account / meter no.' }, { key: 'periodFrom', label: 'From', type: 'date' },
          { key: 'periodTo', label: 'To', type: 'date' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'dueOn', label: 'Due', type: 'date' },
          { key: 'paidOn', label: 'Paid on', type: 'date' }, { key: 'status', label: 'Status' }, { key: 'reference', label: 'Reference' }],
        rows, totals: { amount: billed }, groupBy: 'authority',
        summary: [{ label: 'Billed', value: billed, type: 'money' }, { label: 'Paid', value: paid, type: 'money' }, { label: 'Still to pay', value: r2(billed - paid), type: 'money' },
          { label: 'Electricity collected back from tenants', value: back('electricity'), type: 'money' }, { label: 'Electricity bills', value: govt('electricity'), type: 'money' },
          { label: 'Water collected back from tenants', value: back('water'), type: 'money' }, { label: 'Water bills', value: govt('water'), type: 'money' }],
      };
    }
    case 'tenant-bills': {
      const rows = (await db.query(
        `SELECT t.full_name AS tenant, u.unit_number AS unit,
                (SELECT monthly FROM lease_bill_amount b WHERE b.lease_id = l.id AND b.bill_type = 'service') AS service,
                (SELECT monthly FROM lease_bill_amount b WHERE b.lease_id = l.id AND b.bill_type = 'water') AS water,
                (SELECT monthly FROM lease_bill_amount b WHERE b.lease_id = l.id AND b.bill_type = 'electricity') AS electricity,
                (SELECT monthly FROM lease_bill_amount b WHERE b.lease_id = l.id AND b.bill_type = 'other') AS other,
                l.bill_amount AS "monthlyTotal", l.bill_paid_through AS "paidThrough", (l.bill_paid_through - CURRENT_DATE) AS days,
                (SELECT COALESCE(sum(bp.amount_paid), 0) FROM bill_payment bp WHERE bp.lease_id = l.id AND bp.voided_at IS NULL
                    AND ${ADDIS_DAY('bp.created_at')} BETWEEN $2 AND $3) AS collected,
                CASE WHEN l.bill_amount IS NULL THEN NULL
                     ELSE round(l.bill_amount * GREATEST(0, CURRENT_DATE - COALESCE(l.bill_paid_through, l.start_date - 1)) / 30.0, 2) END AS owed
           FROM lease_balance l JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
          WHERE t.company_id = $1 AND l.status = 'active' AND t.deleted_at IS NULL ORDER BY u.unit_number`, [cid, from, to])).rows;
      const notSet = rows.filter((r) => r.monthlyTotal === null).length;
      return {
        columns: [{ key: 'tenant', label: 'Tenant' }, { key: 'unit', label: 'Unit' }, { key: 'service', label: 'Service / mo', type: 'money' },
          { key: 'water', label: 'Water / mo', type: 'money' }, { key: 'electricity', label: 'Electricity / mo', type: 'money' }, { key: 'other', label: 'Other / mo', type: 'money' },
          { key: 'monthlyTotal', label: 'Total / mo', type: 'money' }, { key: 'paidThrough', label: 'Paid up to', type: 'date' }, { key: 'days', label: 'Days left', type: 'int' },
          { key: 'collected', label: 'Collected in period', type: 'money' }, { key: 'owed', label: 'Owed now (approx.)', type: 'money' }],
        rows, totals: totals(rows, ['service', 'water', 'electricity', 'other', 'monthlyTotal', 'collected', 'owed']),
        notes: [
          ...(notSet ? [`${notSet} unit(s) have no bill amount yet ("Please Fill"): set it under the tenant's ⋯ → Bill amounts.`] : []),
          '"Owed now" = days since the paid-up-to date × the monthly total ÷ 30.'],
      };
    }
    case 'charging': {
      const rows = (await db.query(
        `SELECT c.charged_on AS "chargedOn", t.full_name AS tenant, u.unit_number AS unit, c.kind, c.meter_no AS "meterNo", c.kwh, c.token, c.amount,
                c.paid_on AS "paidOn", CASE WHEN c.paid_on IS NULL THEN c.amount ELSE 0 END AS outstanding, c.description
           FROM tenant_charge c JOIN lease l ON l.id = c.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
          WHERE c.company_id = $1 AND c.voided_at IS NULL AND (c.charged_on BETWEEN $2 AND $3 OR c.paid_on IS NULL)
          ORDER BY c.charged_on, t.full_name`, [cid, from, to])).rows
        .map((r) => ({ ...r, kind: String(r.kind).replace('meter_topup', 'meter top-up').replace('_', ' ') }));
      return {
        columns: [{ key: 'chargedOn', label: 'Date', type: 'date' }, { key: 'tenant', label: 'Tenant' }, { key: 'unit', label: 'Unit' }, { key: 'kind', label: 'What' },
          { key: 'meterNo', label: 'Meter no.' }, { key: 'kwh', label: 'kWh', type: 'num' }, { key: 'token', label: 'Token / ref' }, { key: 'amount', label: 'Amount', type: 'money' },
          { key: 'paidOn', label: 'Paid back on', type: 'date' }, { key: 'outstanding', label: 'Still owed', type: 'money' }],
        rows, totals: totals(rows, ['kwh', 'amount', 'outstanding']),
        notes: ['Unpaid charges from before the period are listed too, so nothing owed is hidden.'],
      };
    }
    case 'tenants': {
      const rows = (await db.query(
        `SELECT t.full_name AS tenant, t.phone, t.tin, u.unit_number AS unit, f.name AS floor, l.start_date AS "start", l.end_date AS "end",
                l.rent_gross AS rent, l.bill_amount AS bills, (l.end_date - CURRENT_DATE) AS "contractDays", t.status,
                (SELECT count(*)::int FROM document d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL) AS documents
           FROM tenant t LEFT JOIN lease l ON l.tenant_id = t.id AND l.status = 'active' LEFT JOIN unit u ON u.id = l.unit_id LEFT JOIN floor f ON f.id = u.floor_id
          WHERE t.company_id = $1 AND t.deleted_at IS NULL ORDER BY t.full_name, u.unit_number`, [cid])).rows;
      return {
        columns: [{ key: 'tenant', label: 'Tenant' }, { key: 'phone', label: 'Phone' }, { key: 'tin', label: 'TIN' }, { key: 'unit', label: 'Unit' }, { key: 'floor', label: 'Floor' },
          { key: 'start', label: 'Start', type: 'date' }, { key: 'end', label: 'End', type: 'date' }, { key: 'rent', label: 'Rent / mo (incl. VAT)', type: 'money' },
          { key: 'bills', label: 'Bills / mo', type: 'money' }, { key: 'contractDays', label: 'Contract days left', type: 'int' }, { key: 'status', label: 'Status' },
          { key: 'documents', label: 'Documents', type: 'int' }],
        rows, totals: totals(rows, ['rent', 'bills']),
        summary: [{ label: 'Tenants', value: new Set(rows.map((r) => r.tenant)).size, type: 'int' }, { label: 'Rented units', value: rows.filter((r) => r.unit).length, type: 'int' }],
      };
    }
    case 'tenants-by-owner': {
      const rows = (await db.query(
        `SELECT COALESCE(o.full_name, 'The building company') AS owner, COALESCE(o.fee_percent, 0) AS "feePercent", u.unit_number AS unit,
                t.full_name AS tenant, l.rent_gross AS rent,
                COALESCE((SELECT sum(rp.amount_paid) FROM rent_payment rp JOIN lease l2 ON l2.id = rp.lease_id
                           WHERE l2.unit_id = u.id AND rp.voided_at IS NULL AND ${ADDIS_DAY('rp.created_at')} BETWEEN $2 AND $3), 0) AS collected
           FROM unit u JOIN building b ON b.id = u.building_id LEFT JOIN owner o ON o.id = u.owner_id AND o.deleted_at IS NULL
           LEFT JOIN lease l ON l.unit_id = u.id AND l.status = 'active' LEFT JOIN tenant t ON t.id = l.tenant_id
          WHERE b.company_id = $1 AND u.deleted_at IS NULL AND ($4::bigint IS NULL OR o.id = $4)
          ORDER BY (o.id IS NULL), owner, u.unit_number`, [cid, from, to, c.ownerId ?? null])).rows
        .map((r) => { const fee = r2(Number(r.collected) * Number(r.feePercent) / 100); return { ...r, fee, toOwner: r2(Number(r.collected) - fee) }; });
      return {
        columns: [{ key: 'owner', label: 'Owner' }, { key: 'unit', label: 'Unit' }, { key: 'tenant', label: 'Tenant' }, { key: 'rent', label: 'Rent / mo', type: 'money' },
          { key: 'collected', label: 'Rent collected', type: 'money' }, { key: 'feePercent', label: 'Fee %', type: 'pct' }, { key: 'fee', label: 'Management fee', type: 'money' },
          { key: 'toOwner', label: 'To the owner', type: 'money' }],
        rows, totals: totals(rows, ['rent', 'collected', 'fee', 'toOwner']), groupBy: 'owner',
        notes: ['Units with no owner set belong to the building company. Set owners under Units → Owners.'],
      };
    }
    case 'payments': {
      const rows = (await db.query(
        `SELECT * FROM (
           SELECT ${ADDIS_DAY('rp.created_at')} AS day, 'Rent' AS what, t.full_name AS payer, u.unit_number AS unit,
                  rp.period_from::text || ' → ' || rp.period_to::text AS period, rp.method::text AS method, rp.transaction_id AS "transactionId",
                  rp.fs_number AS "fsNumber", rp.amount_paid AS amount, us.full_name AS "recordedBy", rp.created_at AS at
             FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
             LEFT JOIN app_user us ON us.id = rp.created_by WHERE t.company_id = $1 AND rp.voided_at IS NULL
           UNION ALL
           SELECT ${ADDIS_DAY('bp.created_at')}, 'Bill: ' || bp.bill_type, t.full_name, u.unit_number, bp.period_from::text || ' → ' || bp.period_to::text,
                  bp.method::text, bp.transaction_id, bp.fs_number, bp.amount_paid, us.full_name, bp.created_at
             FROM bill_payment bp JOIN lease l ON l.id = bp.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
             LEFT JOIN app_user us ON us.id = bp.created_by WHERE t.company_id = $1 AND bp.voided_at IS NULL
           UNION ALL
           SELECT c.paid_on, 'Charge: ' || replace(c.kind, '_', ' '), t.full_name, u.unit_number, c.charged_on::text, c.method::text, c.transaction_id, NULL,
                  c.amount, us.full_name, c.created_at
             FROM tenant_charge c JOIN lease l ON l.id = c.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
             LEFT JOIN app_user us ON us.id = c.created_by WHERE c.company_id = $1 AND c.voided_at IS NULL AND c.paid_on IS NOT NULL
           UNION ALL
           SELECT ${ADDIS_DAY('p.time_out')}, 'Parking', p.plate, NULL, NULL, COALESCE(p.payment_method::text, 'cash'), p.payment_ref, NULL, p.fee,
                  us.full_name, p.time_out
             FROM parking_session p LEFT JOIN app_user us ON us.id = p.created_by
            WHERE p.company_id = $1 AND p.status = 'exited' AND p.fee > 0
         ) x WHERE day BETWEEN $2 AND $3 ORDER BY day, at`, [cid, from, to])).rows.map(({ at: _at, ...r }) => r);
      const byMethod = new Map<string, number>();
      for (const r of rows) byMethod.set(String(r.method), r2((byMethod.get(String(r.method)) ?? 0) + Number(r.amount)));
      return {
        columns: [{ key: 'day', label: 'Date', type: 'date' }, { key: 'what', label: 'For' }, { key: 'payer', label: 'Tenant / plate' }, { key: 'unit', label: 'Unit' },
          { key: 'period', label: 'Period' }, { key: 'method', label: 'Method' }, { key: 'transactionId', label: 'Transaction ID' }, { key: 'fsNumber', label: 'FS no.' },
          { key: 'amount', label: 'Amount', type: 'money' }, { key: 'recordedBy', label: 'Recorded by' }],
        rows, totals: totals(rows, ['amount']),
        summary: [...byMethod].map(([m, v]) => ({ label: m.replace(/_/g, ' '), value: v, type: 'money' as const })),
      };
    }
    case 'revenue': {
      const rows = (await db.query(
        `WITH m AS (
           SELECT date_trunc('month', ${ADDIS_DAY('rp.created_at')})::date AS month, rp.amount_paid AS gross, round(rp.amount_paid / (1 + rp.vat_rate), 2) AS net,
                  0::numeric AS bills, 0::numeric AS charges, 0::numeric AS parking
             FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id JOIN tenant t ON t.id = l.tenant_id
            WHERE t.company_id = $1 AND rp.voided_at IS NULL AND ${ADDIS_DAY('rp.created_at')} BETWEEN $2 AND $3
           UNION ALL
           SELECT date_trunc('month', ${ADDIS_DAY('bp.created_at')})::date, 0, 0, bp.amount_paid, 0, 0
             FROM bill_payment bp JOIN lease l ON l.id = bp.lease_id JOIN tenant t ON t.id = l.tenant_id
            WHERE t.company_id = $1 AND bp.voided_at IS NULL AND ${ADDIS_DAY('bp.created_at')} BETWEEN $2 AND $3
           UNION ALL
           SELECT date_trunc('month', c.paid_on)::date, 0, 0, 0, c.amount, 0 FROM tenant_charge c
            WHERE c.company_id = $1 AND c.voided_at IS NULL AND c.paid_on BETWEEN $2 AND $3
           UNION ALL
           SELECT date_trunc('month', ${ADDIS_DAY('p.time_out')})::date, 0, 0, 0, 0, p.fee FROM parking_session p
            WHERE p.company_id = $1 AND p.status = 'exited' AND p.fee > 0 AND ${ADDIS_DAY('p.time_out')} BETWEEN $2 AND $3)
         SELECT to_char(month, 'YYYY-MM') AS month, sum(net) AS "rentNet", sum(gross - net) AS "rentVat", sum(bills) AS bills, sum(charges) AS charges,
                sum(parking) AS parking, sum(gross + bills + charges + parking) AS total
           FROM m GROUP BY month ORDER BY month`, [cid, from, to])).rows;
      const pen = Number((await db.query(
        `SELECT COALESCE(sum(COALESCE(p.negotiated_amount, p.amount)), 0) AS s FROM penalty p JOIN lease l ON l.id = p.lease_id JOIN tenant t ON t.id = l.tenant_id
          WHERE t.company_id = $1 AND p.status = 'paid' AND ${ADDIS_DAY('p.decided_at')} BETWEEN $2 AND $3`, [cid, from, to])).rows[0].s);
      return {
        columns: [{ key: 'month', label: 'Month (Gregorian)' }, { key: 'rentNet', label: 'Rent without VAT', type: 'money' }, { key: 'rentVat', label: 'VAT on rent', type: 'money' },
          { key: 'bills', label: 'Bills', type: 'money' }, { key: 'charges', label: 'Charges', type: 'money' }, { key: 'parking', label: 'Parking', type: 'money' },
          { key: 'total', label: 'Total received', type: 'money' }],
        rows, totals: totals(rows, ['rentNet', 'rentVat', 'bills', 'charges', 'parking', 'total']),
        notes: [`VAT on rent is collected for the government (ERCA/MoR); it is not the building's money.`,
          ...(pen ? [`Punishments marked "paid" in the period: ETB ${pen.toFixed(2)} — not in the total, because they have no payment record of their own.`] : [])],
      };
    }
    case 'expenses': {
      const rows = (await db.query(
        `SELECT e.spent_on AS "spentOn", e.category, e.description, s.name AS supplier, u.unit_number AS unit, e.paid_from AS "paidFrom", e.method::text AS method,
                e.reference, e.amount - e.vat AS net, e.vat, e.amount
           FROM expense e LEFT JOIN supplier s ON s.id = e.supplier_id LEFT JOIN unit u ON u.id = e.unit_id
          WHERE e.company_id = $1 AND e.voided_at IS NULL AND e.spent_on BETWEEN $2 AND $3 ORDER BY e.category, e.spent_on`, [cid, from, to])).rows
        .map((r) => ({ ...r, paidFrom: String(r.paidFrom).replace('_', ' ') }));
      const byCat = new Map<string, number>();
      for (const r of rows) byCat.set(String(r.category), r2((byCat.get(String(r.category)) ?? 0) + Number(r.amount)));
      return {
        columns: [{ key: 'spentOn', label: 'Date', type: 'date' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'What' }, { key: 'supplier', label: 'Paid to' },
          { key: 'unit', label: 'Unit' }, { key: 'paidFrom', label: 'Paid from' }, { key: 'reference', label: 'Receipt / ref' }, { key: 'net', label: 'Without VAT', type: 'money' },
          { key: 'vat', label: 'VAT', type: 'money' }, { key: 'amount', label: 'Paid', type: 'money' }],
        rows, totals: totals(rows, ['net', 'vat', 'amount']), groupBy: 'category',
        summary: [...byCat].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k.replace('_', ' & '), value: v, type: 'money' as const })),
      };
    }
    case 'petty-cash': {
      const p = await pettyCash(db, cid, from, to);
      return {
        columns: [{ key: 'on', label: 'Date', type: 'date' }, { key: 'kind', label: 'Type' }, { key: 'description', label: 'What' }, { key: 'reference', label: 'Receipt / ref' },
          { key: 'in', label: 'In', type: 'money' }, { key: 'out', label: 'Out', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' }],
        rows: p.entries.map((e) => ({ ...e, kind: String(e.kind).replace('_', '-') })), totals: { in: p.totalIn, out: p.totalOut },
        summary: [{ label: 'Opening balance', value: p.opening, type: 'money' }, { label: 'Put in', value: p.totalIn, type: 'money' },
          { label: 'Taken out', value: p.totalOut, type: 'money' }, { label: 'Should be in the box', value: p.closing, type: 'money' }],
        notes: ['Count the box: if the cash differs from "Should be in the box", a receipt is missing.'],
      };
    }
    case 'purchases': {
      const rows = (await db.query(
        `SELECT p.purchased_on AS "purchasedOn", s.name AS supplier, p.item_name AS item, p.category, p.quantity, p.unit_price AS "unitPrice", p.vat, p.total,
                p.paid_from AS "paidFrom", p.reference, (p.item_id IS NOT NULL) AS "inRegister"
           FROM purchase p LEFT JOIN supplier s ON s.id = p.supplier_id
          WHERE p.company_id = $1 AND p.voided_at IS NULL AND p.purchased_on BETWEEN $2 AND $3 ORDER BY p.purchased_on`, [cid, from, to])).rows
        .map((r) => ({ ...r, paidFrom: String(r.paidFrom).replace('_', ' '), inRegister: r.inRegister ? 'yes' : '' }));
      return {
        columns: [{ key: 'purchasedOn', label: 'Date', type: 'date' }, { key: 'supplier', label: 'Supplier' }, { key: 'item', label: 'Item' }, { key: 'category', label: 'Category' },
          { key: 'quantity', label: 'Qty', type: 'num' }, { key: 'unitPrice', label: 'Unit price', type: 'money' }, { key: 'vat', label: 'VAT', type: 'money' },
          { key: 'total', label: 'Total', type: 'money' }, { key: 'paidFrom', label: 'Paid from' }, { key: 'reference', label: 'Receipt / ref' },
          { key: 'inRegister', label: 'In item register' }],
        rows, totals: totals(rows, ['vat', 'total']),
      };
    }
    case 'income-statement': {
      const q1 = async (sql: string) => Number((await db.query(sql, [cid, from, to])).rows[0].s);
      const rentNet = await q1(`SELECT COALESCE(sum(round(rp.amount_paid / (1 + rp.vat_rate), 2)), 0) AS s FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id
        JOIN tenant t ON t.id = l.tenant_id WHERE t.company_id = $1 AND rp.voided_at IS NULL AND ${ADDIS_DAY('rp.created_at')} BETWEEN $2 AND $3`);
      const rentGross = await q1(`SELECT COALESCE(sum(rp.amount_paid), 0) AS s FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id
        JOIN tenant t ON t.id = l.tenant_id WHERE t.company_id = $1 AND rp.voided_at IS NULL AND ${ADDIS_DAY('rp.created_at')} BETWEEN $2 AND $3`);
      const bills = await q1(`SELECT COALESCE(sum(bp.amount_paid), 0) AS s FROM bill_payment bp JOIN lease l ON l.id = bp.lease_id
        JOIN tenant t ON t.id = l.tenant_id WHERE t.company_id = $1 AND bp.voided_at IS NULL AND ${ADDIS_DAY('bp.created_at')} BETWEEN $2 AND $3`);
      const charges = await q1(`SELECT COALESCE(sum(amount), 0) AS s FROM tenant_charge WHERE company_id = $1 AND voided_at IS NULL AND paid_on BETWEEN $2 AND $3`);
      const parking = await q1(`SELECT COALESCE(sum(fee), 0) AS s FROM parking_session WHERE company_id = $1 AND status = 'exited' AND fee > 0
        AND ${ADDIS_DAY('time_out')} BETWEEN $2 AND $3`);
      const exp = (await db.query(`SELECT category, sum(amount - vat) AS net, sum(vat) AS vat FROM expense WHERE company_id = $1 AND voided_at IS NULL
        AND spent_on BETWEEN $2 AND $3 GROUP BY category ORDER BY sum(amount - vat) DESC`, [cid, from, to])).rows;
      const govt = (await db.query(`SELECT authority, sum(amount) AS s FROM govt_bill WHERE company_id = $1 AND voided_at IS NULL AND paid_on BETWEEN $2 AND $3
        GROUP BY authority ORDER BY sum(amount) DESC`, [cid, from, to])).rows;
      const purch = (await db.query(`SELECT COALESCE(sum(total - vat), 0) AS net, COALESCE(sum(vat), 0) AS vat FROM purchase WHERE company_id = $1 AND voided_at IS NULL
        AND purchased_on BETWEEN $2 AND $3`, [cid, from, to])).rows[0];
      const topups = await q1(`SELECT COALESCE(sum(amount), 0) AS s FROM tenant_charge WHERE company_id = $1 AND voided_at IS NULL AND kind = 'meter_topup'
        AND charged_on BETWEEN $2 AND $3`);
      const income = r2(rentNet + bills + charges + parking);
      const expLines = [
        ...exp.map((e) => ({ line: `Expenses: ${String(e.category).replace('_', ' & ')}`, amount: r2(Number(e.net)) })),
        ...govt.map((g) => ({ line: `Government bill: ${AUTH_LABEL[g.authority] ?? g.authority}`, amount: r2(Number(g.s)) })),
        { line: 'Purchases (without VAT)', amount: r2(Number(purch.net)) },
        { line: 'Prepaid meter top-ups bought for tenants', amount: r2(topups) },
      ].filter((x) => x.amount !== 0);
      const spent = r2(expLines.reduce((a, x) => a + x.amount, 0));
      const vatOut = r2(rentGross - rentNet);
      const vatIn = r2(exp.reduce((a, e) => a + Number(e.vat), 0) + Number(purch.vat));
      const rows = [
        { kind: 'head', line: 'Income' },
        { kind: 'line', line: 'Rent (without VAT)', amount: r2(rentNet) },
        { kind: 'line', line: 'Bills collected from tenants', amount: r2(bills) },
        { kind: 'line', line: 'Charges paid back by tenants', amount: r2(charges) },
        { kind: 'line', line: 'Parking', amount: r2(parking) },
        { kind: 'total', line: 'Total income', amount: income },
        { kind: 'head', line: 'Expenses' },
        ...expLines.map((x) => ({ kind: 'line', ...x })),
        { kind: 'total', line: 'Total expenses', amount: spent },
        { kind: 'result', line: income - spent >= 0 ? 'Net profit' : 'Net loss', amount: r2(income - spent) },
      ];
      return {
        columns: [{ key: 'line', label: 'Line' }, { key: 'amount', label: 'ETB', type: 'money' }], rows,
        summary: [{ label: 'Income', value: income, type: 'money' }, { label: 'Expenses', value: spent, type: 'money' }, { label: 'Net', value: r2(income - spent), type: 'money' },
          { label: 'VAT collected on rent', value: vatOut, type: 'money' }, { label: 'VAT paid on costs', value: vatIn, type: 'money' },
          { label: 'VAT to declare (approx.)', value: r2(vatOut - vatIn), type: 'money' }],
        notes: ['Cash basis: money received and paid in the period. Equipment bought is counted when paid, not spread over its life — ask your accountant if you need depreciation.',
          'VAT is left out of income and expenses; the VAT lines are a guide for the monthly VAT return, not a filing.'],
      };
    }
    case 'maintenance': {
      const rows = (await db.query(
        `SELECT m.reported_on AS "reportedOn", COALESCE(u.unit_number, m.area) AS place, m.title, m.priority, m.status, m.assigned_to AS "assignedTo",
                m.done_on AS "doneOn", (COALESCE(m.done_on, CURRENT_DATE) - m.reported_on) AS "daysOpen", m.cost,
                CASE WHEN m.charge_id IS NOT NULL THEN 'tenant' WHEN m.expense_id IS NOT NULL THEN 'building' ELSE '' END AS "paidBy"
           FROM maintenance m LEFT JOIN unit u ON u.id = m.unit_id
          WHERE m.company_id = $1 AND (m.reported_on BETWEEN $2 AND $3 OR m.status IN ('open','in_progress'))
          ORDER BY (m.status IN ('open','in_progress')) DESC, m.reported_on`, [cid, from, to])).rows
        .map((r) => ({ ...r, status: String(r.status).replace('_', ' ') }));
      const open = rows.filter((r) => r.status === 'open' || r.status === 'in progress').length;
      return {
        columns: [{ key: 'reportedOn', label: 'Reported', type: 'date' }, { key: 'place', label: 'Where' }, { key: 'title', label: 'Problem' }, { key: 'priority', label: 'Priority' },
          { key: 'status', label: 'Status' }, { key: 'assignedTo', label: 'Who' }, { key: 'doneOn', label: 'Done', type: 'date' }, { key: 'daysOpen', label: 'Days', type: 'int' },
          { key: 'cost', label: 'Cost', type: 'money' }, { key: 'paidBy', label: 'Paid by' }],
        rows, totals: totals(rows, ['cost']),
        summary: [{ label: 'Still open', value: open, type: 'int' }, { label: 'Finished', value: rows.filter((r) => r.status === 'done').length, type: 'int' },
          { label: 'Cost', value: sum(rows, 'cost'), type: 'money' }],
      };
    }
    case 'item-assignments': {
      const rows = (await db.query(
        `SELECT i.name AS item, i.code, a.quantity, COALESCE(t.full_name, a.staff_name, 'Unit ' || u.unit_number) AS "givenTo", u.unit_number AS unit,
                a.assigned_on AS "assignedOn", a.condition_out AS "conditionOut", CASE WHEN a.returned_on IS NULL THEN 'out' ELSE 'returned' END AS status,
                a.returned_on AS "returnedOn", (COALESCE(a.returned_on, CURRENT_DATE) - a.assigned_on) AS days, a.note
           FROM item_assignment a JOIN item i ON i.id = a.item_id LEFT JOIN tenant t ON t.id = a.tenant_id LEFT JOIN unit u ON u.id = a.unit_id
          WHERE i.company_id = $1 AND (a.returned_on IS NULL OR a.assigned_on BETWEEN $2 AND $3)
          ORDER BY (a.returned_on IS NULL) DESC, a.assigned_on`, [cid, from, to])).rows;
      return {
        columns: [{ key: 'item', label: 'Item' }, { key: 'code', label: 'Tag no.' }, { key: 'quantity', label: 'Qty', type: 'int' }, { key: 'givenTo', label: 'Given to' },
          { key: 'unit', label: 'Unit' }, { key: 'assignedOn', label: 'Since', type: 'date' }, { key: 'conditionOut', label: 'Condition given' }, { key: 'status', label: 'Status' },
          { key: 'returnedOn', label: 'Returned', type: 'date' }, { key: 'days', label: 'Days', type: 'int' }, { key: 'note', label: 'Note' }],
        rows, totals: totals(rows, ['quantity']),
        summary: [{ label: 'Out now', value: rows.filter((r) => r.status === 'out').reduce((a, r) => a + Number(r.quantity), 0), type: 'int' }],
        notes: ['All items still out are listed, whatever the period; returned ones only if given in the period.'],
      };
    }
    case 'returns': {
      const rows = (await db.query(
        `SELECT a.returned_on AS "returnedOn", i.name AS item, i.code, COALESCE(t.full_name, a.staff_name, 'Unit ' || u.unit_number) AS "from",
                a.assigned_on AS "assignedOn", a.quantity AS given, a.return_qty AS returned, a.quantity - a.return_qty AS missing,
                a.condition_out AS "conditionOut", a.condition_in AS "conditionIn", a.return_note AS note
           FROM item_assignment a JOIN item i ON i.id = a.item_id LEFT JOIN tenant t ON t.id = a.tenant_id LEFT JOIN unit u ON u.id = a.unit_id
          WHERE i.company_id = $1 AND a.returned_on BETWEEN $2 AND $3 ORDER BY a.returned_on`, [cid, from, to])).rows;
      return {
        columns: [{ key: 'returnedOn', label: 'Returned', type: 'date' }, { key: 'item', label: 'Item' }, { key: 'code', label: 'Tag no.' }, { key: 'from', label: 'From' },
          { key: 'assignedOn', label: 'Given on', type: 'date' }, { key: 'given', label: 'Given', type: 'int' }, { key: 'returned', label: 'Back', type: 'int' },
          { key: 'missing', label: 'Missing', type: 'int' }, { key: 'conditionOut', label: 'Condition given' }, { key: 'conditionIn', label: 'Condition back' },
          { key: 'note', label: 'Note' }],
        rows, totals: totals(rows, ['given', 'returned', 'missing']),
        summary: [{ label: 'Damaged', value: rows.filter((r) => r.conditionIn === 'damaged').length, type: 'int' },
          { label: 'Missing items', value: sum(rows, 'missing'), type: 'int' }],
      };
    }
    default: throw new HttpError(404, 'not_found', 'No such report');
  }
}

export async function runReport(key: string, c: Ctx): Promise<Report> {
  const meta = REPORTS.find((r) => r.key === key);
  if (!meta) throw new HttpError(404, 'not_found', 'No such report');
  return { key, title: meta.title, purpose: meta.purpose, sure: meta.sure, ...(await build(key, c)) };
}

export function reportRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/reports', { preHandler: allow(ROLES.moneyView) }, async () => REPORTS);
  app.get('/api/v1/reports/:key', { preHandler: allow(ROLES.moneyView) }, async (req) => {
    const { key } = z.object({ key: z.string().regex(/^[a-z-]{3,30}$/) }).parse(req.params);
    const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const q = z.object({ from: iso.optional(), to: iso.optional(), ownerId: z.coerce.number().int().optional() }).parse(req.query);
    const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    const to = q.to ?? today;
    const from = q.from ?? `${to.slice(0, 7)}-01`;
    if (to < from) throw new HttpError(400, 'validation', '"To" is before "From"');
    const r = await runReport(key, { db, companyId: req.user.companyId, from, to, ownerId: q.ownerId });
    return { ...r, from, to };
  });
}
