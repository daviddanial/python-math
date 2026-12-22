import { useCallback, useEffect, useState } from 'react';

/** Load data from the API; `reload()` re-runs it. An answer that says the same as the last one keeps the same object, so nothing is worked out or drawn again for it. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  useEffect(() => {
    let live = true;
    setError(null);
    run().then((d) => live && setData((was) => (was !== null && JSON.stringify(was) === JSON.stringify(d) ? was : d))).catch((e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [run, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}
