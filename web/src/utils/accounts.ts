// How linked accounts are grouped on screen.
import type { Item, LinkedAccount } from '../types/accounts.ts';

export type BankAccounts = {
  name: string;
  accounts: LinkedAccount[];
  /** What is wrong at this bank, each said once. */
  errors: string[];
};

/** A connection's accounts by bank. Only SimpleFIN has more than one bank in a connection. */
export function accountsByBank(item: Item, accounts: LinkedAccount[]): BankAccounts[] {
  const own = item.institution_name || 'Institution';
  const banks = new Map<string, LinkedAccount[]>(accounts.length ? [] : [[own, []]]);
  for (const a of accounts) {
    const name = (item.provider === 'simplefin' && a.institution_name) || own;
    banks.set(name, [...(banks.get(name) ?? []), a]);
  }
  return [...banks].map(([name, list]) => ({
    name,
    accounts: list,
    errors: [...new Set(list.flatMap((a) => (a.missing_since ? [] : (a.sync_error ?? []))))],
  }));
}
