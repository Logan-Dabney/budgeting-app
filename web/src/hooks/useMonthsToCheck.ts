import type { MonthToCheck } from '../../../shared/types/transactions.ts';
import { api } from '../api/client.ts';
import { useApi } from './useApi.ts';

// The last answer, so the card to check is in its place at once when Activity shows another month.
let known: MonthToCheck[] | undefined;

/** How many of the app's categories are to check, last month and this one. `ready` once known, or if asking failed. */
export function useMonthsToCheck() {
  const { data, error, reload } = useApi<MonthToCheck[]>(async () => {
    known = await api('/transactions/to-check');
    return known ?? [];
  }, []);
  const months = data ?? known;
  return { months: months ?? [], ready: Boolean(months || error), reload };
}
