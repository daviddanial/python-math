// "After saving: both" (owner's pick): a toast for quick saves (bottom right, goes away by itself) and, on pages
// where there is something to read ("SMS sent to 12 tenants"), a green line on the page as well.
export interface ToastItem { id: number; text: string; kind: 'ok' | 'error' }
type Listener = (items: ToastItem[]) => void;
let items: ToastItem[] = [];
let next = 1;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l(items));

export function toast(text: string, kind: ToastItem['kind'] = 'ok', ms = 3500) {
  const id = next++;
  items = [...items.slice(-2), { id, text, kind }];   // at most 3 on screen
  emit();
  setTimeout(() => dismissToast(id), ms);
}
export function dismissToast(id: number) { items = items.filter((t) => t.id !== id); emit(); }
export function onToasts(l: Listener) { listeners.add(l); l(items); return () => { listeners.delete(l); }; }

/** The words for a save, from the request: specific where it matters, "Saved" / "Deleted" otherwise. */
const WORDS: [RegExp, string][] = [
  [/\/rent-payments$/, 'Rent payment saved'], [/\/bill-payments$/, 'Bill payment saved'], [/\/charges\/\d+\/pay$/, 'Payment saved'],
  [/\/documents$/, 'Document uploaded'], [/\/assign$/, 'Item given out'], [/\/return$/, 'Item returned'],
  [/^\/parking$/, 'Car checked in'], [/\/exit$/, 'Car checked out'], [/\/revoke$/, 'QR code stopped'], [/^\/sms\/\d+\/cancel$/, 'SMS cancelled'],
  [/^\/sms\/run$/, 'Reminders sent'], [/^\/sms\/test$/, 'Test SMS sent'], [/^\/penalties\/generate$/, 'Punishments updated'],
  [/^\/settings\/look$/, 'Look saved'], [/^\/tenants$/, 'Tenant added'],
];
export function saveWords(method: string, path: string): string {
  const p = path.split('?')[0];
  const hit = WORDS.find(([re]) => re.test(p));
  if (hit) return hit[1];
  return method === 'DELETE' ? 'Deleted' : 'Saved';
}
