import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { api, qs } from './lib/api';
import type { Tenant, Unit } from './lib/types';

/** What a result opens: a page, a tenant (Tenants, searched for that name) or a unit (Units, searched for that number). */
export type Jump = { kind: 'page'; page: string } | { kind: 'tenant'; name: string } | { kind: 'unit'; unitNumber: string };
interface Hit { key: string; group: 'Pages' | 'Tenants' | 'Units'; label: string; sub: string; jump: Jump }

/**
 * "Quick jump: search box" (owner's pick): one field in the bar that finds pages, tenants and units.
 * Press / or Ctrl K (⌘K on a Mac) to get to it from anywhere; ↑ ↓ to move, Enter to open, Esc to close.
 * Tenants and units are searched on the server (name, phone, unit number), quietly: no top bar, no toast.
 */
export function QuickSearch({ pages, onJump, autoFocus = false }: {
  pages: { key: string; name: string; words: string }[];   // the pages this person may open, with words to find them by
  onJump: (j: Jump) => void;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { // "/" and Ctrl K / ⌘K focus the field, unless the person is typing somewhere else
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"]');
      if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); input.current?.focus(); input.current?.select(); }
      else if (e.key === '/' && !typing) { e.preventDefault(); input.current?.focus(); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  useEffect(() => { // close when clicking elsewhere
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  useEffect(() => {
    const term = q.trim().toLowerCase();
    if (!term) { setHits([]); return; }
    const pageHits: Hit[] = pages
      .filter((p) => p.name.toLowerCase().includes(term) || p.words.split(' ').some((w) => w.startsWith(term)))
      .slice(0, 4)
      .map((p) => ({ key: `p-${p.key}`, group: 'Pages', label: p.name, sub: 'Open the page', jump: { kind: 'page', page: p.key } }));
    setHits(pageHits);
    setActive(0);
    if (term.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      const [ts, us] = await Promise.all([
        api<Tenant[]>(`/tenants${qs({ search: q.trim() })}`, { quiet: true }).catch(() => [] as Tenant[]),
        api<Unit[]>(`/units${qs({ search: q.trim() })}`, { quiet: true }).catch(() => [] as Unit[]),
      ]);
      if (!live) return;
      setHits([
        ...pageHits,
        ...ts.slice(0, 5).map((x): Hit => ({ key: `t-${x.id}`, group: 'Tenants', label: x.fullName,
          sub: [x.leases.map((l) => l.unitNumber).join(', '), x.phone].filter(Boolean).join(' · '), jump: { kind: 'tenant', name: x.fullName } })),
        ...us.slice(0, 5).map((x): Hit => ({ key: `u-${x.id}`, group: 'Units', label: `Unit ${x.unitNumber}`,
          sub: [x.floorName, x.tenantName ?? x.status.replace(/_/g, ' ')].join(' · '), jump: { kind: 'unit', unitNumber: x.unitNumber } })),
      ]);
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, pages]);

  const choose = (h: Hit) => { onJump(h.jump); setQ(''); setOpen(false); input.current?.blur(); };
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(hits.length - 1, a + 1)); setOpen(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); choose(hits[active]); }
    else if (e.key === 'Escape') { if (q) setQ(''); else input.current?.blur(); setOpen(false); }
  };
  const showList = open && q.trim() !== '';
  return (
    <div className="qsearch" ref={box}>
      <input ref={input} type="search" value={q} autoFocus={autoFocus} placeholder="Search tenants, units, pages…" aria-label="Search tenants, units and pages"
        role="combobox" aria-expanded={showList} aria-controls="qsearch-list" aria-autocomplete="list"
        aria-activedescendant={showList && hits[active] ? `qs-${hits[active].key}` : undefined}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
      <kbd aria-hidden="true">/</kbd>
      {showList && (
        <div className="qsearch-pop" id="qsearch-list" role="listbox" aria-label="Results">
          {hits.length === 0 && <div className="qs-empty">{q.trim().length < 2 ? 'Keep typing…' : 'Nothing found'}</div>}
          {hits.map((h, i) => (
            <div key={h.key}>
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="qs-group">{h.group}</div>}
              <button id={`qs-${h.key}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(h)}>
                <b>{h.label}</b><small>{h.sub}</small>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
