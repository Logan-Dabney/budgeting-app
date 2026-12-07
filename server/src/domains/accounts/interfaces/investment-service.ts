// The investment view: holdings across brokerages, what they cost, how they're split up, and
// dividends and deposits over time. InvestmentService (../investment-service.ts) fills these.
import type { InvestmentSummary, InvestmentHistory } from '../types/investment.ts';

export interface IReadonlyInvestmentService {
  getInvestmentSummary(today: string): InvestmentSummary;
  /** From `fromDate` ('YYYY-MM-DD') on. */
  getInvestmentHistory(fromDate: string): InvestmentHistory;
}
