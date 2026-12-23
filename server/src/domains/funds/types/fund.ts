// The shapes FundService takes and returns (../interfaces/fund-service.ts). The plan itself is
// what GET /api/funds sends, so it is shared with the web app: `FundPlan` and `Fund` in
// shared/types/funds.ts.
import type { Fund } from '../../../../../shared/types/funds.ts';

/** A fund or group from the flat list, with its full label ("Car › Registration"). */
export type FlatFund = Fund & { label: string };

/** A fund's label and the emoji it shows with (a group shows its fund's). */
export type FundLabel = { label: string; emoji: string };

/** What to put in a fund in one month ('YYYY-MM'). */
export type FundNeed = { fund_id: number; month: string; amount: number };

/** A line of a fund's activity: money put in (by hand or at month end) or spending it paid for. */
export type FundActivityItem = { kind: string; date: string; amount: number; fund_id: number } & Record<
  string,
  unknown
>;
