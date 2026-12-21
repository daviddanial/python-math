import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db } from '../db.js';
import { HttpError } from '../errors.js';
import { isoToEth } from '../lib/ethcal.js';
import { LATE_PAYMENTS_SQL, LEASE_VIEW_SQL, REPEAT_LATE_THRESHOLD } from './tenants.js';

/*
 * SMS rent reminders.
 *   before  – N days before the rent due date (friendly)
 *   due     – on the due date
 *   overdue – the day after, then every `overdue_every` days while unpaid
 *   repeat  – only if warn_repeat is on: instead of "before" for tenants who paid late REPEAT_LATE_THRESHOLD+ times in 12 months
 * Sending: SMS_PROVIDER=none (default) keeps messages queued for CSV export → upload to Ethio Telecom's
 * group/bulk SMS service; "afromessage" or "http" sends through an Ethiopian SMS gateway API. Keys only in env vars.
 */

export type SmsKind = 'before' | 'due' | 'overdue' | 'repeat' | 'test';
export interface SmsSettings {
  enabled: boolean; daysBefore: number; sendHour: number; overdueEvery: number; warnRepeat: boolean;
  tplBefore: string; tplDue: string; tplOverdue: string; tplRepeat: string;
}
// Amharic + English (owner's pick). Amharic SMS carry 70 characters each: these are 3–4 SMS. Have a native speaker check the wording.
export const DEFAULT_SMS: SmsSettings = {
  enabled: false, daysBefore: 3, sendHour: 9, overdueEvery: 7, warnRepeat: false,
  tplBefore: 'ውድ {name}፣ የሱቅ {unit} ኪራይ ብር {amount} እስከ {due_et} ይከፈላል። እናመሰግናለን። / Dear {name}, rent for unit {unit} (ETB {amount}) is due on {due_gc}. {company} {phone}',
  tplDue: 'ውድ {name}፣ የሱቅ {unit} ኪራይ ብር {amount} ዛሬ {due_et} ይከፈላል። / Dear {name}, rent for unit {unit} (ETB {amount}) is due TODAY. {company} {phone}',
  tplOverdue: 'ውድ {name}፣ የሱቅ {unit} ኪራይ ብር {amount} {days} ቀን ዘግይቷል፤ እባክዎ ዛሬ ይክፈሉ። / Dear {name}, rent for unit {unit} (ETB {amount}) is {days} days late. Please pay today. {company} {phone}',
  tplRepeat: 'ማሳሰቢያ {name}፦ ኪራይ በዚህ ዓመት {late} ጊዜ ዘግይቷል። ብር {amount} እስከ {due_et} ይከፈል። / WARNING {name}: rent was paid late {late} times this year. ETB {amount} is due {due_gc}. {company} {phone}',
};

/** 09XXXXXXXX / 07XXXXXXXX / +2519… / 2519… → +2519XXXXXXXX; anything else → null. */
export function normalizePhone(p: string): string | null {
  const s = p.replace(/[\s-]/g, '');
  const m = s.match(/^(?:\+?251|0)([79][0-9]{8})$/);
  return m ? `+251${m[1]}` : null;
}

export function fillTemplate(tpl: string, v: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (all, k) => (k in v ? String(v[k]) : all)).replace(/\s+/g, ' ').trim().slice(0, 480);
}

/** "26 Dec 2026 (17 ታኅሣሥ 2019)" */
export function dueLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const g = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `${g} (${isoToEth(iso).label})`;
}

export interface ReminderLease { leaseId: number; tenantId: number; fullName: string; phone: string; unitNumber: string; rent: number; rentDays: number | null }
export interface PlannedSms { kind: SmsKind; tenantId: number; leaseIds: number[]; phone: string; body: string; dedupeKey: string; dueDate: string }

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Pure: which reminders are due today. Leases of one tenant with the same kind and due date become one SMS. */
export function planReminders(leases: ReminderLease[], late12m: Map<number, number>, s: SmsSettings, todayIso: string,
  company: { name: string; phone: string }): PlannedSms[] {
  const groups = new Map<string, { kind: SmsKind; l: ReminderLease[]; due: string; days: number }>();
  for (const l of leases) {
    if (l.rentDays === null) continue;
    const repeater = (late12m.get(l.tenantId) ?? 0) >= REPEAT_LATE_THRESHOLD;
    let kind: SmsKind | null = null;
    if (l.rentDays === s.daysBefore) kind = repeater && s.warnRepeat ? 'repeat' : 'before';
    else if (l.rentDays === 0) kind = 'due';
    else if (l.rentDays < 0 && (-l.rentDays - 1) % s.overdueEvery === 0) kind = 'overdue';
    if (!kind) continue;
    const due = addDays(todayIso, l.rentDays);
    const key = `${l.tenantId}|${kind}|${due}`;
    const g = groups.get(key) ?? { kind, l: [], due, days: -l.rentDays };
    g.l.push(l); groups.set(key, g);
  }
  const out: PlannedSms[] = [];
  for (const g of groups.values()) {
    const t = g.l[0];
    const phone = normalizePhone(t.phone);
    if (!phone) continue;
    const tpl = { before: s.tplBefore, due: s.tplDue, overdue: s.tplOverdue, repeat: s.tplRepeat, test: s.tplBefore }[g.kind];
    const amount = g.l.reduce((a, x) => a + Number(x.rent), 0);
    const body = fillTemplate(tpl, {
      name: t.fullName.split(' ')[0], unit: g.l.map((x) => x.unitNumber).sort().join(', '),
      amount: amount.toLocaleString('en-US', { maximumFractionDigits: 2 }), due: dueLabel(g.due), days: g.days,
      due_et: isoToEth(g.due).label, due_gc: dueLabel(g.due).split(' (')[0],
      late: late12m.get(t.tenantId) ?? 0, company: company.name, phone: company.phone,
    });
    // overdue repeats every N days: the step number keeps each repeat a new message, but never twice the same day
    const step = g.kind === 'overdue' ? `|${Math.floor((g.days - 1) / s.overdueEvery)}` : '';
    out.push({ kind: g.kind, tenantId: t.tenantId, leaseIds: g.l.map((x) => x.leaseId), phone, body, dueDate: g.due,
      dedupeKey: `${t.tenantId}|${g.kind}|${g.due}${step}` });
  }
  return out;
}

// ---------- gateways ----------
export interface Provider { name: string; ready: boolean; send(to: string, body: string): Promise<{ ref: string | null }> }
export function providerFromEnv(env = process.env): Provider {
  const name = (env.SMS_PROVIDER ?? 'none').toLowerCase();
  const token = env.SMS_API_TOKEN ?? '';
  if (name === 'afromessage') {
    // AfroMessage (Ethiopian gateway, Ethio Telecom + Safaricom). Check the parameters against your account's API page.
    const base = env.SMS_API_URL ?? 'https://api.afromessage.com/api/send';
    return { name, ready: !!token, async send(to, body) {
      const q = new URLSearchParams({ to, message: body });
      if (env.SMS_IDENTIFIER) q.set('from', env.SMS_IDENTIFIER);
      if (env.SMS_SENDER) q.set('sender', env.SMS_SENDER);
      const r = await fetch(`${base}?${q}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => null) as { acknowledge?: string; response?: { message_id?: string; errors?: string[] } } | null;
      if (!r.ok || j?.acknowledge !== 'success') throw new Error(`gateway ${r.status}: ${JSON.stringify(j?.response?.errors ?? j ?? '').slice(0, 200)}`);
      return { ref: j.response?.message_id ?? null };
    } };
  }
  if (name === 'http') {
    // Any gateway with a JSON HTTP API (eSMS Africa, SMSEthiopia, a direct Ethio Telecom HTTP link…): POST {to, message, sender}.
    const url = env.SMS_API_URL ?? '';
    return { name, ready: !!url, async send(to, body) {
      const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ to, message: body, sender: env.SMS_SENDER ?? undefined }) });
      const j = await r.json().catch(() => null) as Record<string, unknown> | null;
      if (!r.ok) throw new Error(`gateway ${r.status}: ${JSON.stringify(j ?? '').slice(0, 200)}`);
      const ref = j?.id ?? j?.message_id ?? j?.messageId ?? null;
      return { ref: ref === null ? null : String(ref) };
    } };
  }
  return { name: 'none', ready: false, async send() { throw new Error('No SMS gateway set (SMS_PROVIDER=none): export the queue as CSV instead'); } };
}

// ---------- database side ----------
const SETTINGS_SQL = `SELECT enabled, days_before AS "daysBefore", send_hour AS "sendHour", overdue_every AS "overdueEvery", warn_repeat AS "warnRepeat",
  tpl_before AS "tplBefore", tpl_due AS "tplDue", tpl_overdue AS "tplOverdue", tpl_repeat AS "tplRepeat"
  FROM sms_settings WHERE company_id = $1`;
export async function smsSettings(db: Db, companyId: string): Promise<SmsSettings> {
  return (await db.query(SETTINGS_SQL, [companyId])).rows[0] ?? DEFAULT_SMS;
}

async function companyInfo(db: Db, companyId: string) {
  const r = (await db.query(
    `SELECT c.name, COALESCE(p.contact_phone, '') AS phone, CURRENT_DATE::text AS today
       FROM company c LEFT JOIN company_profile p ON p.company_id = c.id WHERE c.id = $1`, [companyId])).rows[0];
  return r as { name: string; phone: string; today: string };
}

export async function planToday(db: Db, companyId: string, s?: SmsSettings) {
  const settings = s ?? await smsSettings(db, companyId);
  const c = await companyInfo(db, companyId);
  const { rows } = await db.query(
    `SELECT lv."leaseId", lv."tenantId", t.full_name AS "fullName", t.phone, lv."unitNumber", lv.rent, lv."rentDays"
       FROM (${LEASE_VIEW_SQL}) lv JOIN tenant t ON t.id = lv."tenantId" WHERE t.company_id = $1 AND t.deleted_at IS NULL`, [companyId]);
  const late = new Map<number, number>((await db.query(LATE_PAYMENTS_SQL, [companyId])).rows.map((r) => [Number(r.tenantId), Number(r.late12m)]));
  return planReminders(rows.map((r) => ({ ...r, rent: Number(r.rent) })), late, settings, c.today, c);
}

/** Queue today's reminders (idempotent: dedupe_key) and send what is queued if a gateway is set. */
export async function runReminders(db: Db, companyId: string, provider: Provider, actor: string | null) {
  const plan = await planToday(db, companyId);
  let queued = 0;
  for (const p of plan) {
    const r = await db.query(
      `INSERT INTO sms_message (company_id, tenant_id, lease_id, kind, phone, body, dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (dedupe_key) DO NOTHING`,
      [companyId, p.tenantId, p.leaseIds[0], p.kind, p.phone, p.body, `${companyId}|${p.dedupeKey}`]);
    queued += r.rowCount ?? 0;
  }
  const sent = await dispatch(db, companyId, provider);
  if (queued || sent.sent || sent.failed) await audit(db, actor, 'sms', companyId, 'run', undefined, { queued, ...sent });
  return { planned: plan.length, queued, ...sent };
}

export async function dispatch(db: Db, companyId: string, provider: Provider) {
  if (!provider.ready) return { sent: 0, failed: 0 };
  const { rows } = await db.query(
    `SELECT id, phone, body FROM sms_message WHERE company_id = $1 AND status IN ('queued','failed') AND attempts < 3
      ORDER BY id LIMIT 500`, [companyId]);
  let sent = 0, failed = 0;
  for (const m of rows) {
    try {
      const { ref } = await provider.send(m.phone, m.body);
      await db.query(`UPDATE sms_message SET status='sent', provider=$2, provider_ref=$3, sent_at=now(), attempts=attempts+1, error=NULL WHERE id=$1`,
        [m.id, provider.name, ref?.slice(0, 120) ?? null]);
      sent++;
    } catch (e) {
      await db.query(`UPDATE sms_message SET status='failed', provider=$2, error=$3, attempts=attempts+1 WHERE id=$1`,
        [m.id, provider.name, String((e as Error).message).slice(0, 300)]);
      failed++;
    }
  }
  return { sent, failed };
}

/** Every 10 minutes: for each company with reminders on, once it is past send_hour in Addis Ababa, queue + send. */
export function startSmsScheduler(db: Db, log: FastifyBaseLogger, provider = providerFromEnv()) {
  const tick = async () => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Africa/Addis_Ababa' }).format(new Date()));
    const { rows } = await db.query('SELECT company_id AS id, send_hour AS h FROM sms_settings WHERE enabled');
    for (const c of rows) if (hour >= c.h) {
      try { const r = await runReminders(db, c.id, provider, null); if (r.queued || r.sent || r.failed) log.info({ sms: r }, 'sms reminders'); }
      catch (e) { log.error(e, 'sms reminders failed'); }
    }
  };
  const t = setInterval(() => { tick().catch((e) => log.error(e)); }, 10 * 60_000);
  setTimeout(() => { tick().catch((e) => log.error(e)); }, 30_000);
  return () => clearInterval(t);
}

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;

export function smsRoutes(app: FastifyInstance, db: Db, provider: Provider = providerFromEnv()) {
  const tpl = z.string().trim().min(10).max(480);
  const SMS_VIEW = ['admin', 'manager', 'accountant'] as const;

  app.get('/api/v1/sms/settings', { preHandler: allow(SMS_VIEW) }, async (req) => ({
    ...(await smsSettings(db, req.user.companyId)),
    gateway: { provider: provider.name, ready: provider.ready, sender: process.env.SMS_SENDER ?? null },
    placeholders: ['{name}', '{unit}', '{amount}', '{due}', '{due_et}', '{due_gc}', '{days}', '{late}', '{company}', '{phone}'],
    defaults: DEFAULT_SMS,
  }));

  app.put('/api/v1/sms/settings', { preHandler: allow(ROLES.admin) }, async (req) => {
    const b = z.object({
      enabled: z.boolean(), daysBefore: z.number().int().min(1).max(30), sendHour: z.number().int().min(6).max(20),
      overdueEvery: z.number().int().min(1).max(30), warnRepeat: z.boolean().default(false), tplBefore: tpl, tplDue: tpl, tplOverdue: tpl, tplRepeat: tpl,
    }).parse(req.body);
    await db.query(
      `INSERT INTO sms_settings (company_id, enabled, days_before, send_hour, overdue_every, tpl_before, tpl_due, tpl_overdue, tpl_repeat, warn_repeat)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (company_id) DO UPDATE SET enabled=$2, days_before=$3, send_hour=$4, overdue_every=$5,
         tpl_before=$6, tpl_due=$7, tpl_overdue=$8, tpl_repeat=$9, warn_repeat=$10, updated_at=now()`,
      [req.user.companyId, b.enabled, b.daysBefore, b.sendHour, b.overdueEvery, b.tplBefore, b.tplDue, b.tplOverdue, b.tplRepeat, b.warnRepeat]);
    await audit(db, req.user.sub, 'sms_settings', req.user.companyId, 'update', undefined, { enabled: b.enabled, daysBefore: b.daysBefore });
    return smsSettings(db, req.user.companyId);
  });

  // What would go out today (nothing is saved)
  app.get('/api/v1/sms/preview', { preHandler: allow(SMS_VIEW) }, async (req) => {
    const plan = await planToday(db, req.user.companyId);
    const keys = plan.map((p) => `${req.user.companyId}|${p.dedupeKey}`);
    const done = new Set((await db.query('SELECT dedupe_key FROM sms_message WHERE dedupe_key = ANY($1)', [keys])).rows.map((r) => r.dedupe_key));
    return plan.map((p, i) => ({ kind: p.kind, phone: p.phone, body: p.body, dueDate: p.dueDate, alreadyQueued: done.has(keys[i]) }));
  });

  app.post('/api/v1/sms/run', { preHandler: allow(ROLES.admin) }, async (req) => runReminders(db, req.user.companyId, provider, req.user.sub));

  app.post('/api/v1/sms/test', { preHandler: allow(ROLES.admin) }, async (req) => {
    const { phone } = z.object({ phone: z.string() }).parse(req.body);
    const to = normalizePhone(phone);
    if (!to) throw new HttpError(400, 'bad_phone', 'Use 09XXXXXXXX, 07XXXXXXXX or +2519XXXXXXXX');
    const c = await companyInfo(db, req.user.companyId);
    await db.query(`INSERT INTO sms_message (company_id, kind, phone, body) VALUES ($1,'test',$2,$3)`,
      [req.user.companyId, to, `Test message from ${c.name}: SMS reminders are working.`]);
    return { ...(await dispatch(db, req.user.companyId, provider)), gateway: provider.name };
  });

  app.get('/api/v1/sms/messages', { preHandler: allow(SMS_VIEW) }, async (req) => {
    const q = z.object({ status: z.enum(['queued', 'sent', 'failed', 'exported', 'cancelled']).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT m.id, m.kind, m.phone, m.body, m.status, m.provider, m.provider_ref AS "providerRef", m.error, m.created_at AS "createdAt",
              m.sent_at AS "sentAt", t.full_name AS "tenantName"
         FROM sms_message m LEFT JOIN tenant t ON t.id = m.tenant_id
        WHERE m.company_id = $1 AND ($2::text IS NULL OR m.status = $2) ORDER BY m.id DESC LIMIT 200`, [req.user.companyId, q.status ?? null]);
    return rows;
  });

  app.post('/api/v1/sms/:id/cancel', { preHandler: allow(ROLES.admin) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const r = await db.query(`UPDATE sms_message SET status='cancelled' WHERE id=$1 AND company_id=$2 AND status IN ('queued','failed')`, [id, req.user.companyId]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'No queued message with that id');
    return { ok: true };
  });

  // For Ethio Telecom group/bulk SMS by upload: phone,message CSV of everything queued; those rows become "exported".
  app.post('/api/v1/sms/export', { preHandler: allow(ROLES.admin) }, async (req, reply) => {
    const { rows } = await db.query(
      `UPDATE sms_message SET status='exported', provider='csv' WHERE company_id=$1 AND status='queued' RETURNING phone, body, kind`, [req.user.companyId]);
    const csv = ['phone,message,kind', ...rows.map((r) => `${r.phone.slice(1)},${csvCell(r.body)},${r.kind}`)].join('\r\n') + '\r\n';
    return reply.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="sms-${new Date().toISOString().slice(0, 10)}.csv"`).send('\ufeff' + csv);
  });
}
