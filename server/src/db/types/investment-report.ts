// What the investments report returns (db/reports/investment-report.ts).
import type { LinkKind } from './link.ts';

export type InvestmentAccountRow = {
  account_id: string;
  name: string;
  subtype: string | null;
  balance_current: number | null;
  updated_at: string;
  institution_name: string | null;
  kind: LinkKind;
};

export type RecentInvestmentActivity = {
  id: string;
  date: string;
  name: string;
  type: string | null;
  subtype: string | null;
  quantity: number | null;
  price: number | null;
  amount: number;
  ticker: string | null;
  account_name: string;
};
