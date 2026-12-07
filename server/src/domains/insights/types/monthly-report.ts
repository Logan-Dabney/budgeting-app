// The shapes MonthlyReportService takes and returns (../interfaces/monthly-report-service.ts).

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
  net_worth: ({ change: number } & Record<string, unknown>) | null;
  investments: Record<string, unknown> | null;
  home: { value: number; equity: number; as_of: string } | null;
  leftover: { amount: number; suggestions: unknown[]; applied: unknown[]; shortfall: unknown };
  has_data: boolean;
};

/** The report's alert, as raised (and sent to the phones). */
export type ReportAlert = { id: number; key: string; kind: string; title: string; body: string; url: string };
