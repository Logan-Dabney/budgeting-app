// How linked accounts are grouped on screen.
import { isDebt } from './format.ts';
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

/** Whether tapping a linked account has something to show: with several people, whose it is and who sees it, on every one. */
export const hasSheet = (a: LinkedAccount, severalPeople: boolean): boolean =>
  severalPeople || Boolean(a.private_from) || a.provider === 'simplefin' || isDebt(a);
