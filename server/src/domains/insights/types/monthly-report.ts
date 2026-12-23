// The shapes MonthlyReportService takes and returns (../interfaces/monthly-report-service.ts).
import type { MonthOwed } from '../../../../../shared/types/owed.ts';
import type { NetWorthSnapshotRow } from '../../../db/types/net-worth-snapshot.ts';

/** Net worth at the start and end of a month, from the daily snapshots, and how each part moved. */
export type NetWorthChange = {
  start: NetWorthSnapshotRow;
  end: NetWorthSnapshotRow;
  change: number;
  cash_change: number;
  investments_change: number;
  other_change: number;
  /** Positive when you owe less. */
  debt_paid_down: number;
};

/** The look back at one finished month. */
export type MonthlyReport = {
  month: string;
  label: string;
  from: string;
  to: string;
  headline: string;
  totals: {
    income: number;
    spent: number;
    budgeted: number;
    leftover: number;
    saved_pct: number | null;
    bills: number;
    everyday: number;
    /** Money in without a category, which lowers `spent` (MonthSummary.uncategorized_in). */
    uncategorized_in: number;
  };
  previous: Record<string, unknown>;
  categories: {
    id: number;
    name: string;
    spent: number;
    budget: number;
    remaining: number;
    over: boolean;
    prev_spent: number;
  }[];
  over_budget: number;
  income: { id: number; name: string; amount: number }[];
  top_merchants: { name: string; amount: number; count: number }[];
  biggest: { name: string; amount: number; date: string; category: string }[];
  notable: { kind: string; category_id?: number; text: string }[];
  net_worth: NetWorthChange | null;
  investments: Record<string, unknown> | null;
  home: { value: number; equity: number; as_of: string } | null;
  leftover: { amount: number; suggestions: unknown[]; applied: unknown[]; shortfall: unknown; owed: MonthOwed };
  has_data: boolean;
};

/** The report's alert, as raised (and sent to the phones). */
export type ReportAlert = { id: number; key: string; kind: string; title: string; body: string; url: string };
