// The Accounts screen (api/accounts.ts, domains/accounts/manual.ts): accounts
// with their connection, accounts you enter yourself with their mortgage and
// home details, and holdings with their account's name. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { AccountRow } from '../../types/account.ts';
import type { LinkKind } from '../../types/link.ts';
import type { HoldingRow } from '../../types/holding.ts';
import { row, rows } from '../../rows.ts';

/** An account with its connection, as the Accounts list shows it. */
export type AccountWithLink = AccountRow & { institution_name: string | null; kind: LinkKind; manual: number };

/** A manual account with its mortgage and home details, as the app shows it. */
export type ManualAccountRow = AccountRow & {
  escrow_monthly: number | null;
  payment_match: string | null;
  balance_as_of: string | null;
  address: string | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
  auto_update: number | null;
  mortgage_account_id: string | null;
  estimated_at: string | null;
  value_error: string | null;
};

export interface AccountsReads {
  /** Every account with its connection, by institution then name. */
  getAccountsWithLinksByInstitution(): AccountWithLink[];
  /** Accounts you entered yourself, by name. */
  getManualAccountsByName(): ManualAccountRow[];
  /** One account you entered yourself; undefined for a linked one. */
  getManualAccountById(accountId: string): ManualAccountRow | undefined;
  /** Every holding with its account's name, largest first. */
  getHoldingsWithAccountNameLargestFirst(): (HoldingRow & { account_name: string })[];
}

const IS_MANUAL = "a.item_id IN (SELECT item_id FROM items WHERE kind = 'manual')";

const SELECT_MANUAL = `SELECT a.*, m.escrow_monthly, m.payment_match, m.anchor_date AS balance_as_of,
    h.address, h.property_type, h.bedrooms, h.bathrooms, h.square_footage, h.auto_update, h.mortgage_account_id, h.estimated_at, h.last_error AS value_error
  FROM accounts a LEFT JOIN mortgage_details m USING (account_id) LEFT JOIN home_values h USING (account_id)`;

export function accountsReads(db: DatabaseSync) {
  const withLinks = db.prepare(`
    SELECT a.*, i.institution_name, i.kind, i.kind = 'manual' AS manual FROM accounts a JOIN items i USING (item_id)
    ORDER BY i.institution_name, a.name`);
  const manualByName = db.prepare(`${SELECT_MANUAL} WHERE ${IS_MANUAL} ORDER BY a.name`);
  const manualById = db.prepare(`${SELECT_MANUAL} WHERE a.account_id = ? AND ${IS_MANUAL}`);
  const holdings = db.prepare(`
    SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
    ORDER BY h.institution_value DESC`);

  return {
    getAccountsWithLinksByInstitution: () => rows<AccountWithLink>(withLinks.all()),
    getManualAccountsByName: () => rows<ManualAccountRow>(manualByName.all()),
    getManualAccountById: (accountId) => row<ManualAccountRow>(manualById.get(accountId)),
    getHoldingsWithAccountNameLargestFirst: () => rows<HoldingRow & { account_name: string }>(holdings.all()),
  } satisfies AccountsReads;
}
