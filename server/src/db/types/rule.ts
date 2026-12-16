// Rows of the rules table: "if the merchant or description contains pattern, use category_id
// (and draw from fund_id)".

/** A rules row. */
export type RuleRow = {
  id: number;
  pattern: string;
  /** The category it sorts into; null for a fund-only rule, which leaves the category alone. */
  category_id: number | null;
  created_at: string;
  /** 'YYYY-MM-DD': only sorts transactions from this day on (null = past ones too). */
  starts_on: string | null;
  min_amount: number | null;
  max_amount: number | null;
  /** The sinking fund matching spending draws from. */
  fund_id: number | null;
};

/** What a rule says: the columns the caller sets when adding or changing one. */
export type RuleFields = Pick<
  RuleRow,
  'pattern' | 'category_id' | 'min_amount' | 'max_amount' | 'starts_on' | 'fund_id'
>;

/** A rule with its category's name (the rules list in Settings); null for a fund-only rule. */
export type RuleWithCategory = RuleRow & { category: string | null };
