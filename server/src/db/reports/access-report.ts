// What a person may open and change by id. Read-only (see interfaces/access-report.ts).
import type { IReadonlyAccessReport } from '../interfaces/access-report.ts';
import { SEES_ACCOUNT, SEES_LINK, SEES_TRANSACTION } from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

type Asked<Id> = { id: Id; viewerId: number };

export class AccessReport extends BaseReport implements IReadonlyAccessReport {
  #account = this.db.prepare<Asked<string>>(`SELECT 1 FROM accounts a WHERE a.account_id = :id AND ${SEES_ACCOUNT}`);
  #transaction = this.db.prepare<Asked<string>>(`
      SELECT 1 FROM transactions t JOIN accounts a USING (account_id)
      WHERE t.transaction_id = :id AND ${SEES_TRANSACTION}`);
  #receipt = this.db.prepare<Asked<number>>(`
      SELECT 1 FROM receipts r JOIN transactions t USING (transaction_id) JOIN accounts a USING (account_id)
      WHERE r.id = :id AND ${SEES_TRANSACTION}`);
  #split = this.db.prepare<Asked<number>>(`
      SELECT 1 FROM transaction_splits s JOIN transactions t USING (transaction_id) JOIN accounts a USING (account_id)
      WHERE s.id = :id AND ${SEES_TRANSACTION}`);
  #payback = this.db.prepare<Asked<number>>(`
      SELECT 1 FROM paybacks p JOIN transaction_splits s ON s.id = p.split_id
      JOIN transactions t ON t.transaction_id = s.transaction_id JOIN accounts a USING (account_id)
      WHERE p.id = :id AND ${SEES_TRANSACTION}
        AND (p.transaction_id IS NULL OR EXISTS (SELECT 1 FROM transactions t JOIN accounts a USING (account_id)
          WHERE t.transaction_id = p.transaction_id AND ${SEES_TRANSACTION}))`);
  #link = this.db.prepare<Asked<string>>(`SELECT 1 FROM items i WHERE i.item_id = :id AND ${SEES_LINK}`);

  seesAccount(accountId: string, viewerId: number): boolean {
    return Boolean(this.#account.get({ id: accountId, viewerId }));
  }

  seesTransaction(transactionId: string, viewerId: number): boolean {
    return Boolean(this.#transaction.get({ id: transactionId, viewerId }));
  }

  seesReceipt(receiptId: number, viewerId: number): boolean {
    return Boolean(this.#receipt.get({ id: receiptId, viewerId }));
  }

  seesSplit(splitId: number, viewerId: number): boolean {
    return Boolean(this.#split.get({ id: splitId, viewerId }));
  }

  seesPayback(paybackId: number, viewerId: number): boolean {
    return Boolean(this.#payback.get({ id: paybackId, viewerId }));
  }

  seesLink(itemId: string, viewerId: number): boolean {
    return Boolean(this.#link.get({ id: itemId, viewerId }));
  }
}
