import { api } from './client.ts';

/** Whose an account is and who sees it: what an account's sheet changes. */
export interface AccountPeople {
  personId: number | null;
  /** Only you see it. */
  onlyMe: boolean;
}

/** Saves what changed. A private account is always yours, which the server sees to. */
export async function saveAccountPeople(accountId: string, before: AccountPeople, now: AccountPeople): Promise<void> {
  if (now.onlyMe !== before.onlyMe) {
    await api(`/accounts/${encodeURIComponent(accountId)}/private`, { method: 'PUT', body: { private: now.onlyMe } });
  }
  if (!now.onlyMe && now.personId !== before.personId) {
    await api(`/accounts/${encodeURIComponent(accountId)}/person`, {
      method: 'PUT',
      body: { person_id: now.personId },
    });
  }
}
