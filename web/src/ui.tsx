import { Component, useLayoutEffect, useRef, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { ethLabel } from './lib/format';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head"><h3>{title}</h3><button className="link" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Gregorian date input that always shows the Ethiopian date next to it. */
export function DateInput({ label, value, onChange, required }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  return (
    <Field label={label} hint={value ? ethLabel(value) : 'Ethiopian date appears here'}>
      <input type="date" value={value} required={required} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? <div className="error">{error}</div> : null;
}

export function Badge({ value }: { value: string }) {
  return <span className={`badge b-${value}`}>{value.replace(/_/g, ' ')}</span>;
}

/**
 * A normal table on desktop; on a phone each row becomes a card (label: value), scrolled vertically.
 * Labels come from the header cells, so pages only swap <table> for <CardTable>.
 */
export function CardTable({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    if (!t) return;
    const heads = Array.from(t.querySelectorAll('thead th')).map((th) => th.textContent?.trim() ?? '');
    t.querySelectorAll('tbody tr').forEach((tr) => Array.from(tr.children).forEach((td, i) => td.setAttribute('data-label', heads[i] ?? '')));
  });
  return <table ref={ref} className={`cards ${className}`} onClick={(e) => {
    // phones: a short row opens on tap (desktop unaffected; CSS only reacts below 760px)
    const el = e.target as HTMLElement;
    if (el.closest('button,a,input,select,textarea,summary,details,label')) return;
    const tr = el.closest('tbody tr');
    if (tr && !tr.classList.contains('phone-group')) tr.classList.toggle('open');
  }}>{children}</table>;
}

export type LateFlagValue = 'overdue' | 'repeat_late' | null;
/** Late payers (pick: gets stronger with time): 1-7 d amber, 8-30 d orange, over 30 d red with a strong band.
 *  Repeat late payers (2+ late payments in 12 months) get an amber pill. */
export function LateFlag({ flag, overdueDays, latePayments12m }: { flag: LateFlagValue; overdueDays: number; latePayments12m: number }) {
  if (flag === 'overdue') {
    const tier = overdueDays <= 7 ? 1 : overdueDays <= 30 ? 2 : 3;
    const label = tier === 1 ? '1–7 days late' : tier === 2 ? '8–30 days late' : 'more than 30 days late';
    return <span className={`flag flag-overdue flag-t${tier}`} title={`Rent unpaid for ${overdueDays} days (${label})`}>⚑ {overdueDays} d late</span>;
  }
  if (flag === 'repeat_late') return <span className="flag flag-repeat" title={`Paid late ${latePayments12m} times in the last 12 months`}>⚑ Paid late {latePayments12m}×</span>;
  return null;
}

/** QR code as crisp SVG (prints sharp at any size). */
export function QrSvg({ text, size = 200, label }: { text: string; size?: number; label?: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), q = 4;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q},${r + q}h1v1h-1z`;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n + 2 * q} ${n + 2 * q}`} role="img" aria-label={label ?? 'QR code'} shapeRendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" /><path d={d} fill="#000" />
    </svg>
  );
}

/** Keeps a failing 3D view (model file missing, WebGL off) from blanking the whole page: shows `fallback` instead. */
export class ModelBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('3D view failed:', e); }
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ?? (
      <div className="model-missing" role="status">
        <b>The 3D model could not be shown.</b>
        <span>The model file may be missing on the server (run <code>scripts/build_3d.sh --publish …</code>) or this device has 3D turned off. Everything else still works.</span>
      </div>
    );
  }
}
