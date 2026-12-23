import { useState } from 'react';
import { api } from '../api/client.ts';
import { currentSubscription } from '../api/push.ts';
import { useApi } from './useApi.ts';
import { useError } from './useError.ts';

/** Your other phones that get notifications, and turning those off (components/OtherPhones.tsx shows it). */
export function useOtherPhones() {
  const phones = useApi<string[]>(async () => {
    const all: { endpoint: string }[] = await api('/push/phones');
    const here = await currentSubscription().catch(() => null);
    return all.map((p) => p.endpoint).filter((endpoint) => endpoint !== here?.endpoint);
  }, []);
  const [busy, setBusy] = useState(false);
  const [turnedOff, setTurnedOff] = useState(false);
  const [error, setError] = useError();
  const others = phones.data ?? [];

  const turnOff = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const endpoint of others) await api('/push/unsubscribe', { method: 'POST', body: { endpoint } });
      setTurnedOff(true);
    } catch (err) {
      setError(err);
    } finally {
      await phones.reload();
      setBusy(false);
    }
  };

  return { count: others.length, busy, turnedOff, error: error ?? phones.error, turnOff };
}
