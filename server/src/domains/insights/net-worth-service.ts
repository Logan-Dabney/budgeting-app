// Net worth = bank and brokerage balances, plus things you own like your home,
// minus credit cards and loans.
import { fromSqliteUtcTime } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { ACCOUNT_ADDED_DATES_FROM, INVESTMENT_ACCOUNT_TYPES, PRIVATE_FROM_START } from '../../config/constants.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { INetWorthSnapshotStore } from '../../db/interfaces/net-worth-snapshot-store.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';
import type { INetWorthService } from './interfaces/net-worth-service.ts';
import type { NetWorthSnapshotRow } from '../../db/types/net-worth-snapshot.ts';
import type { AddedAccount, NetWorth, NetWorthChange, NetWorthHistory, RecordedNetWorth } from './types/net-worth.ts';

export class NetWorthService implements INetWorthService {
  #readonlyAccountStore: IReadonlyAccountStore;
  #netWorthSnapshotStore: INetWorthSnapshotStore;
  #dateService: IReadonlyDateService;

  constructor({
    readonlyAccountStore,
    netWorthSnapshotStore,
    dateService,
  }: {
    readonlyAccountStore: IReadonlyAccountStore;
    netWorthSnapshotStore: INetWorthSnapshotStore;
    dateService: IReadonlyDateService;
  }) {
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#netWorthSnapshotStore = netWorthSnapshotStore;
    this.#dateService = dateService;
  }

  getCurrentNetWorth(): NetWorth {
    const accounts = this.#readonlyAccountStore.getSharedAccounts();
    let cash = 0,
      investments = 0,
      other = 0,
      liabilities = 0,
      home = 0,
      mortgage = 0;
    for (const a of accounts) {
      const bal = a.balance_current ?? 0;
      if (a.type === 'other' && a.subtype === 'property') home += bal;
      if (a.type === 'loan' && a.subtype === 'mortgage') mortgage += bal;
      if (a.type === 'depository') cash += bal;
      else if (a.type !== null && (INVESTMENT_ACCOUNT_TYPES as readonly string[]).includes(a.type)) investments += bal;
      else if (a.type === 'credit' || a.type === 'loan') liabilities += bal;
      else other += bal;
    }
    return {
      cash: round2(cash),
      investments: round2(investments),
      other_assets: round2(other),
      liabilities: round2(liabilities),
      net_worth: round2(cash + investments + other - liabilities),
      // Part of other_assets and liabilities above; shown on their own, not stored in snapshots.
      home_value: round2(home),
      home_equity: home > 0 ? round2(home - mortgage) : null,
    };
  }

  recordNetWorth(date: string): RecordedNetWorth | null {
    // Nothing to record before the first account. After the last one went private, there is: it left net worth.
    if (
      this.#readonlyAccountStore.countSharedAccounts() === 0 &&
      !this.#readonlyAccountStore.getAccountsMadePrivate(PRIVATE_FROM_START, date).length
    )
      return null;
    const { home_value: _h, home_equity: _e, ...nw } = this.getCurrentNetWorth();
    this.#netWorthSnapshotStore.upsertNetWorthSnapshot({
      date,
      cash: nw.cash,
      investments: nw.investments,
      other_assets: nw.other_assets,
      liabilities: nw.liabilities,
      net_worth: nw.net_worth,
    });
    return { date, ...nw };
  }

  getNetWorthHistory(fromDate: string): NetWorthHistory {
    const points = this.#netWorthSnapshotStore.getNetWorthSnapshotsFrom(fromDate);
    const current = this.getCurrentNetWorth();
    const first = points[0];
    return {
      current,
      points,
      change: first ? round2(current.net_worth - first.net_worth) : 0,
      since: first?.date ?? null,
      accounts_added: first ? this.#getAccountsAddedAfter(first.date) : [],
      went_private: first
        ? this.#readonlyAccountStore.getAccountsMadePrivate(first.date, this.#dateService.getToday())
        : [],
    };
  }

  // Net worth at the start and end of a month or a year, from the daily snapshots. The
  // start is the last snapshot before `from` (or the first one after it, when
  // history starts in between); the end is the last one up to `to`.
  getNetWorthChange(from: string, to: string): NetWorthChange | null {
    const snapshots = this.#netWorthSnapshotStore;
    const before = snapshots.getLastNetWorthSnapshotBefore(from) ?? snapshots.getFirstNetWorthSnapshotBetween(from, to);
    const after = snapshots.getLastNetWorthSnapshotOnOrBefore(to);
    if (!before || !after || after.date <= before.date) return null;
    const pick = (s: NetWorthSnapshotRow): NetWorthSnapshotRow => ({
      date: s.date,
      net_worth: s.net_worth,
      cash: s.cash,
      investments: s.investments,
      other_assets: s.other_assets,
      liabilities: s.liabilities,
    });
    const start = pick(before);
    const end = pick(after);
    const delta = (k: 'net_worth' | 'cash' | 'investments' | 'other_assets') => round2(end[k] - start[k]);
    return {
      start,
      end,
      change: delta('net_worth'),
      cash_change: delta('cash'),
      investments_change: delta('investments'),
      other_change: delta('other_assets'),
      // Positive when you owe less.
      debt_paid_down: round2(start.liabilities - end.liabilities),
      went_private: this.#readonlyAccountStore.getAccountsMadePrivate(start.date, end.date),
    };
  }

  getAccountsAddedBetween(after: string, to: string): AddedAccount[] {
    const unknown =
      after < ACCOUNT_ADDED_DATES_FROM
        ? this.#readonlyAccountStore
            .getSharedAccounts()
            .flatMap((a) => (a.added_at ? [] : [{ name: a.name, date: null }]))
        : [];
    return [...this.#getAccountsAddedAfter(after).filter((a) => a.date <= to), ...unknown];
  }

  // One added on `date` itself is in that day's snapshot, which is recorded again as accounts come in.
  #getAccountsAddedAfter(date: string): NetWorthHistory['accounts_added'] {
    return this.#readonlyAccountStore
      .getSharedAccounts()
      .flatMap((a) =>
        a.added_at ? [{ name: a.name, date: this.#dateService.getLocalParts(fromSqliteUtcTime(a.added_at)).date }] : [],
      )
      .filter((a) => a.date > date)
      .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  }
}
