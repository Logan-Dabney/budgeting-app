// The accounts report. Read-only: it joins accounts with their connection,
// mortgage and home details, and holdings.
import type { IReadonlyAccountReport } from '../interfaces/account-report.ts';
import type { AccountWithLink, ManualAccountRow, HoldingWithAccountName } from '../types/account-report.ts';
import { SEES_ACCOUNT } from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

const IS_MANUAL = "a.item_id IN (SELECT item_id FROM items WHERE kind = 'manual')";

const SELECT_MANUAL = `SELECT a.*, m.escrow_monthly, m.payment_match, m.anchor_date AS balance_as_of,
    h.address, h.property_type, h.bedrooms, h.bathrooms, h.square_footage, h.auto_update, h.mortgage_account_id, h.estimated_at, h.last_error AS value_error
  FROM accounts a LEFT JOIN mortgage_details m USING (account_id) LEFT JOIN home_values h USING (account_id)`;

export class AccountReport extends BaseReport implements IReadonlyAccountReport {
  #withLinks = this.db.prepare<{ viewerId: number | null }, AccountWithLink>(`
      SELECT a.*, COALESCE(a.institution_name, i.institution_name) AS institution_name, i.kind, i.kind = 'manual' AS manual,
        i.provider, s.last_error AS sync_error, s.missing_since
      FROM accounts a JOIN items i USING (item_id) LEFT JOIN simplefin_accounts s USING (account_id)
      WHERE ${SEES_ACCOUNT}
      ORDER BY COALESCE(a.institution_name, i.institution_name), a.name`);
  #manualByName = this.db.prepare<{ viewerId: number }, ManualAccountRow>(
    `${SELECT_MANUAL} WHERE ${IS_MANUAL} AND ${SEES_ACCOUNT} ORDER BY a.name`,
  );
  #manualById = this.db.prepare<[accountId: string], ManualAccountRow>(
    `${SELECT_MANUAL} WHERE a.account_id = ? AND ${IS_MANUAL}`,
  );
  #holdings = this.db.prepare<[], HoldingWithAccountName>(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN shared_accounts a USING (account_id)
      ORDER BY h.institution_value DESC`);

  getAccountsWithLinksByInstitution(viewerId: number): AccountWithLink[] {
    return this.#withLinks.all({ viewerId });
  }

  getSharedAccountsWithLinksByInstitution(): AccountWithLink[] {
    return this.#withLinks.all({ viewerId: null });
  }

  getManualAccountsByName(viewerId: number): ManualAccountRow[] {
    return this.#manualByName.all({ viewerId });
  }

  getManualAccountById(accountId: string): ManualAccountRow | undefined {
    return this.#manualById.get(accountId);
  }

  getSharedHoldingsWithAccountNameLargestFirst(): HoldingWithAccountName[] {
    return this.#holdings.all();
  }
}
