// Working out what SimpleFIN doesn't say: what kind of account one is, and which posted charge
// took a pending one's place.
import { createHash } from 'node:crypto';
import { PENDING_MATCH_DAYS, PENDING_MAX_TIP } from '../../config/constants.ts';
import { daysBetween } from '../../utils/dates.ts';
import { toCents } from '../../utils/money.ts';
import { merchantKey } from '../planning/recurring-service.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { MovedTransactionMatch } from '../../db/types/simplefin-moved-transaction.ts';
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

type IsSame = (arrived: Moved, here: Moved) => boolean;
const nameKey = (t: Moved): string => merchantKey({ merchant_name: null, name: t.name }) || t.name;
const DAY_OFFSETS = [0, -1, 1];

/**
 * The transactions here that each arriving one is, from before their account got new ids. Each is
 * used once, and matched by amount and:
 * - the day and description, or the day and merchant. When the ones that don't repeat line up better a
 *   day off (the bank's times or the time zone changed), that day instead;
 * - the merchant a day off, as when the bank corrects a date. For one that repeats, not from before
 *   the first arriving day: a daily fare the day after is another one;
 * - the day alone, while that has found more than the descriptions have, now and before: the bank
 *   writes its descriptions another way. Otherwise another merchant is another transaction.
 */
export function matchMovedTransactions(
  arrived: Moved[],
  here: (Moved & { new_id: string | null; by_day_only: number })[],
): MovedTransactionMatch[] {
  if (!arrived.length) return [];
  const byCents = Map.groupBy(
    here.filter((h) => !h.new_id),
    (t) => toCents(t.amount),
  );
  // Tries each step on all of `list` before the next one, passing over those `taken` has.
  const matchAll = (list: Moved[], steps: IsSame[], taken = new Map<Moved, Moved>()): Map<Moved, Moved> => {
    const used = new Set(taken.values());
    const matches = new Map<Moved, Moved>();
    for (const isSame of steps) {
      for (const a of list) {
        if (matches.has(a) || taken.has(a)) continue;
        const found = byCents.get(toCents(a.amount))?.find((h) => !used.has(h) && isSame(a, h));
        if (!found) continue;
        used.add(found);
        matches.set(a, found);
      }
    }
    return matches;
  };
  const isOff = (a: Moved, h: Moved, days: number) => daysBetween(a.date, h.date) === days;
  const sameMerchant = (a: Moved, h: Moved) => nameKey(a) === nameKey(h);
  const lineUp = (days: number): IsSame[] => [
    (a, h) => isOff(a, h, days) && a.name === h.name,
    (a, h) => isOff(a, h, days) && sameMerchant(a, h),
  ];

  // Which day is right shows in what came once, two of them or more; what repeats, like a daily fare,
  // lines up on many days, so it only has to agree.
  const key = (t: Moved) => `${toCents(t.amount)} ${nameKey(t)}`;
  const arrivedByKey = Map.groupBy(arrived, key);
  const hereByKey = Map.groupBy(here, key);
  const repeats = (t: Moved) => (arrivedByKey.get(key(t))?.length ?? 0) > 1 || (hereByKey.get(key(t))?.length ?? 0) > 1;
  const [often, once] = [arrived.filter(repeats), arrived.filter((a) => !repeats(a))];
  const fits = DAY_OFFSETS.map((days) => ({
    days,
    once: matchAll(once, lineUp(days)).size,
    often: matchAll(often, lineUp(days)).size,
  }));
  const [onTheDay] = fits;
  const best = fits.reduce((a, b) => (b.once > Math.max(a.once, 1) && b.often >= onTheDay.often ? b : a)).days;

  const first = arrived.map((a) => a.date).reduce((a, b) => (a < b ? a : b));
  const byName = matchAll(arrived, [
    ...lineUp(best),
    ...lineUp(0),
    (a, h) => (h.date >= first || !repeats(a)) && Math.abs(daysBetween(a.date, h.date)) === 1 && sameMerchant(a, h),
  ]);
  const byDay = matchAll(arrived, [(a, h) => isOff(a, h, 0)], byName);
  const before = here.filter((h) => h.new_id);
  const beforeByDay = before.filter((h) => h.by_day_only).length;
  const isRewritten = byDay.size + beforeByDay > byName.size + before.length - beforeByDay;
  const toMatches = (list: Map<Moved, Moved>, byDayOnly: boolean) =>
    [...list].map(([a, h]) => ({
      transaction_id: h.transaction_id,
      new_id: a.transaction_id,
      by_day_only: byDayOnly,
    }));
  return [...toMatches(byName, false), ...(isRewritten ? toMatches(byDay, true) : [])];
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
