import { api } from '../api/client.ts';
import { useApi } from './useApi.ts';

// The last answer, so the arrows are right at once when a screen shows its month picker again.
let known: string | undefined;

/** The first month with a transaction ('YYYY-MM'); undefined until it's known, or if asking failed. */
export function useFirstMonth(): string | undefined {
  const { data } = useApi<{ month: string }>(async () => {
    const answer = await api('/first-month');
    known = answer.month;
    return answer;
  }, []);
  return data?.month ?? known;
}
