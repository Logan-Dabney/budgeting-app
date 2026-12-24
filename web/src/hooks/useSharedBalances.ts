import { useContext } from 'react';
import type { SharedBalance } from '../../../shared/types/shared-costs.ts';
import { api } from '../api/client.ts';
import { PeopleContext } from './usePerson.ts';
import { useApi } from './useApi.ts';

/** Where you stand with everyone else who uses the app. Empty, and never asked for, while one person does. */
export function useSharedBalances() {
  const alone = useContext(PeopleContext).length < 2;
  return useApi<SharedBalance[]>(async () => (alone ? [] : api('/shared')), [alone]);
}
