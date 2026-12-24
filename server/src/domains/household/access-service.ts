// Private accounts (issue #131): an id of something a person may not see becomes one that nothing has,
// before any route uses it (api/middleware/access.ts). It fails closed: only what is found and seen keeps its id.
import { MAX_BULK_TRANSACTIONS } from '../../config/constants.ts';
import { isObject } from '../../utils/values.ts';
import type { IReadonlyAccessReport } from '../../db/interfaces/access-report.ts';
import type { IReadonlyAccessService, SeenThing } from './interfaces/access-service.ts';

// No id of a bank's or the app's own starts like this, and as a number it is none at all.
const NOTHING = 'not-seen';

export class AccessService implements IReadonlyAccessService {
  #sees: Record<SeenThing, (id: string, viewerId: number) => boolean>;

  constructor({ accessReport }: { accessReport: IReadonlyAccessReport }) {
    this.#sees = {
      account: (id, viewerId) => accessReport.seesAccount(id, viewerId),
      transaction: (id, viewerId) => accessReport.seesTransaction(id, viewerId),
      receipt: (id, viewerId) => accessReport.seesReceipt(Number(id), viewerId),
      split: (id, viewerId) => accessReport.seesSplit(Number(id), viewerId),
      payback: (id, viewerId) => accessReport.seesPayback(Number(id), viewerId),
      link: (id, viewerId) => accessReport.seesLink(id, viewerId),
    };
  }

  getSeenId(thing: SeenThing, id: unknown, viewerId: number): string {
    return this.#sees[thing](String(id), viewerId) ? String(id) : NOTHING;
  }

  withSeenTransactions(rows: unknown, viewerId: number): unknown {
    if (!isBulk(rows)) return rows; // the service says what is wrong with it
    return rows.map((row, i) =>
      isObject(row) ? { ...row, transaction_id: this.#getSeenOneOfMany(row.transaction_id, i, viewerId) } : row,
    );
  }

  getSeenTransactionIds(ids: unknown, viewerId: number): unknown {
    return isBulk(ids) ? ids.map((id, i) => this.#getSeenOneOfMany(id, i, viewerId)) : ids;
  }

  #getSeenOneOfMany(id: unknown, index: number, viewerId: number): string {
    const seen = this.getSeenId('transaction', id, viewerId);
    return seen === NOTHING ? `${NOTHING}-${index}` : seen;
  }
}

const isBulk = (list: unknown): list is unknown[] => Array.isArray(list) && list.length <= MAX_BULK_TRANSACTIONS;
