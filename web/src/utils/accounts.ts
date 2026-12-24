// How linked accounts are grouped on screen.
import type { Item, LinkedAccount } from '../types/accounts.ts';

/** A connection's accounts by bank. Only SimpleFIN has more than one bank in a connection. */
export function accountsByBank(item: Item, accounts: LinkedAccount[]): { name: string; accounts: LinkedAccount[] }[] {
  const own = item.institution_name || 'Institution';
  const banks = new Map<string, LinkedAccount[]>(accounts.length ? [] : [[own, []]]);
  for (const a of accounts) {
    const name = (item.provider === 'simplefin' && a.institution_name) || own;
    banks.set(name, [...(banks.get(name) ?? []), a]);
  }
  return [...banks].map(([name, list]) => ({
    name,
    accounts: list,
  }));
}

/** What a SimpleFIN account's line says when it isn't up to date; null when it is. */
export const staleLabel = (a: LinkedAccount): string | null =>
  a.missing_since ? 'no longer sent by SimpleFIN' : a.sync_error ? 'not updating' : null;

/** Whether the account has everyday transactions (a bank account or a card), so Activity can list them. */
export const hasActivity = (a: { type?: string | null }) => a.type === 'depository' || a.type === 'credit';

/** Activity showing one account, every month. */
export const accountActivityHref = (accountId: string) =>
  `#/activity?${new URLSearchParams({ account_id: accountId, all: '1' })}`;
