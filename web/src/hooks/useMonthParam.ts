import type { Navigate } from '../App.tsx';

const MONTH = /^\d{4}-\d{2}$/;

/**
 * The month a screen shows, kept in its address (?month=) so that coming back to the screen finds the
 * same month. Without one, or past `max`, it is `usual`. Another month takes the place of the one
 * before it: Back leaves the screen instead of going through the months you looked at.
 */
export function useMonthParam({
  tab,
  params,
  navigate,
  usual,
  max,
}: {
  tab: string;
  params: URLSearchParams;
  navigate: Navigate;
  usual: string;
  max?: string;
}): [string, (month: string) => void] {
  const asked = params.get('month') ?? '';
  const month = MONTH.test(asked) && (!max || asked <= max) ? asked : usual;
  return [month, (m) => navigate(tab, { ...Object.fromEntries(params), month: m }, { replace: true })];
}
