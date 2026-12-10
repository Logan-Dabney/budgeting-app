// The shapes ManualAccountService takes and returns (../interfaces/manual-account-service.ts).
import type { ManualAccountRow } from '../../../db/types/account-report.ts';

/** The kinds of account you can add (MANUAL_KINDS in ../manual-account-service.ts). */
export type ManualKindKey =
  | 'cash'
  | 'bank_account'
  | 'crypto'
  | 'investment'
  | 'vehicle'
  | 'property'
  | 'other_asset'
  | 'credit_card'
  | 'personal_loan'
  | 'auto_loan'
  | 'student_loan'
  | 'mortgage'
  | 'other_debt';

/** How a kind is stored: the account type and subtype it saves, and whether it is money you owe. */
export type ManualKind = { label: string; type: string; subtype: string; debt?: boolean };

/** What the manual account form sent, checked; a missing key means "leave it alone". */
export type ManualFields = {
  name?: string;
  kind?: ManualKindKey;
  balance?: number;
  interest_rate?: number | null;
  min_payment?: number | null;
  note?: string | null;
  escrowMonthly?: number | null;
  paymentMatch?: string | null;
  address?: string | null;
  propertyType?: string | null;
  autoUpdate?: boolean;
  details?: Record<string, number | null>;
  mortgageAccountId?: string | null;
};

/** An account you entered, with the kind the app shows it as (null when none fits). */
export type ManualAccount = ManualAccountRow & { manual_kind: string | null };

/** The kinds you can add, your accounts, and what a home can be. */
export type ManualAccountsOverview = {
  kinds: { id: string; label: string; debt: boolean }[];
  accounts: ManualAccount[];
  property_types: string[];
  home_value_auto: boolean;
};
