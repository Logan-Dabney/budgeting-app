import { api } from './client.ts';

/** Says whose an account is: a person's id, or null for everyone's. */
export const saveAccountPerson = (accountId: string, personId: number | null): Promise<unknown> =>
  api(`/accounts/${encodeURIComponent(accountId)}/person`, { method: 'PUT', body: { person_id: personId } });
