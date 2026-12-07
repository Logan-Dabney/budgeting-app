// The accounts report. Read-only: it joins accounts with their connection,
// mortgage and home details, and holdings.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyAccountReport } from '../interfaces/account-report.ts';
import type { AccountWithLink, ManualAccountRow, HoldingWithAccountName } from '../types/account-report.ts';
import { row, rows } from '../rows.ts';

const IS_MANUAL = "a.item_id IN (SELECT item_id FROM items WHERE kind = 'manual')";

const SELECT_MANUAL = `SELECT a.*, m.escrow_monthly, m.payment_match, m.anchor_date AS balance_as_of,
    h.address, h.property_type, h.bedrooms, h.bathrooms, h.square_footage, h.auto_update, h.mortgage_account_id, h.estimated_at, h.last_error AS value_error
  FROM accounts a LEFT JOIN mortgage_details m USING (account_id) LEFT JOIN home_values h USING (account_id)`;

export class AccountReport implements IReadonlyAccountReport {
  #withLinks: StatementSync;
  #manualByName: StatementSync;
  #manualById: StatementSync;
  #holdings: StatementSync;

  constructor(db: DatabaseSync) {
    this.#withLinks = db.prepare(`
      SELECT a.*, i.institution_name, i.kind, i.kind = 'manual' AS manual FROM accounts a JOIN items i USING (item_id)
      ORDER BY i.institution_name, a.name`);
    this.#manualByName = db.prepare(`${SELECT_MANUAL} WHERE ${IS_MANUAL} ORDER BY a.name`);
    this.#manualById = db.prepare(`${SELECT_MANUAL} WHERE a.account_id = ? AND ${IS_MANUAL}`);
    this.#holdings = db.prepare(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      ORDER BY h.institution_value DESC`);
  }

  getAccountsWithLinksByInstitution(): AccountWithLink[] {
    return rows<AccountWithLink>(this.#withLinks.all());
  }

  getManualAccountsByName(): ManualAccountRow[] {
    return rows<ManualAccountRow>(this.#manualByName.all());
  }

  getManualAccountById(accountId: string): ManualAccountRow | undefined {
    return row<ManualAccountRow>(this.#manualById.get(accountId));
  }

  getHoldingsWithAccountNameLargestFirst(): HoldingWithAccountName[] {
    return rows<HoldingWithAccountName>(this.#holdings.all());
  }
}
