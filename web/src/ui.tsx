import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { onBusy, startBusy } from './lib/busy';
import { dismissToast, onToasts, type ToastItem } from './lib/toast';
import qrcode from 'qrcode-generator';
import { Icon } from './icons';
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

/** "⋯" button that opens a small list of actions; closes on a choice, a click elsewhere or Escape. On phones it is a bottom sheet. */
export function Menu({ label = 'More actions', children }: { label?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { const d = ref.current; if (d?.open && !d.contains(e.target as Node)) d.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ref.current?.open) ref.current.open = false; };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', esc); };
  }, []);
  return (
    <details ref={ref} className="menu">
      <summary aria-label={label} title={label}><Icon name="more" /></summary>
      <div className="menu-pop" role="menu" onClick={() => { if (ref.current) ref.current.open = false; }}>{children}</div>
    </details>
  );
}

/** Tabs inside a page. */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={k === value} className={k === value ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>)}
    </div>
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
    t.querySelectorAll('tbody tr:not(.group)').forEach((tr) => {
      Array.from(tr.children).forEach((td, i) => td.setAttribute('data-label', heads[i] ?? ''));
      const first = tr.firstElementChild as HTMLElement | null;   // phone: the name opens/closes the row
      if (first && !first.hasAttribute('tabindex')) { first.tabIndex = 0; first.setAttribute('role', 'button'); }
      first?.setAttribute('aria-expanded', String(tr.classList.contains('open')));
    });
  });
  useEffect(() => {
    const t = ref.current;
    if (!t) return;
    // Phone (option B): one short row each (name + the key fact); tap to open the rest and the buttons.
    const toggle = (e: Event) => {
      if (!matchMedia('(max-width: 760px)').matches) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, a, input, select, summary, details, label')) return;
      const tr = target.closest('tbody tr') as HTMLTableRowElement | null;
      if (!tr || tr.classList.contains('group')) return;
      if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      tr.classList.toggle('open');
      tr.firstElementChild?.setAttribute('aria-expanded', String(tr.classList.contains('open')));
    };
    t.addEventListener('click', toggle);
    t.addEventListener('keydown', toggle);
    return () => { t.removeEventListener('click', toggle); t.removeEventListener('keydown', toggle); };
  }, []);
  return <table ref={ref} className={`cards ${className}`}>{children}</table>;
}

export type LateFlagValue = 'overdue' | 'repeat_late' | null;
/** How strong the flag is (option D): 1–7 days amber, 8–30 orange, over 30 strong red. */
export const lateLevel = (days: number) => (days > 30 ? 3 : days > 7 ? 2 : 1);
/** Late payers: rent unpaid now (gets stronger with time); amber "paid late" = 2+ late payments in the last 12 months. */
export function LateFlag({ flag, overdueDays, latePayments12m }: { flag: LateFlagValue; overdueDays: number; latePayments12m: number }) {
  if (flag === 'overdue') return <span className={`flag flag-overdue lv${lateLevel(overdueDays)}`} title={`Rent unpaid for ${overdueDays} days`}>⚑ Late {overdueDays} d</span>;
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

/** Toasts after a save (owner's pick "both": toast for quick saves, a green line on pages with something to read). */
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => onToasts(setItems), []);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.kind === 'ok' ? '✓' : '!'} {t.text}</span>
          <button className="link" aria-label="Close" onClick={() => dismissToast(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** Thin progress line at the top while anything loads (owner's pick); shows only after 150 ms so quick calls do not flash. */
export function TopBar() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = onBusy((n) => {
      clearTimeout(t);
      if (n > 0) t = setTimeout(() => setOn(true), 150);
      else setOn(false);
    });
    return () => { clearTimeout(t); off(); };
  }, []);
  return <div className={`topbar ${on ? 'on' : ''}`} role="progressbar" aria-label="Loading" aria-hidden={!on} />;
}

/** Suspense fallback: no "Loading…" text, the top bar runs instead. Works inside the 3D canvas too (renders nothing). */
export function BarFallback() {
  useEffect(() => startBusy(), []);
  return null;
}
