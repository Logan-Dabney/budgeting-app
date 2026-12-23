import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import type { DependencyList } from 'react';
import { toError } from '../utils/errors.ts';

// Load data from the API with loading and error state.
// Only the latest request counts: when deps change (flipping months quickly),
// a slower, older answer that arrives late is ignored.
export function useApi<T>(loader: () => Promise<T>, deps: DependencyList) {
  const [state, setState] = useState<{ data: T | null; error: Error | null; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current = -1;
    },
    [],
  );
  const load = useCallback(() => {
    const id = ++latest.current;
    const current = () => latest.current === id;
    setState((s) => ({ ...s, loading: true, error: null }));
    return loader()
      .then((data) => {
        if (current()) setState({ data, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (current()) setState((s) => ({ ...s, error: toError(err), loading: false }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
  // Always the newest loader, so an Undo kept from an earlier filter reloads what is shown now.
  const newest = useRef(load);
  useLayoutEffect(() => {
    newest.current = load;
  }, [load]);
  const reload = useCallback(() => newest.current(), []);
  return { ...state, reload };
}
