import type { Branding } from './types';
import type { Look } from './look';

/**
 * What the first page needs, asked for once and as early as possible, so that nothing waits in a row that can come side by side.
 * index.html already asks for the company while the app's code is on its way; the building's file starts as soon as its address
 * is known and does not wait for the 3D code (three/loadModel.ts takes it over).
 */
export type Company = Branding & { look?: Partial<Look> };
let company: Promise<Company | null> | null = null;
export const firstCompany = () => (company ??= fetch('/api/v1/public/branding').then((r) => (r.ok ? r.json() as Promise<Company> : null)).catch(() => null));

const early = new Map<string, Promise<Response | null>>();
/** Starts a download whose reader is not here yet. */
export function fetchEarly(url: string) { if (!early.has(url)) early.set(url, fetch(url).catch(() => null)); }
/** Hands it over (once): null = nothing was started, or it failed. */
export function takeEarly(url: string) { const r = early.get(url); early.delete(url); return r ?? Promise.resolve(null); }
