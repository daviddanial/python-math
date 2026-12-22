import { startBusy } from './busy';
import { saveWords, toast } from './toast';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const TOKEN_KEY = 'destabet.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export interface ApiInit {
  method?: string;
  body?: unknown;
  /** Background refresh (e.g. the 3D status every minute): no top bar, no toast. */
  quiet?: boolean;
  /** Words for the toast after a save, or false for none. Default: "Saved" / "Deleted" / the words in toast.ts. */
  toast?: string | false;
}

export async function api<T = unknown>(path: string, init: ApiInit = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const end = init.quiet ? () => {} : startBusy();   // thin top bar while anything loads
  try {
    const res = await fetch(`/api/v1${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    if (res.status === 401 && path !== '/auth/login') { setToken(null); location.reload(); }
    const data = res.status === 204 ? undefined : await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? res.statusText);
    // a toast for every save (pages that have something to read also show a green line)
    if (method !== 'GET' && !init.quiet && init.toast !== false && !path.startsWith('/auth/')) toast(init.toast || saveWords(method, path));
    return data as T;
  } finally { end(); }
}

export const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** Code of the building this deployment manages (BUILDING_CODE on the server), from GET /me; cached per login. */
let buildingCache: { token: string | null; code: Promise<string> } | null = null;
export function currentBuilding(): Promise<string> {
  const token = getToken();
  if (!buildingCache || buildingCache.token !== token) {
    buildingCache = { token, code: api<{ building: { code: string } | null }>('/me').then((m) => m.building?.code ?? 'destabet') };
  }
  return buildingCache.code;
}
/** api() for a path under /buildings/<current building>. */
export const buildingApi = <T,>(path: string, init: ApiInit = {}) =>
  currentBuilding().then((b) => api<T>(`/buildings/${b}${path}`, init));
