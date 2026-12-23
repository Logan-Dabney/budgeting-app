// One part of a split transaction, as GET /api/transactions sends it. A part with `owed_by` is money
// someone owes you back.
export interface SplitPart {
  id: number;
  category_id: number | null;
  category: string | null;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
  fund: string | null;
  owed_by: string | null;
  /** The day you stopped expecting it. */
  owed_closed_on: string | null;
  paid_back: number;
  /** How much of it is your spending. */
  counted: number;
}

// A part as PUT /api/transactions/:id/splits takes it. One sent with its id keeps what paid it back.
export type SplitPartInput = Pick<SplitPart, 'amount' | 'note' | 'tax_tag' | 'fund_id'> & {
  id?: number;
  category_id: number | null;
  owed_by?: string | null;
};
