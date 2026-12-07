// Net worth = bank and brokerage balances, plus things you own like your home,
// minus credit cards and loans.
import { round2 } from '../../utils/money.ts';
import { INVESTMENT_ACCOUNT_TYPES } from '../../config/constants.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { INetWorthSnapshotStore } from '../../db/interfaces/net-worth-snapshot-store.ts';
import type { INetWorthService } from './interfaces/net-worth-service.ts';
import type { NetWorth, NetWorthHistory, RecordedNetWorth } from './types/net-worth.ts';

export class NetWorthService implements INetWorthService {
  #readonlyAccountStore: IReadonlyAccountStore;
  #netWorthSnapshotStore: INetWorthSnapshotStore;

  constructor({
    readonlyAccountStore,
    netWorthSnapshotStore,
  }: {
    readonlyAccountStore: IReadonlyAccountStore;
    netWorthSnapshotStore: INetWorthSnapshotStore;
  }) {
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#netWorthSnapshotStore = netWorthSnapshotStore;
  }

  getCurrentNetWorth(): NetWorth {
    const accounts = this.#readonlyAccountStore.getAllAccounts();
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
    if (this.#readonlyAccountStore.countAccounts() === 0) return null;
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
    };
  }
}
