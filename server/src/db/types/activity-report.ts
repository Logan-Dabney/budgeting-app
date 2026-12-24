// What the Activity report takes and returns (db/reports/activity-report.ts).
import type { TransactionRow, TransactionNote } from './transaction.ts';
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** Who asks, and filters; each filter one left out when empty. */
export type ActivityFilter = {
  /** Who asks: other people's private accounts are left out. */
  viewerId: number;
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

export type ActivityRow = Omit<TransactionRow, 'account_id'> &
  TransactionNote & {
    /** null, like account_type, for someone else's private account. */
    account_id: string | null;
    account_name: string;
    account_type: string | null;
    /** Whose account it is; null = everyone's. */
    account_person_id: number | null;
    /** 1: only one person sees the account, so everyone sees this one only if it is shared or was there before that. */
    account_private: 0 | 1;
    /** 1: it is seen by one person alone, so it counts nowhere. */
    only_you: 0 | 1;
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
