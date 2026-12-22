// Working out what SimpleFIN doesn't say: what kind of account one is, and which posted charge
// took a pending one's place.
import { createHash } from 'node:crypto';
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

/** An id of ours, since SimpleFIN's are unique only within a connection or an account. */
export const makeSimplefinId = (...parts: string[]): string =>
  `sfin-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`;

/** The same bank, however its name is written. */
export const bankKey = (name: string | null | undefined): string =>
  (name ?? '')
    .toLowerCase()
    .replace(/\b(the|bank|banking|online|n\.?a)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, '') || (name ?? '').trim().toLowerCase();

type Moved = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name'>;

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
 * The transactions here that each arriving one is, from before their account got new ids: the same
 * day, amount and description first, then without the description, then a day off, as when the bank
 * corrects a date. Each is used once.
 */
export function matchMovedTransactions(arrived: Moved[], here: Moved[]): { transaction_id: string; new_id: string }[] {
  const byCents = Map.groupBy(here, (t) => toCents(t.amount));
  const used = new Set<Moved>();
  const matches = new Map<Moved, Moved>();
  const steps: ((a: Moved, h: Moved) => boolean)[] = [
    (a, h) => a.date === h.date && a.name === h.name,
    (a, h) => a.date === h.date,
    (a, h) => a.name === h.name && Math.abs(daysBetween(a.date, h.date)) === 1,
  ];
  for (const isSame of steps) {
    for (const a of arrived) {
      if (matches.has(a)) continue;
      const found = byCents.get(toCents(a.amount))?.find((h) => !used.has(h) && isSame(a, h));
      if (!found) continue;
      used.add(found);
      matches.set(a, found);
    }
  }
  return [...matches].map(([a, h]) => ({ transaction_id: h.transaction_id, new_id: a.transaction_id }));
}

type Charge = Pick<TransactionRow, 'transaction_id' | 'date' | 'authorized_date' | 'amount' | 'name' | 'pending'>;
type Pair = { pending: Charge; arrived: Charge; days: number; sameName: boolean; sameAmount: boolean };

// The pairs whose two charges are in no other pair.
function onlyChoices(pairs: Pair[]): Pair[] {
  const uses = new Map<Charge, number>();
  for (const c of pairs.flatMap((p) => [p.pending, p.arrived])) uses.set(c, (uses.get(c) ?? 0) + 1);
  return pairs.filter((p) => uses.get(p.pending) === 1 && uses.get(p.arrived) === 1);
}

// Days from the pending charge to the other: by when they were made if the bank says, else by date.
const daysApart = (pending: Charge, other: Charge): number =>
  pending.authorized_date && other.authorized_date
    ? daysBetween(pending.authorized_date, other.authorized_date)
    : daysBetween(pending.date, other.date);

function isNear(pending: Charge, other: Charge): boolean {
  const days = daysApart(pending, other);
  // It posts after it was made, give or take a day of time zones. One the bank gave no day has only
  // the day it was first seen, which can be late.
  return days >= (pending.authorized_date ? -1 : -PENDING_MATCH_DAYS) && days <= PENDING_MATCH_DAYS;
}

/**
 * Pairs each pending charge with the new transaction that takes its place, each used once and at most
 * a few days apart. `gone` are pending charges the bank stopped listing; `listed` ones are still
 * there, and pair only with a posted charge of the same description. In this order:
 * 1. the same description and amount, `gone` ones first and then the closest day;
 * 2. the same description with a little more on it, as for a tip, when there is a single choice;
 * 3. the same amount under another description, for a `gone` one and a posted charge, when there is a
 *    single choice. `earlier` are posted charges already there: one that fits as well means there
 *    isn't. Left out when `earlier` is.
 */
export function matchReplacedCharges({
  gone,
  listed = [],
  arrived,
  earlier,
}: {
  gone: Charge[];
  listed?: Charge[];
  arrived: Charge[];
  earlier?: Charge[];
}): ReplacedCharge[] {
  const used = new Set<Charge>();
  const replaced: ReplacedCharge[] = [];
  const isFree = (p: Pair) => !used.has(p.pending) && !used.has(p.arrived);
  const take = (pairs: Pair[]) => {
    for (const p of pairs) {
      if (!isFree(p)) continue;
      used.add(p.pending).add(p.arrived);
      replaced.push({ transaction_id: p.arrived.transaction_id, pending_transaction_id: p.pending.transaction_id });
    }
  };
  const keyOf = new Map([...gone, ...listed, ...arrived].map((c) => [c, merchantKey({ ...c, merchant_name: null })]));
  const arrivedIds = new Set(arrived.map((a) => a.transaction_id));
  const isListed = new Set(listed);
  const near: Pair[] = [];
  for (const pending of [...gone, ...listed]) {
    for (const a of arrived) {
      const sameName = keyOf.get(pending) === keyOf.get(a);
      const sameAmount = toCents(pending.amount) === toCents(a.amount);
      if ((!sameName && !sameAmount) || !isNear(pending, a)) continue;
      const days = daysApart(pending, a);
      // Another pending charge is the same one only when it was made the same day.
      if (a.pending && days !== 0) continue;
      if (isListed.has(pending)) {
        if (a.pending || !sameName) continue;
        // Both new at once: yesterday's coffee isn't today's.
        if (arrivedIds.has(pending.transaction_id) && days < 0) continue;
      }
      near.push({ pending, arrived: a, days, sameName, sameAmount });
    }
  }
  const isTipped = ({ pending, arrived: a }: Pair) =>
    pending.amount > 0 && a.amount > pending.amount && a.amount <= pending.amount * (1 + PENDING_MAX_TIP);
  take(
    near
      .filter((p) => p.sameName && p.sameAmount)
      .sort(
        (x, y) =>
          Number(isListed.has(x.pending)) - Number(isListed.has(y.pending)) || Math.abs(x.days) - Math.abs(y.days),
      ),
  );
  take(onlyChoices(near.filter((p) => isFree(p) && p.sameName && isTipped(p))));
  if (earlier) {
    take(
      onlyChoices(near.filter((p) => isFree(p) && !p.sameName && p.sameAmount && !p.arrived.pending)).filter(
        ({ pending }) => !earlier.some((e) => toCents(e.amount) === toCents(pending.amount) && isNear(pending, e)),
      ),
    );
  }
  return replaced;
}
