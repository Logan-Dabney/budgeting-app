// Working out what SimpleFIN doesn't say: what kind of account one is, and which posted charge
// took a pending one's place.
import { PENDING_MATCH_DAYS, PENDING_MAX_TIP } from '../../config/constants.ts';
import { daysBetween } from '../../utils/dates.ts';
import { toCents } from '../../utils/money.ts';
import { merchantKey } from '../planning/recurring-service.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { PendingTransaction } from '../../db/types/transaction.ts';
import type { ReplacedCharge, SimplefinAccountKind } from './types/simplefin.ts';

/** Only these bring in transactions: a brokerage's trades or a loan's payments aren't spending. */
export const keepsTransactions = (account: Pick<AccountRow, 'type'>): boolean =>
  account.type === 'depository' || account.type === 'credit';

// First match wins: "Mortgage" before "Loan", and "Roth IRA Savings" is an investment.
const NAME_WORDS: [RegExp, SimplefinAccountKind][] = [
  [/\bmortgage\b/i, 'mortgage'],
  [/\b(loans?|heloc|line of credit)\b/i, 'loan'],
  [
    /\b(ira|roth|401\s?\(?k\)?|403\s?\(?b\)?|457\s?\(?b\)?|529|brokerage|invest(ing|ment|ments)?|retirement)\b/i,
    'investment',
  ],
  [/\b(checking|chequing|share draft)\b/i, 'checking'],
  [/\b(savings?|money market|certificate|cd)\b/i, 'savings'],
  [/\b(card|visa|mastercard|amex|american express|discover it)\b/i, 'card'],
];

/** The kind an account's name suggests; 'other' when it says nothing. */
export const guessAccountKind = (name: string): SimplefinAccountKind =>
  NAME_WORDS.find(([words]) => words.test(name))?.[1] ?? 'other';

/**
 * Pairs each pending charge that is gone with the new transaction that replaced it, each used once:
 * first the same amount within a few days (the same description, then the closest day, wins), then
 * the same description with a little more on it, as for a tip, when there is only one choice.
 */
export function matchReplacedCharges(gone: PendingTransaction[], arrived: PendingTransaction[]): ReplacedCharge[] {
  const usedGone = new Set<string>();
  const usedArrived = new Set<string>();
  const pairs: ReplacedCharge[] = [];
  const pair = (g: PendingTransaction, a: PendingTransaction) => {
    usedGone.add(g.transaction_id);
    usedArrived.add(a.transaction_id);
    pairs.push({ transaction_id: a.transaction_id, pending_transaction_id: g.transaction_id });
  };
  const isFree = ({ g, a }: { g: PendingTransaction; a: PendingTransaction }) =>
    !usedGone.has(g.transaction_id) && !usedArrived.has(a.transaction_id);
  const near = gone.flatMap((g) =>
    arrived
      .map((a) => ({
        g,
        a,
        days: Math.abs(daysBetween(g.date, a.date)),
        renamed: Number(merchantKey({ ...g, merchant_name: null }) !== merchantKey({ ...a, merchant_name: null })),
      }))
      .filter((p) => p.days <= PENDING_MATCH_DAYS),
  );
  const exact = near
    .filter(({ g, a }) => toCents(g.amount) === toCents(a.amount))
    .sort((x, y) => x.renamed - y.renamed || x.days - y.days);
  for (const p of exact) if (isFree(p)) pair(p.g, p.a);

  const tipped = near.filter(
    (p) =>
      isFree(p) &&
      !p.renamed &&
      p.g.amount > 0 &&
      p.a.amount > p.g.amount &&
      p.a.amount <= p.g.amount * (1 + PENDING_MAX_TIP),
  );
  for (const p of tipped) {
    const choices = tipped.filter((o) => o.g === p.g || o.a === p.a);
    if (choices.length === 1) pair(p.g, p.a);
  }
  return pairs;
}
