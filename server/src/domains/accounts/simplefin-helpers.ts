// Working out what SimpleFIN doesn't say: what kind of account one is, and which posted charge
// took a pending one's place.
import { PENDING_MATCH_DAYS, PENDING_MAX_TIP } from '../../config/constants.ts';
import { daysBetween } from '../../utils/dates.ts';
import { toCents } from '../../utils/money.ts';
import { merchantKey } from '../planning/recurring-service.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { TransactionRow } from '../../db/types/transaction.ts';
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

type Charge = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name'>;
type Pair = { gone: Charge; arrived: Charge; days: number; sameName: boolean; sameAmount: boolean };

// The pairs whose two charges are in no other pair.
function onlyChoices(pairs: Pair[]): Pair[] {
  const uses = new Map<Charge, number>();
  for (const c of pairs.flatMap((p) => [p.gone, p.arrived])) uses.set(c, (uses.get(c) ?? 0) + 1);
  return pairs.filter((p) => uses.get(p.gone) === 1 && uses.get(p.arrived) === 1);
}

/**
 * Pairs each pending charge that is gone with the transaction that replaced it, each used once and
 * at most a few days apart. The same description and amount wins, the closest day first; then the
 * same description with a little more on it, as for a tip; then the same amount under another
 * description, unless `sameNameOnly`. The last two only when there is a single choice. A charge posts
 * after it was made, give or take a day of time zones.
 */
export function matchReplacedCharges(
  gone: Charge[],
  arrived: Charge[],
  { sameNameOnly = false }: { sameNameOnly?: boolean } = {},
): ReplacedCharge[] {
  const used = new Set<Charge>();
  const replaced: ReplacedCharge[] = [];
  const isFree = (p: Pair) => !used.has(p.gone) && !used.has(p.arrived);
  const take = (pairs: Pair[]) => {
    for (const p of pairs) {
      if (!isFree(p)) continue;
      used.add(p.gone).add(p.arrived);
      replaced.push({ transaction_id: p.arrived.transaction_id, pending_transaction_id: p.gone.transaction_id });
    }
  };
  const keyOf = new Map([...gone, ...arrived].map((c) => [c, merchantKey({ name: c.name, merchant_name: null })]));
  const near: Pair[] = [];
  for (const g of gone) {
    for (const a of arrived) {
      const sameName = keyOf.get(g) === keyOf.get(a);
      const sameAmount = toCents(g.amount) === toCents(a.amount);
      if (!sameName && (sameNameOnly || !sameAmount)) continue;
      const days = daysBetween(g.date, a.date);
      if (days >= -1 && days <= PENDING_MATCH_DAYS) near.push({ gone: g, arrived: a, days, sameName, sameAmount });
    }
  }
  const isTipped = ({ gone: g, arrived: a }: Pair) =>
    g.amount > 0 && a.amount > g.amount && a.amount <= g.amount * (1 + PENDING_MAX_TIP);
  take(near.filter((p) => p.sameName && p.sameAmount).sort((x, y) => Math.abs(x.days) - Math.abs(y.days)));
  take(onlyChoices(near.filter((p) => isFree(p) && p.sameName && isTipped(p))));
  take(onlyChoices(near.filter((p) => isFree(p) && p.sameAmount)));
  return replaced;
}
