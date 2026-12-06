import { useEffect, useState, useCallback, useRef } from 'react';

// Load data from the API with loading and error state.
// Only the latest request counts: when deps change (flipping months quickly),
// a slower, older answer that arrives late is ignored.
export function useApi(loader, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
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
      .catch((error) => {
        if (current()) setState((s) => ({ ...s, error, loading: false }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}
