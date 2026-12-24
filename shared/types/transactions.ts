// Changing several transactions at once (PATCH /api/transactions) and undoing it, and checking the
// categories the app picked.
import type { CostShare } from './shared-costs.ts';

/** What a bulk change sets; a field left out stays as it is on each transaction. */
export type BulkFields = {
  category_id?: number;
  /** null: no fund. */
  fund_id?: number | null;
  /** A tax tag, or 'none' for not tax-related. */
  tax_tag?: string;
  hidden?: boolean;
  /** Who to share them with, and whether they pay the usual part or all of it; null stops sharing them. */
  share?: { person_id: number; part: 'usual' | 'all' } | null;
};

/**
 * How one transaction was before a bulk change, only what the change set. category_id null = you
 * hadn't picked one, fund_id 'auto' = you hadn't picked one, tax_tag null = you hadn't set one.
 * Undo sends it back.
 */
export type TransactionBefore = {
  transaction_id: string;
  category_id?: number | null;
  fund_id?: number | null | 'auto';
  tax_tag?: string | null;
  hidden?: boolean;
  /** null = it wasn't shared. */
  share?: CostShare | null;
};

/** What a bulk change did. */
export type BulkChange = {
  /** How many it changed. */
  changed: number;
  /** How many kept their category and fund, being split or owed to you. */
  kept: number;
  /** How many couldn't be shared: not spending, or on an account of neither of you two. */
  not_shared: number;
  /** How many are gone (a sync replaced them since you picked them). */
  missing: number;
  /** For Undo: each one it changed, as it was. */
  before: TransactionBefore[];
};

/** How many of a month's ('YYYY-MM') transactions are in a category the app picked and you haven't checked. */
export type MonthToCheck = { month: string; count: number };

/** You looked, and this category is right for it. null: not checked after all (Undo). */
export type CheckedCategory = { transaction_id: string; category_id: number | null };
