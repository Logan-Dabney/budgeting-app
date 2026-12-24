// The budget report. Read-only: categories with their month budgets and transaction lines.
import { PRIVATE_FROM_START } from '../../config/constants.ts';
import type { IReadonlyBudgetReport } from '../interfaces/budget-report.ts';
import type { CategoryMonthRow, HistoryStart, RolloverTotalsRow } from '../types/budget-report.ts';
import { BaseReport } from './base-report.ts';

export class BudgetReport extends BaseReport implements IReadonlyBudgetReport {
  #monthCategories = this.db.prepare<{ from: string; to: string; month: string }, CategoryMonthRow>(`
      SELECT c.id, c.name, c.kind, c.sort_order, c.rollover_since,
        COALESCE(mb.amount, c.monthly_budget) AS budget,
        COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
          WHERE t.category_id = c.id AND t.date BETWEEN :from AND :to), 0) AS net
      FROM categories c
      LEFT JOIN month_budgets mb ON mb.category_id = c.id AND mb.month = :month
      ORDER BY c.sort_order, c.name`);

  #uncategorizedMoneyIn = this.db.prepare<{ from: string; to: string }, { amount: number }>(`
      SELECT COALESCE(SUM(-t.amount), 0) AS amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.name = 'Uncategorized' AND c.kind = 'expense' AND t.amount < 0 AND t.date BETWEEN :from AND :to`);

  // Dates are 'YYYY-MM-DD', so "before the 1st of :month" is every earlier day.
  #rolloverTotals = this.db.prepare<{ month: string }, RolloverTotalsRow>(`
      SELECT c.id, c.rollover_since, c.monthly_budget,
        COALESCE((SELECT SUM(mb.amount - c.monthly_budget) FROM month_budgets mb
          WHERE mb.category_id = c.id AND mb.month >= c.rollover_since AND mb.month < :month), 0) AS budget_overrides,
        COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
          WHERE t.category_id = c.id AND t.date >= c.rollover_since || '-01' AND t.date < :month || '-01'), 0) AS net
      FROM categories c
      WHERE c.kind = 'expense' AND c.rollover_since IS NOT NULL AND c.rollover_since < :month`);

  // A bank's history reaches back at least to the day it was linked, even when its card went unused.
  // Accounts you added yourself share one connection, and each has the history of the file imported into it.
  // Banks in a SimpleFIN login share one too, and each may have joined it later: its history reaches
  // back at least to the day its first account was seen. One charge shared from a private account is no history.
  #historyStarts = this.db.prepare<[], HistoryStart>(`
      SELECT CASE WHEN i.kind = 'manual' THEN l.name
          ELSE COALESCE(MAX(CASE WHEN a.private_from IS NULL THEN COALESCE(a.institution_name, i.institution_name, a.name) END),
            MAX(l.name)) END AS name,
        CASE WHEN i.kind = 'manual' THEN MIN(t.date)
        ELSE MIN(MIN(t.date), COALESCE(MIN(s.added_on), date(i.created_at))) END AS first_date FROM shared_transactions t
      JOIN accounts a ON a.account_id = t.account_id
      JOIN account_labels l ON l.account_id = t.account_id
      JOIN items i ON i.item_id = a.item_id
      LEFT JOIN simplefin_accounts s ON s.account_id = a.account_id
      WHERE a.private_from IS NULL OR (t.stays_shared = 1 AND a.private_from != '${PRIVATE_FROM_START}')
      GROUP BY i.item_id, CASE WHEN i.kind = 'manual' THEN a.account_id ELSE s.conn_id END`);

  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[] {
    return this.#monthCategories.all({ from, to, month });
  }

  getUncategorizedMoneyIn(from: string, to: string): number {
    return this.#uncategorizedMoneyIn.get({ from, to })?.amount ?? 0;
  }

  getRolloverTotalsBefore(month: string): RolloverTotalsRow[] {
    return this.#rolloverTotals.all({ month });
  }

  getHistoryStarts(): HistoryStart[] {
    return this.#historyStarts.all();
  }
}
