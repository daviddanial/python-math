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

export interface Me { user: { username: string; role: string }; company: { name: string; today: string }; building: { code: string } | null; todayEth: string }
/** Who is signed in, and where: asked once per login, for the menu and for every page that needs the building. */
let me: { token: string | null; answer: Promise<Me> } | null = null;
export function getMe(): Promise<Me> {
  const token = getToken();
  if (!me || me.token !== token) {
    const mine = { token, answer: api<Me>('/me') };
    mine.answer.catch(() => { if (me === mine) me = null; });   // failed: the next one asks again
    me = mine;
  }
  return me.answer;
}
/** Code of the building this deployment manages (BUILDING_CODE on the server). */
export const currentBuilding = (): Promise<string> => getMe().then((m) => m.building?.code ?? 'destabet');
/** api() for a path under /buildings/<current building>. */
export const buildingApi = <T,>(path: string, init: ApiInit = {}) =>
  currentBuilding().then((b) => api<T>(`/buildings/${b}${path}`, init));
