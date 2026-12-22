// The app's look (Settings → Look): building-coloured theme, button style, status tags and table density,
// set by the admin for everyone. Applied as <html data-theme=… data-buttons=… data-tags=… data-density=…>;
// remembered on the device so the next start does not flash.
export type Theme = 'classic' | 'glass' | 'copper_night' | 'aluminium' | 'green_band';
export type ButtonStyle = 'solid' | 'tonal' | 'ghost';
export type TagStyle = 'dash' | 'pill' | 'dot' | 'solid';
export type Density = 'compact' | 'comfy';
export interface Look { theme: Theme; buttonStyle: ButtonStyle; tagStyle: TagStyle; density: Density }

export const THEMES: { key: Theme; name: string; note: string; swatch: string[] }[] = [
  { key: 'glass', name: 'Curtain Glass', note: 'Teal glass, white frames, a copper line. Light and calm. (your pick)', swatch: ['#123a3d', '#1f6f74', '#e0eeee', '#c98a5e', '#eef2f2'] },
  { key: 'copper_night', name: 'Copper Night', note: 'Dark like the slab edges at dusk; copper is the one bright colour.', swatch: ['#0a0d0e', '#161c1d', '#d08a5a', '#4fb0ad', '#e6ecec'] },
  { key: 'aluminium', name: 'Aluminium', note: 'White and graphite, almost no colour. Very clear for long tables.', swatch: ['#fafafa', '#121314', '#eceeef', '#1f5c63', '#f4f5f5'] },
  { key: 'green_band', name: 'Green Band', note: 'The green glazed band; close to the old system’s green.', swatch: ['#1d5644', '#2b7d62', '#e1f1e9', '#e9c46a', '#f1f5f3'] },
  { key: 'classic', name: 'Classic blue', note: 'The look until now, for comparison.', swatch: ['#ffffff', '#2f5fb3', '#eaf0fb', '#1d2330', '#f4f6fa'] },
];
export const BUTTON_STYLES: { key: ButtonStyle; name: string; note: string }[] = [
  { key: 'tonal', name: 'Tonal', note: 'Main action solid, the others soft tinted (your pick)' },
  { key: 'ghost', name: 'Outline', note: 'Main action solid, the others outlined' },
  { key: 'solid', name: 'Solid', note: 'Every button filled (as before)' },
];
export const TAG_STYLES: { key: TagStyle; name: string; note: string }[] = [
  { key: 'dash', name: 'Dash', note: 'A short coloured dash before the word; late flags keep their red (your pick)' },
  { key: 'pill', name: 'Soft pill', note: 'Tinted pill with coloured text' },
  { key: 'dot', name: 'Dot', note: 'A coloured dot and plain text: the calmest tables' },
  { key: 'solid', name: 'Solid', note: 'Filled colour, white text: the loudest' },
];
export const DENSITIES: { key: Density; name: string; note: string }[] = [
  { key: 'compact', name: 'Compact', note: 'About 18 rows on a laptop; good for accountants and long reports (your pick)' },
  { key: 'comfy', name: 'Comfortable', note: 'About 12 rows on a laptop; easier to read and tap' },
];

export const DEFAULT_LOOK: Look = { theme: 'glass', buttonStyle: 'tonal', tagStyle: 'dash', density: 'compact' };
/** Fills in what an older server or an older saved look does not have yet. */
export const fullLook = (l: Partial<Look> | null | undefined): Look => ({ ...DEFAULT_LOOK, ...Object.fromEntries(Object.entries(l ?? {}).filter(([, v]) => v)) });
export const sameLook = (a: Look, b: Look) => a.theme === b.theme && a.buttonStyle === b.buttonStyle && a.tagStyle === b.tagStyle && a.density === b.density;

const KEY = 'destabet.look';
export function applyLook(l: Look, remember = true) {
  const d = document.documentElement.dataset;
  d.theme = l.theme; d.buttons = l.buttonStyle; d.tags = l.tagStyle; d.density = l.density;
  const meta = document.querySelector('meta[name="theme-color"]') ?? Object.assign(document.createElement('meta'), { name: 'theme-color' });
  meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--side-bg').trim() || '#123a3d');
  if (!meta.parentNode) document.head.appendChild(meta);
  if (remember) localStorage.setItem(KEY, JSON.stringify(l));
}
export const savedLook = (): Look => {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (l?.theme && l?.buttonStyle) return fullLook(l); } catch { /* first visit */ }
  return DEFAULT_LOOK;
};
/** At start: the remembered look at once, then the admin's current choice from the server. */
export function initLook() {
  applyLook(savedLook());
  fetch('/api/v1/public/branding').then((r) => (r.ok ? r.json() : null)).then((b) => b?.look && applyLook(fullLook(b.look))).catch(() => {});
}
