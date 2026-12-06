// Types shared by the server and the web app: the shapes the API sends and
// receives. Types only, no values: import them with `import type` so they are
// erased at run time and neither app needs this folder when it runs.

// expense counts as spending, income as income, and transfer (between your own
// accounts, card payments) is left out of both. Matches CATEGORY_KINDS in
// server/src/config/constants.ts and the CHECK on categories.kind.
export type CategoryKind = 'expense' | 'income' | 'transfer';

// A row of GET /api/categories.
export interface Category {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
}
