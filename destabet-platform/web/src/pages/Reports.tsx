// The 14 reports of the old "Reports" menu: pick one, choose the period, print or download for Excel.
import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { downloadCsv } from '../lib/files';
import { etb, ethLabel, today } from '../lib/format';
import { useLoad } from '../lib/useLoad';
import { DateInput, ErrorBox, Field } from '../ui';

type ColType = 'text' | 'money' | 'date' | 'int' | 'num' | 'pct';
interface Col { key: string; label: string; type?: ColType }
export interface ReportData {
  key: string; title: string; purpose: string; sure: 'high' | 'medium' | 'low'; from: string; to: string; columns: Col[];
  rows: Record<string, unknown>[]; totals?: Record<string, number>; groupBy?: string;
  summary?: { label: string; value: number; type?: ColType }[]; notes?: string[];
}
interface Meta { key: string; title: string; group: string; purpose: string; sure: 'high' | 'medium' | 'low' }

const SURE: Record<string, string> = { high: 'meaning sure', medium: 'meaning likely', low: 'please confirm the meaning' };
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
export function fmt(v: unknown, t: ColType = 'text') {
  if (v === null || v === undefined || v === '') return '—';
  switch (t) {
    case 'money': return etb(Number(v)).replace('ETB ', '');
    case 'date': return String(v).slice(0, 10);
    case 'int': return Number(v).toLocaleString('en-US');
    case 'num': return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
    case 'pct': return `${Number(v)}%`;
    default: return String(v);
  }
}
const right = (t?: ColType) => t === 'money' || t === 'int' || t === 'num' || t === 'pct';

/** A report as a table: group headings, a totals row, summary tiles above, notes below. Reused by Utility. */
export function ReportTable({ r }: { r: ReportData }) {
  const cols = r.columns;
  const isStatement = r.key === 'income-statement';
  let lastGroup: unknown = Symbol('none');
  return (
    <>
      {!!r.summary?.length && (
        <div className="sum-tiles">{r.summary.map((s) => <div key={s.label}><b>{s.type === 'money' ? etb(s.value) : fmt(s.value, s.type ?? 'num')}</b><span>{s.label}</span></div>)}</div>
      )}
      {r.rows.length === 0 ? <div className="empty">Nothing in this period.</div> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="report">
            <thead><tr>{cols.map((c) => <th key={c.key} className={right(c.type) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
              {r.rows.map((row, i) => {
                const out = [];
                if (r.groupBy && row[r.groupBy] !== lastGroup) {
                  lastGroup = row[r.groupBy];
                  out.push(<tr key={`g${i}`} className="group"><td colSpan={cols.length}>{String(lastGroup ?? '—')}</td></tr>);
                }
                const kind = isStatement ? String(row.kind) : '';
                out.push(
                  <tr key={i} className={kind}>
                    {cols.map((c) => {
                      const v = row[c.key];
                      if (kind === 'head' && (v === null || v === undefined)) return <td key={c.key} />;
                      const neg = right(c.type) && (num(v) ?? 0) < 0;
                      return <td key={c.key} className={`${right(c.type) ? 'num' : ''} ${neg ? 'neg' : ''}`}>
                        {c.type === 'date' && v ? <>{fmt(v, 'date')}<br /><small className="muted">{ethLabel(String(v))}</small></> : fmt(v, c.type)}</td>;
                    })}
                  </tr>,
                );
                return out;
              })}
              {r.totals && Object.keys(r.totals).length > 0 && (
                <tr className="total">{cols.map((c, i) => <td key={c.key} className={right(c.type) ? 'num' : ''}>{i === 0 ? 'Total' : c.key in r.totals! ? fmt(r.totals![c.key], c.type) : ''}</td>)}</tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!!r.notes?.length && <ul className="report-notes">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </>
  );
}

export function useReport(key: string, from: string, to: string, extra: Record<string, string | number | undefined> = {}) {
  return useLoad(() => api<ReportData>(`/reports/${key}${qs({ from, to, ...extra })}`), [key, from, to, JSON.stringify(extra)]);
}

const monthStart = () => `${today().slice(0, 7)}-01`;

export function Reports({ companyName = '' }: { companyName?: string }) {
  const list = useLoad(() => api<Meta[]>('/reports'), []);
  const [key, setKey] = useState<string | null>(null);
  const groups = [...new Set((list.data ?? []).map((m) => m.group))];
  if (key) return <ReportView reportKey={key} onBack={() => setKey(null)} companyName={companyName} />;
  return (
    <section>
      <div className="page-head"><h2>Reports</h2><p>The old system’s 14 reports, rebuilt. Each card says what it is for.</p></div>
      <ErrorBox error={list.error} />
      <div className="report-list">
        {groups.map((g) => [
          <h4 key={`h-${g}`}>{g}</h4>,
          ...(list.data ?? []).filter((m) => m.group === g).map((m) => (
            <button key={m.key} className="report-card" onClick={() => setKey(m.key)}>
              <b>{m.title}</b>
              <span>{m.purpose}</span>
              <span className={`sure ${m.sure}`}>{SURE[m.sure]}</span>
            </button>
          )),
        ])}
      </div>
    </section>
  );
}

function ReportView({ reportKey, onBack, companyName }: { reportKey: string; onBack: () => void; companyName: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [ownerId, setOwnerId] = useState('');
  const owners = useLoad(() => (reportKey === 'tenants-by-owner' ? api<{ id: number; fullName: string }[]>('/owners') : Promise.resolve([])), [reportKey]);
  const r = useReport(reportKey, from, to, { ownerId: ownerId || undefined });
  const d = r.data;
  function csv() {
    if (!d) return;
    const cols = d.columns;
    downloadCsv(`${d.key}-${d.from}-${d.to}.csv`, cols.map((c) => c.label), [
      ...d.rows.map((row) => cols.map((c) => (row[c.key] ?? ''))),
      ...(d.totals ? [cols.map((c, i) => (i === 0 ? 'Total' : d.totals![c.key] ?? ''))] : []),
    ]);
  }
  const preset = (k: 'month' | 'last' | 'year') => {
    const t = today();
    if (k === 'month') { setFrom(monthStart()); setTo(t); }
    if (k === 'year') { setFrom(`${t.slice(0, 4)}-01-01`); setTo(t); }
    if (k === 'last') {
      const d1 = new Date(`${t.slice(0, 7)}-01T00:00:00Z`); d1.setUTCDate(0);
      setFrom(`${d1.toISOString().slice(0, 7)}-01`); setTo(d1.toISOString().slice(0, 10));
    }
  };
  return (
    <section>
      <div className="toolbar no-print">
        <button className="link" onClick={onBack}>← All reports</button>
      </div>
      <div className="report-print-head"><b>{companyName}</b> · {d?.title} · {from} → {to} ({ethLabel(from)} → {ethLabel(to)})</div>
      <div className="page-head"><h2>{d?.title ?? 'Report'}</h2>{d && <span className={`sure ${d.sure}`}>{SURE[d.sure]}</span>}</div>
      {d && <p className="muted" style={{ marginTop: 0 }}>{d.purpose}</p>}
      <div className="report-head no-print">
        <DateInput label="From" value={from} onChange={setFrom} />
        <DateInput label="To" value={to} onChange={setTo} />
        {reportKey === 'tenants-by-owner' && (
          <Field label="Owner"><select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">All owners</option>{owners.data?.map((o) => <option key={o.id} value={o.id}>{o.fullName}</option>)}</select></Field>
        )}
        <div className="row" style={{ alignSelf: 'flex-end', marginBottom: 6 }}>
          <button className="quiet" onClick={() => preset('month')}>This month</button>
          <button className="quiet" onClick={() => preset('last')}>Last month</button>
          <button className="quiet" onClick={() => preset('year')}>This year</button>
        </div>
        <div className="row" style={{ alignSelf: 'flex-end', marginBottom: 6, marginLeft: 'auto' }}>
          <button className="quiet ico" onClick={() => window.print()}><Icon name="print" size={16} />Print / PDF</button>
          <button className="cta ico" onClick={csv} disabled={!d}><Icon name="download" size={16} />Excel (CSV)</button>
        </div>
      </div>
      <ErrorBox error={r.error} />
      {d && <ReportTable r={d} />}
    </section>
  );
}
