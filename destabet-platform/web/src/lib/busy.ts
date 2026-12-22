// "While loading: thin top bar" (owner's pick): every API call and lazy page counts as work in progress; a thin
// progress line shows at the top while anything is loading. The old rows stay on screen until the new ones arrive.
type Listener = (n: number) => void;
let count = 0;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l(count));

/** Mark work as started; call the returned function once when it is done (safe to call twice). */
export function startBusy(): () => void {
  count += 1; emit();
  let done = false;
  return () => { if (done) return; done = true; count = Math.max(0, count - 1); emit(); };
}
export function trackBusy<T>(p: Promise<T>): Promise<T> {
  const end = startBusy();
  return p.finally(end);
}
export function onBusy(l: Listener) { listeners.add(l); l(count); return () => { listeners.delete(l); }; }
