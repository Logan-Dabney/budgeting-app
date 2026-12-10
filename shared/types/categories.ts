// Categories, as the API sends them. Shared by the server and the web app. Types only, no values: import
// them with `import type`, so neither app needs this folder when it runs.

// expense counts as spending, income as income, and transfer (between your own
// accounts, card payments) is left out of both. Matches CATEGORY_KINDS in
// server/src/config/constants.ts and the CHECK on categories.kind.
export type CategoryKind = 'expense' | 'income' | 'transfer';

// A row of GET /api/categories.
export type Category = {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
  /** The month ('YYYY-MM') its unspent budget started rolling over into the next; null when it doesn't. */
  rollover_since: string | null;
};
