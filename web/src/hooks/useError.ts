import { useCallback, useState } from 'react';
import { toError } from '../utils/errors.ts';

// An error to show with ErrorNote. setError takes whatever a `catch` caught and stores it as
// an Error (toError); null or undefined clears it.
export function useError(): [Error | null, (err: unknown) => void] {
  const [error, setErrorState] = useState<Error | null>(null);
  const setError = useCallback((err: unknown) => setErrorState(err == null ? null : toError(err)), []);
  return [error, setError];
}
