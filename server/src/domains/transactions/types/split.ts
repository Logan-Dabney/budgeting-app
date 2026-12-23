// The shapes SplitService takes and returns (../interfaces/split-service.ts).

/** One part of a split as the app sends it, before it is checked. */
export type SplitPartInput = {
  /** The part it was, so it keeps what paid it back; left out for a new one. */
  id?: unknown;
  amount?: unknown;
  category_id?: unknown;
  note?: unknown;
  tax_tag?: unknown;
  fund_id?: unknown;
  /** Who owes you this part; null makes it yours, left out keeps it as it was. */
  owed_by?: unknown;
};
