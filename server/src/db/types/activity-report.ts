// What the Activity report takes and returns (db/reports/activity-report.ts).
import type { TransactionRow, TransactionNote } from './transaction.ts';
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** Filters; each one left out when empty. */
export type ActivityFilter = {
  from?: string;
  to?: string;
  accountId?: string;
  /** Whose account: a person's id, or null for everyone's. */
  personId?: number | null;
  /** A split transaction counts if one of its parts is in the category. */
  categoryId?: number | null;
  /** Words in the description, merchant, your name for it or your note. */
  q?: string;
  /** true: hidden transactions too. Left out, they are. */
  showHidden?: boolean;
  /** true: only the ones to check, so never a hidden one. */
  toCheck?: boolean;
};

export type ActivityRow = TransactionRow &
  TransactionNote & {
    account_name: string;
    account_type: string | null;
    /** Whose account it is; null = everyone's. */
    account_person_id: number | null;
    category: string | null;
    category_kind: CategoryKind | null;
    /** Your own tax tag, null when none is set. */
    tax_tag: string | null;
    receipt_count: number;
    /** How much of this money in pays back charges you were owed for; 0 for anything else. */
    pays_back: number;
    /** The amount less pays_back: what counts when it isn't split (a split one's parts have their own). */
    counted: number;
  };
