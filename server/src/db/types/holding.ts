// Rows of the holdings table: what a brokerage account holds.

/** A holdings row: one security in a brokerage account. */
export type HoldingRow = {
  account_id: string;
  security_id: string;
  ticker: string | null;
  name: string | null;
  security_type: string | null;
  quantity: number | null;
  institution_price: number | null;
  institution_value: number | null;
  cost_basis: number | null;
  iso_currency_code: string | null;
  updated_at: string;
};

/** One holding from a brokerage sync, with its security's details. */
export type SyncedHolding = Omit<HoldingRow, 'updated_at'>;
