import { useState } from 'react';
import type { PaybackMatch } from '../../../shared/types/owed.ts';
import { api } from '../api/client.ts';
import { store } from '../utils/storage.ts';
import { useApi } from './useApi.ts';

// The pairs you said no to, on this phone. Only the newest are kept.
const DISMISSED_KEY = 'owed.not_this';
const DISMISSED_KEPT = 200;

const keyOf = (m: PaybackMatch) => `${m.split_id}:${m.transaction_id}`;
const readDismissed = () => store.get(DISMISSED_KEY).split('\n').filter(Boolean);

/** The best guess for each payment and each part, best first: a payment is asked about for one part at a time. */
export function pickMatches(matches: PaybackMatch[], dismissed: string[]): PaybackMatch[] {
  const picks: PaybackMatch[] = [];
  for (const m of matches) {
    if (dismissed.includes(keyOf(m))) continue;
    if (picks.some((p) => p.split_id === m.split_id || p.transaction_id === m.transaction_id)) continue;
    picks.push(m);
  }
  return picks;
}

// Money that came in and may be what someone owes you ("Is this Sam's $90?"), without what you said no to.
export function usePaybackMatches() {
  const { data, loading, error, reload } = useApi<PaybackMatch[]>(() => api('/owed/matches'), []);
  const [dismissed, setDismissed] = useState(readDismissed);
  const change = (next: string[]) => {
    store.set(DISMISSED_KEY, next.slice(-DISMISSED_KEPT).join('\n'));
    setDismissed(next);
  };
  return {
    matches: pickMatches(data ?? [], dismissed),
    loaded: data !== null || error !== null,
    loading,
    error,
    reload,
    dismiss: (m: PaybackMatch) => change([...readDismissed(), keyOf(m)]),
    askAgain: (m: PaybackMatch) => change(readDismissed().filter((key) => key !== keyOf(m))),
  };
}
