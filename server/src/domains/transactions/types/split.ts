// The shapes SplitService takes and returns (../interfaces/split-service.ts).

/** One part of a split as the app sends it, before it is checked. */
export type SplitPartInput = {
  amount?: unknown;
  category_id?: unknown;
  note?: unknown;
  tax_tag?: unknown;
  fund_id?: unknown;
};
