import { useEffect, useEffectEvent, useState } from 'react';
import type { PaybackMatch } from '../../../shared/types/owed.ts';
import { api } from '../api/client.ts';
import { store } from '../utils/storage.ts';
import { useApi } from './useApi.ts';

// The pairs you said no to, on this phone. Only the newest are kept.
const DISMISSED_KEY = 'owed.not_this';
const DISMISSED_KEPT = 200;

const isSamePair = (a: PaybackMatch, b: PaybackMatch) =>
  a.split_id === b.split_id && a.transaction_id === b.transaction_id;
const keyOf = (m: PaybackMatch) => `${m.split_id}:${m.transaction_id}`;
const readDismissed = () => store.get(DISMISSED_KEY).split('\n').filter(Boolean);

/** The best guess for each payment and each part, best first: a payment is asked about for one part at a time. `first` is a payment that goes before the others. */
export function pickMatches(matches: PaybackMatch[], dismissed: string[], first?: string | null): PaybackMatch[] {
  const picks: PaybackMatch[] = [];
  const isFirst = (m: PaybackMatch) => Number(m.transaction_id === first);
  for (const m of [...matches].sort((a, b) => isFirst(b) - isFirst(a))) {
    if (dismissed.includes(keyOf(m))) continue;
    if (picks.some((p) => p.split_id === m.split_id || p.transaction_id === m.transaction_id)) continue;
    picks.push(m);
  }
  return picks;
}

// Money that came in and may be what someone owes you ("Is this Sam's $90?"), without what you said no to.
// `first` is the payment to ask about first. It looks again when you come back to the app: a payment may
// have come in, and a notification about it opens the page you were on.
export function usePaybackMatches(first?: string | null) {
  const { data, error, reload } = useApi<PaybackMatch[]>(() => api('/owed/matches'), []);
  const [dismissed, setDismissed] = useState(readDismissed);
  const lookAgain = useEffectEvent(() => {
    if (document.visibilityState === 'visible') reload();
  });
  useEffect(() => {
    document.addEventListener('visibilitychange', lookAgain);
    return () => document.removeEventListener('visibilitychange', lookAgain);
  }, []);
  // What is on screen counts too: storage can be missing (private browsing).
  const all = () => [...new Set([...readDismissed(), ...dismissed])];
  const change = (next: string[]) => {
    store.set(DISMISSED_KEY, next.slice(-DISMISSED_KEPT).join('\n'));
    setDismissed(next);
  };
  return {
    /** The pair as it is now, or undefined once it is linked, settled or dismissed. */
    find: (m: PaybackMatch) => data?.find((d) => isSamePair(d, m) && !dismissed.includes(keyOf(d))),
    matches: pickMatches(data ?? [], dismissed, first),
    loaded: data !== null || error !== null,
    error,
    reload,
    dismiss: (m: PaybackMatch) => change([...all(), keyOf(m)]),
    askAgain: (m: PaybackMatch) => change(all().filter((key) => key !== keyOf(m))),
  };
}
