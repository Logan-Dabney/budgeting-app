import { useCallback, useState } from 'react';
import { useError } from './useError.ts';

// The state of a Save button that keeps its form open: saving while the request runs, then
// saved or an error. Show both beside the button, so the result is where you tapped. Call
// reset when the form changes again, so neither stands for values that aren't there any more.
export function useSave() {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useError();
  const save = useCallback(
    async (fn: () => Promise<void>) => {
      setSaving(true);
      setSaved(false);
      setError(null);
      try {
        await fn();
        setSaved(true);
      } catch (err) {
        setError(err);
      } finally {
        setSaving(false);
      }
    },
    [setError],
  );
  const reset = useCallback(() => {
    setSaved(false);
    setError(null);
  }, [setError]);
  return { saving, saved, error, save, reset };
}
