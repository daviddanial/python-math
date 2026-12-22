import { useEffect, useState } from 'react';
import { api, getToken } from '../lib/api';
import { applyLook, BUTTON_STYLES, DENSITIES, sameLook, savedLook, TAG_STYLES, THEMES, type Look } from '../lib/look';
import { etb } from '../lib/format';
import type { Branding, ParkingTariff } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { ErrorBox, Field, QrSvg } from '../ui';

/** Re-encode in the browser: max 1920 px, JPEG 85 %. Shrinks phone photos and drops EXIF (GPS) before upload. */
async function toJpegBase64(file: File, max = 1920): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}

export function Settings() {
  return (
    <section>
      <div className="toolbar"><h2>Settings</h2><span className="muted">Look, what future tenants see, parking rules and SMS reminders</span></div>
      <LookCard />
      <LoginPhotos />
      <Profile />
      <QrCodes />
      <ParkingRules />
      <SmsReminders />
    </section>
  );
}

/** Colours from the building + button style, for everyone. Click to preview; Save keeps it. */
function LookCard() {
  const [look, setLook] = useState<Look>(savedLook());
  const [stored, setStored] = useState<Look>(savedLook());
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => () => applyLook(savedLook()), []);    // leaving without saving: back to the saved look
  const pick = (l: Look) => { setLook(l); applyLook(l, false); setMsg(null); };
  const changed = !sameLook(look, stored);
  async function save() {
    try {
      await api('/settings/look', { method: 'PUT', body: look });
      applyLook(look); setStored(look); setErr(null); setMsg('Saved. Everyone sees this look from their next page load.');
    } catch (e) { setErr((e as Error).message); }
  }
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Look — colours, buttons, tags and tables</h3>
      <p className="muted" style={{ marginTop: 0 }}>Colours are taken from the building: teal glass, white aluminium frames, the copper soffit, the dark slab edges and the green band.</p>
      <div className="look-grid">
        {THEMES.map((t) => (
          <button key={t.key} className={`look-card ${look.theme === t.key ? 'on' : ''}`} aria-pressed={look.theme === t.key} onClick={() => pick({ ...look, theme: t.key })}>
            <div className="sw">{t.swatch.map((c) => <i key={c} style={{ background: c }} />)}</div>
            <div className="t"><b>{t.name}</b><small>{t.note}</small></div>
          </button>
        ))}
      </div>
      <h4 style={{ margin: '14px 0 0' }}>Buttons</h4>
      <div className="segmented" role="radiogroup" aria-label="Button style">
        {BUTTON_STYLES.map((b) => <button key={b.key} role="radio" aria-checked={look.buttonStyle === b.key} className={look.buttonStyle === b.key ? 'on' : ''}
          title={b.note} onClick={() => pick({ ...look, buttonStyle: b.key })}>{b.name}</button>)}
      </div>
      <small className="muted"> {BUTTON_STYLES.find((b) => b.key === look.buttonStyle)?.note}</small>
      <h4 style={{ margin: '14px 0 0' }}>Status tags</h4>
      <div className="segmented" role="radiogroup" aria-label="Status tags">
        {TAG_STYLES.map((b) => <button key={b.key} role="radio" aria-checked={look.tagStyle === b.key} className={look.tagStyle === b.key ? 'on' : ''}
          title={b.note} onClick={() => pick({ ...look, tagStyle: b.key })}>{b.name}</button>)}
      </div>
      <small className="muted"> {TAG_STYLES.find((b) => b.key === look.tagStyle)?.note}</small>
      <h4 style={{ margin: '14px 0 0' }}>Tables</h4>
      <div className="segmented" role="radiogroup" aria-label="Table density">
        {DENSITIES.map((b) => <button key={b.key} role="radio" aria-checked={look.density === b.key} className={look.density === b.key ? 'on' : ''}
          title={b.note} onClick={() => pick({ ...look, density: b.key })}>{b.name}</button>)}
      </div>
      <small className="muted"> {DENSITIES.find((b) => b.key === look.density)?.note}</small>
      <div className="look-preview">
        <span className="grow"><b>Selam Bekele</b> <span className="unit-pill">401</span>
          <span className="chips"><span className="mini">2 docs</span><span className="mini">AA-3-C777</span></span></span>
        <span className="tag ok">paid</span><span className="tag bad">3 days late</span>
        <span className="actions-demo" style={{ display: 'inline-flex', gap: 6 }}>
          <button className="cta">Rent</button>
          <span className="row" style={{ display: 'inline-flex', gap: 6 }}><button>Bill</button><button>Details</button></span>
        </span>
      </div>
      <table className="look-table" aria-label="Preview of a table">
        <thead><tr><th>Tenant</th><th>Unit</th><th>Rent</th><th>Status</th></tr></thead>
        <tbody>
          <tr><td>Selam Bekele</td><td>401</td><td>ETB 18,400</td><td><span className="badge b-paid">paid</span></td></tr>
          <tr><td>Hana Tesfaye</td><td>G-12</td><td>ETB 22,000</td><td><span className="badge b-rent_due_soon">due soon</span></td></tr>
          <tr><td>Dawit Alemu</td><td>205</td><td>ETB 15,750</td><td><span className="badge b-rent_overdue">overdue</span> <span className="flag flag-overdue lv2">⚑ Late 12 d</span></td></tr>
          <tr><td>Office 5-03</td><td>5-03</td><td>ETB 31,000</td><td><span className="badge b-free">free</span></td></tr>
        </tbody>
      </table>
      {msg && <p className="ok-line">{msg}</p>}
      <ErrorBox error={err} />
      <div className="row">
        <button className="secondary" disabled={!changed} onClick={() => { pick(stored); }}>Undo</button>
        <button className="cta" disabled={!changed} onClick={save}>Save for everyone</button>
      </div>
    </div>
  );
}

function LoginPhotos() {
  const b = useLoad(() => api<Branding>('/public/branding'), []);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [captions, setCaptions] = useState<Record<number, string>>({});
  async function upload(pos: number, file: File | undefined) {
    if (!file) return;
    setBusy(pos); setErr(null);
    try {
      const dataBase64 = await toJpegBase64(file);
      await api(`/settings/login-photos/${pos}`, { method: 'PUT', body: { dataBase64, caption: captions[pos] || null } });
      b.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  async function remove(pos: number) {
    try { await api(`/settings/login-photos/${pos}`, { method: 'DELETE' }); b.reload(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Login page photos (slideshow)</h3>
      <p className="muted">Up to 3 photos of the building. Everyone sees them on the sign-in page, before login: use your own photos, without faces or number plates.</p>
      <div className="photo-grid">
        {[1, 2, 3].map((pos) => {
          const p = b.data?.photos.find((x) => x.position === pos);
          return (
            <div key={pos} className="photo-slot">
              {p ? <img src={p.url} alt={p.caption ?? `Photo ${pos}`} /> : <div className="ph">Photo {pos}</div>}
              <Field label="Caption"><input placeholder={p?.caption ?? 'e.g. Front from the roundabout'} value={captions[pos] ?? ''} onChange={(e) => setCaptions({ ...captions, [pos]: e.target.value })} /></Field>
              <div className="row">
                <label className="check"><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy !== null}
                  onChange={(e) => upload(pos, e.target.files?.[0])} /></label>
                {p && <button className="link danger" onClick={() => remove(pos)}>Remove</button>}
              </div>
              {busy === pos && <small className="muted">Uploading…</small>}
            </div>
          );
        })}
      </div>
      <ErrorBox error={err ?? b.error} />
    </div>
  );
}

function Profile() {
  const p = useLoad(() => api<{ tagline: string | null; contactPhone: string | null; contactNote: string | null; loginShow3d?: boolean; visitorShowRent?: boolean }>('/settings/profile'), []);
  const [f, setF] = useState<{ tagline: string; contactPhone: string; contactNote: string; loginShow3d: boolean; visitorShowRent: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const v = f ?? { tagline: p.data?.tagline ?? '', contactPhone: p.data?.contactPhone ?? '', contactNote: p.data?.contactNote ?? '',
    loginShow3d: p.data?.loginShow3d ?? true, visitorShowRent: p.data?.visitorShowRent ?? false };
  async function save() {
    try {
      await api('/settings/profile', { method: 'PUT', body: { tagline: v.tagline || null, contactPhone: v.contactPhone || null, contactNote: v.contactNote || null,
        loginShow3d: v.loginShow3d, visitorShowRent: v.visitorShowRent } });
      setErr(null); setMsg('Saved');
    } catch (e) { setErr((e as Error).message); setMsg(null); }
  }
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Public contact (shown to future tenants)</h3>
      <Field label="Tagline"><input value={v.tagline} maxLength={160} placeholder="Shops and offices for rent at the roundabout" onChange={(e) => setF({ ...v, tagline: e.target.value })} /></Field>
      <div className="row">
        <Field label="Leasing phone" hint="09XXXXXXXX or +2519XXXXXXXX"><input value={v.contactPhone} onChange={(e) => setF({ ...v, contactPhone: e.target.value })} /></Field>
        <Field label="Where / when"><input value={v.contactNote} maxLength={300} placeholder="Leasing office, ground floor, Mon–Sat 8:30–17:30" onChange={(e) => setF({ ...v, contactNote: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={v.loginShow3d} onChange={(e) => setF({ ...v, loginShow3d: e.target.checked })} /> Show the 3D building as one of the login page slides</label>
      <label className="check"><input type="checkbox" checked={v.visitorShowRent} onChange={(e) => setF({ ...v, visitorShowRent: e.target.checked })} /> Show rent prices on the QR page (off = "Call for price")</label>
      <ErrorBox error={err ?? p.error} />
      <div className="row"><button onClick={save}>Save</button>{msg && <span className="muted">{msg}</span>}</div>
    </div>
  );
}

interface Qr { id: string; label: string; token: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; uses: number; lastUsedAt: string | null }

function QrCodes() {
  const list = useLoad(() => api<Qr[]>('/qr-access'), []);
  const [label, setLabel] = useState('');
  const [expires, setExpires] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const link = (q: Qr) => `${location.origin}/#visit=${q.token}`;
  async function create() {
    try {
      await api('/qr-access', { method: 'POST', body: { label, expiresAt: expires ? new Date(`${expires}T23:59:59+03:00`).toISOString() : null } });
      setLabel(''); setExpires(''); setErr(null); list.reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function revoke(q: Qr) {
    if (!confirm(`Stop QR "${q.label}"? People who scan it will see "not valid".`)) return;
    try { await api(`/qr-access/${q.id}/revoke`, { method: 'POST', body: {} }); list.reload(); } catch (e) { setErr((e as Error).message); }
  }
  function print(q: Qr) {
    const svg = document.getElementById(`qr-${q.id}`)?.innerHTML ?? '';
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<!doctype html><title>${q.label}</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:40px">
      <h1 style="margin:0">Shops for rent</h1><p style="font-size:20px">Scan to see the free shops in 3D</p>
      <div style="width:320px;margin:0 auto">${svg.replace(/width="\d+" height="\d+"/, 'width="320" height="320"')}</div>
      <p style="color:#555">${location.host}</p></body>`);
    w.document.close(); w.focus(); w.print();
  }
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>QR codes for future tenants</h3>
      <p className="muted">Anyone who scans one sees the <b>free shops</b> in 3D, with size, rent and your contact. No tenant names, phones or payments. Stop a code any time.</p>
      <div className="row">
        <Field label="Where will it hang?"><input value={label} placeholder="Front door poster" onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label="Valid until (optional)"><input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
        <button disabled={!label.trim()} onClick={create}>+ New QR code</button>
      </div>
      <ErrorBox error={err ?? list.error} />
      {list.data?.map((q) => (
        <div key={q.id} className="card qr-card">
          <span id={`qr-${q.id}`}><QrSvg text={link(q)} size={110} label={`QR code: ${q.label}`} /></span>
          <div style={{ flex: 1, minWidth: 200 }}>
            <b>{q.label}</b> {q.revokedAt ? <span className="badge b-cancelled">stopped</span> : q.expiresAt && Date.parse(q.expiresAt) < Date.now() ? <span className="badge">expired</span> : <span className="badge b-free">active</span>}
            <br /><small className="muted">Scanned {q.uses}×{q.lastUsedAt ? `, last ${new Date(q.lastUsedAt).toLocaleString()}` : ''}{q.expiresAt ? ` · until ${q.expiresAt.slice(0, 10)}` : ''}</small>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="secondary" onClick={() => navigator.clipboard?.writeText(link(q))}>Copy link</button>
              <button className="secondary" onClick={() => print(q)}>Print poster</button>
              <a className="link" href={link(q)} target="_blank" rel="noreferrer">Preview</a>
              {!q.revokedAt && <button className="link danger" onClick={() => revoke(q)}>Stop</button>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ParkingRules() {
  const t = useLoad(() => api<ParkingTariff>('/parking/tariff'), []);
  const [f, setF] = useState<Record<string, string | boolean> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const d = t.data;
  const v = f ?? (d ? {
    freeMinutes: String(d.freeMinutes), firstHour: d.firstHour?.toString() ?? '', perExtraHour: d.perExtraHour?.toString() ?? '', dailyMax: d.dailyMax?.toString() ?? '',
    customerFree: d.customerFree, capacity: d.capacity?.toString() ?? '', customerSpaces: d.customerSpaces?.toString() ?? '', telebirrMerchant: d.telebirrMerchant ?? '',
  } : null);
  if (!v) return <div className="card"><ErrorBox error={t.error} /></div>;
  const num = (k: string) => (v[k] === '' ? null : Number(v[k]));
  const set = (k: string, x: string | boolean) => setF({ ...v, [k]: x });
  async function save() {
    try {
      await api('/parking/tariff', { method: 'PUT', body: {
        freeMinutes: Number(v!.freeMinutes || 0), firstHour: num('firstHour'), perExtraHour: num('perExtraHour'), dailyMax: num('dailyMax'),
        customerFree: !!v!.customerFree, capacity: num('capacity'), customerSpaces: num('customerSpaces'), telebirrMerchant: (v!.telebirrMerchant as string) || null,
      } });
      setErr(null); setMsg('Saved'); t.reload();
    } catch (e) { setErr((e as Error).message); setMsg(null); }
  }
  const input = (k: string, label: string, hint?: string) =>
    <Field label={label} hint={hint}><input type="number" min="0" step="0.5" value={v[k] as string} onChange={(e) => set(k, e.target.value)} /></Field>;
  const example = num('firstHour') !== null ? etb(Number(num('firstHour')) + 2 * Number(num('perExtraHour') ?? 0)) : null;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Parking rules</h3>
      <p className="muted"><b>Customers</b> = tenants' registered cars (Parking → Customer cars). <b>Visitors</b> = everyone else, charged by this tariff.</p>
      <div className="row">{input('freeMinutes', 'Free minutes')}{input('firstHour', 'First hour (ETB)')}{input('perExtraHour', 'Each extra hour (ETB)')}{input('dailyMax', 'Max per day (ETB)', 'Empty = no cap')}</div>
      <div className="row">{input('capacity', 'Total spaces')}{input('customerSpaces', 'Spaces for customers')}
        <Field label="telebirr merchant ID / short code" hint="Shown to visitors and at exit"><input value={v.telebirrMerchant as string} onChange={(e) => set('telebirrMerchant', e.target.value)} /></Field></div>
      <label className="check"><input type="checkbox" checked={!!v.customerFree} onChange={(e) => set('customerFree', e.target.checked)} /> Customers with a valid pass park free</label>
      {example && <p className="muted">Example: a visitor parked 2 h 30 min pays {example}{num('dailyMax') !== null ? ` (never more than ${etb(num('dailyMax'))} a day)` : ''}.</p>}
      <ErrorBox error={err} />
      <div className="row"><button onClick={save}>Save</button>{msg && <span className="muted">{msg}</span>}</div>
    </div>
  );
}

interface SmsCfg {
  enabled: boolean; daysBefore: number; sendHour: number; overdueEvery: number; warnRepeat: boolean;
  tplBefore: string; tplDue: string; tplOverdue: string; tplRepeat: string;
  gateway?: { provider: string; ready: boolean; sender: string | null }; placeholders?: string[];
  defaults?: Pick<SmsCfg, 'tplBefore' | 'tplDue' | 'tplOverdue' | 'tplRepeat'>;
}
interface SmsMsg { id: number; kind: string; phone: string; body: string; status: string; error: string | null; createdAt: string; tenantName: string | null }

/** SMS parts: plain Latin text 160 characters (153 when split); Amharic or other Unicode 70 (67 when split). */
export function smsParts(text: string) {
  const unicode = /[^\x20-\x7E\n\r]/.test(text);
  const one = unicode ? 70 : 160, many = unicode ? 67 : 153;
  return { unicode, parts: text.length <= one ? 1 : Math.ceil(text.length / many) };
}

const TPL: [keyof SmsCfg, string][] = [
  ['tplBefore', 'Before the due date'], ['tplDue', 'On the due date'], ['tplOverdue', 'Not paid (late)'], ['tplRepeat', 'Warning to repeat late payers'],
];

function SmsReminders() {
  const c = useLoad(() => api<SmsCfg>('/sms/settings'), []);
  const msgs = useLoad(() => api<SmsMsg[]>('/sms/messages'), []);
  const [f, setF] = useState<SmsCfg | null>(null);
  const [preview, setPreview] = useState<{ kind: string; phone: string; body: string; alreadyQueued: boolean }[] | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const v = f ?? c.data;
  if (!v) return <div className="card"><ErrorBox error={c.error} /></div>;
  const set = (k: keyof SmsCfg, x: unknown) => setF({ ...v, [k]: x });
  const run = async (label: string, fn: () => Promise<string>) => {
    try { setMsg(await fn()); setErr(null); msgs.reload(); } catch (e) { setErr((e as Error).message); setMsg(null); }
    void label;
  };
  const save = () => run('save', async () => {
    const { gateway, placeholders, defaults, ...body } = v; void gateway; void placeholders; void defaults;
    await api('/sms/settings', { method: 'PUT', body }); c.reload(); setF(null); return 'Saved';
  });
  async function exportCsv() {
    const r = await fetch('/api/v1/sms/export', { method: 'POST', headers: { authorization: `Bearer ${getToken()}` } });
    if (!r.ok) throw new Error(`Export failed (${r.status})`);
    const text = await r.text();
    const n = text.trim().split(/\r?\n/).length - 1;
    if (n === 0) return 'Nothing waiting to export';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = `sms-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    return `${n} message${n > 1 ? 's' : ''} exported — upload the file to Ethio Telecom group SMS`;
  }
  const g = c.data?.gateway;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>SMS reminders</h3>
      <p className="muted">Each day at the hour below: a reminder before the rent due date, one on the due date, then every few days while it is not paid.
        Messages are in Amharic and English. Everyone gets the same friendly reminder, unless you turn on the warning for repeat late payers.</p>
      <p className={g?.ready ? 'ok-line' : 'warn-line'}>
        {g?.ready ? <>Sending through <b>{g.provider}</b>{g.sender ? <> as <b>{g.sender}</b></> : null}.</>
          : <>No SMS gateway is connected: messages wait in the list below. Use <b>Download CSV</b> and upload it to Ethio Telecom group SMS, or set a gateway on the server (see docs/SMS.md).</>}
      </p>
      <label className="check"><input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Send reminders every day</label>
      <label className="check"><input type="checkbox" checked={v.warnRepeat ?? false} onChange={(e) => set('warnRepeat', e.target.checked)} /> Send a firmer warning (instead of the reminder) to tenants who paid late 2+ times in 12 months</label>
      <div className="row">
        <Field label="Days before the due date"><input type="number" min="1" max="30" value={v.daysBefore} onChange={(e) => set('daysBefore', Number(e.target.value))} /></Field>
        <Field label="Hour to send (Addis Ababa)"><input type="number" min="6" max="20" value={v.sendHour} onChange={(e) => set('sendHour', Number(e.target.value))} /></Field>
        <Field label="Repeat while unpaid, every … days"><input type="number" min="1" max="30" value={v.overdueEvery} onChange={(e) => set('overdueEvery', Number(e.target.value))} /></Field>
      </div>
      {TPL.filter(([k]) => k !== 'tplRepeat' || v.warnRepeat).map(([k, label]) => {
        const t = String(v[k]); const p = smsParts(t);
        return (
          <Field key={k} label={label} hint={`${t.length} characters · about ${p.parts} SMS${p.unicode ? ' (Amharic: 70 characters per SMS)' : ''} before the names and numbers are filled in`}>
            <textarea rows={2} maxLength={480} value={t} onChange={(e) => set(k, e.target.value)} />
          </Field>
        );
      })}
      <p className="muted">You can use {(c.data?.placeholders ?? []).join(' ')} — {'{due_et}'} is the Ethiopian date (for the Amharic part), {'{due_gc}'} the Gregorian date, {'{due}'} both; {'{late}'} how many times they paid late.
        {c.data?.defaults && <> <button className="link" onClick={() => setF({ ...v, ...c.data!.defaults! })}>Use the default Amharic + English texts</button></>}</p>
      <ErrorBox error={err} />
      <div className="row">
        <button onClick={save}>Save</button>
        <button className="secondary" onClick={() => run('preview', async () => { const p = await api<typeof preview>('/sms/preview'); setPreview(p); return `${p?.length ?? 0} reminder(s) due today`; })}>Preview today</button>
        <button className="secondary" onClick={() => run('run', async () => { const r = await api<{ queued: number; sent: number; failed: number }>('/sms/run', { method: 'POST' }); return `Queued ${r.queued} · sent ${r.sent} · failed ${r.failed}`; })}>Send today's now</button>
        <button className="secondary" onClick={() => run('csv', exportCsv)}>Download CSV</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      {preview && (
        <ul className="sms-list">{preview.map((p, i) => <li key={i}><span className={`badge sms-${p.kind}`}>{p.kind}</span> {p.phone}{p.alreadyQueued ? ' · already queued' : ''}<div>{p.body}</div></li>)}
          {preview.length === 0 && <li className="muted">No reminders due today.</li>}</ul>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <Field label="Send a test SMS to"><input value={testPhone} placeholder="09XXXXXXXX" onChange={(e) => setTestPhone(e.target.value)} /></Field>
        <button className="secondary" disabled={!testPhone.trim()} onClick={() => run('test', async () => {
          const r = await api<{ sent: number; failed: number; gateway: string }>('/sms/test', { method: 'POST', body: { phone: testPhone } });
          return r.gateway === 'none' ? 'Queued (no gateway: it will be in the next CSV)' : r.sent ? 'Sent' : 'Failed — see the list below';
        })}>Send test</button>
      </div>
      <details><summary>Last messages ({msgs.data?.length ?? 0})</summary>
        <ul className="sms-list">{msgs.data?.slice(0, 30).map((m) => (
          <li key={m.id}><span className={`badge sms-${m.kind}`}>{m.kind}</span> <b>{m.tenantName ?? 'test'}</b> · {m.phone} · <span className={`sms-st ${m.status}`}>{m.status}</span>
            {m.error && <span className="neg"> · {m.error}</span>}
            {(m.status === 'queued' || m.status === 'failed') && <button className="link danger" onClick={() => run('cancel', async () => { await api(`/sms/${m.id}/cancel`, { method: 'POST' }); return 'Cancelled'; })}>cancel</button>}
            <div className="muted">{m.body}</div></li>))}</ul>
      </details>
    </div>
  );
}
