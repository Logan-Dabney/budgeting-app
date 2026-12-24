// "Ask your budget": plain-language questions answered by Claude, which looks
// things up in your data through read-only tools. Needs ANTHROPIC_API_KEY;
// without it the feature is turned off and the app says how to turn it on.
// Claude itself is called through the IClaudeClient (clients/anthropic/claude-client.ts).
import { ClaudeError } from '../../clients/anthropic/claude-client.ts';
import type { IClaudeClient } from '../../clients/anthropic/interfaces/claude-client.ts';
import { dateShapedOrNull, daysBetween, monthBounds } from '../../utils/dates.ts';
import { errorMessage } from '../../utils/http-errors.ts';
import { round2, sumMoney } from '../../utils/money.ts';
import type { IReadonlyAskReport } from '../../db/interfaces/ask-report.ts';
import type { IReadonlyAccountReport } from '../../db/interfaces/account-report.ts';
import type { IReadonlyOwedReport } from '../../db/interfaces/owed-report.ts';
import type { IReadonlyGoalStore } from '../../db/interfaces/goal-store.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyNetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IReadonlyRecurringService } from '../planning/interfaces/recurring-service.ts';
import type { IReadonlyPaycheckPlanService } from '../planning/interfaces/paycheck-plan-service.ts';
import type { IReadonlyForecastService } from '../planning/interfaces/forecast-service.ts';
import type { IReadonlyTrendService } from '../insights/interfaces/trend-service.ts';
import type { IReadonlyDebtService } from '../planning/interfaces/debt-service.ts';
import type { IReadonlyAskService } from './interfaces/ask-service.ts';
import type { AskAnswer, AskTurn } from './types/ask.ts';
import type { AskSearchFilter } from '../../db/types/ask-report.ts';
import type { OwedPart } from '../../../../shared/types/owed.ts';
import type { RecurringItem } from '../planning/types/recurring.ts';
import { finiteOrNull, isObject, trimmedOrNull } from '../../utils/values.ts';

const MAX_TOOL_ROUNDS = 8;
const MAX_ROWS = 200;
// Settled charges sent along with the ones still open, for "did Sam pay me back?"
const MAX_SETTLED_OWED = 50;

const SYSTEM = `You answer questions about one person's money, inside their personal budgeting app.
Use the tools to look up their real data before answering. Never guess numbers; if the data can't answer the question, say what's missing.

How the data works:
- Transaction amounts are positive for money going out and negative for money coming in.
- Categories have a kind: "expense" counts as spending, "income" as income, and "transfer" (moving money between their own accounts, card payments) is ignored for spending.
- When someone owes them back part of a charge, spending and search_transactions have only their own share: the part still owed is left out, and so is the money that paid them back. Use get_owed for who owes what, and for a charge that seems to be missing. It doesn't list the payments; the app shows those in Activity.
- Months are written YYYY-MM and dates YYYY-MM-DD. Today's date is given with each question.
- Accounts include linked banks, cards and brokerages, plus ones they enter by hand (cash, car, home, crypto, loans).

How to answer:
- They read this on a phone. Lead with the answer in a sentence or two, then a few short supporting lines if useful. No tables, no headings.
- Use US dollars, rounded to whole dollars unless cents matter.
- You can only read data. You can't move money, change budgets or categorize anything. If asked to, say where in the app to do it (Activity to change a category, Budget for budgets, Month end for leftover money, which opens from a link on Budget).
- If a question isn't about their finances, briefly say you can only help with their budget.`;

const TOOLS = [
  {
    name: 'get_overview',
    description:
      "Accounts with balances, net worth, savings goals, and this month's income, spending and budgets by category. A good first call for broad questions.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_month',
    description: 'Income, spending, budget and remaining amount for every category in one month.',
    input_schema: {
      type: 'object',
      properties: { month: { type: 'string', description: 'YYYY-MM' } },
      required: ['month'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_transactions',
    description:
      'Find transactions. All filters are optional and combine. Returns matching transactions (newest first, up to the limit) plus the count and sum of all matches. A transaction split across categories shows up once per part, with part_of_split_totaling set to the whole charge.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive)' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (inclusive)' },
        text: {
          type: 'string',
          description:
            'Words in the merchant name, description, the user\'s own name for it or their note, e.g. "starbucks"',
        },
        category: { type: 'string', description: 'Category name, e.g. "Dining Out"' },
        min_amount: { type: 'number', description: 'Smallest amount (positive = money out)' },
        max_amount: { type: 'number' },
        limit: { type: 'integer', description: `How many to return, at most ${MAX_ROWS}. Default 25.` },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'spending_breakdown',
    description:
      'Total spending (expense categories only) between two dates, grouped by category, merchant or month. Use for "how much did I spend on X" and "where does my money go".',
    input_schema: {
      type: 'object',
      properties: {
        group_by: { type: 'string', enum: ['category', 'merchant', 'month'] },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
        category: { type: 'string', description: 'Optional: only this category' },
      },
      required: ['group_by', 'from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_trends',
    description:
      'Spending by category for the last 6 months, with month-over-month changes and this month so far vs the same point last month.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_bills',
    description: 'Recurring bills and subscriptions (with next due date and price changes) and recurring paychecks.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_cash_forecast',
    description:
      'Projected checking balance from today until the next payday, with the bills due through that day (late ones count as today). When every card has a regular monthly payment, those payments are counted and daily_spend leaves out what is spent on cards.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_paycheck_plan',
    description:
      'What each paycheck has to cover before the next one: one period from today to the next payday (its bills included), then one for each of the next two paychecks. Use for "how much can I spend until payday" and "what does my next paycheck cover". In a period, cushion is what always stays in checking, set_aside is money already in sinking funds or rollover budgets, funds is this month\'s sinking-fund amounts, keep is held for a later period, and left is what is left to use. short is how much a period doesn\'t cover. An estimate only.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_owed',
    description:
      'Money other people owe the user back for charges they paid: who, for what, how much is still owed and for how many days, and the latest ones that were paid back or that they stopped expecting.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_debt_plan',
    description:
      'Cards and loans with balances, interest rates and minimums, and payoff plans (avalanche and snowball) with debt-free dates and total interest.',
    input_schema: {
      type: 'object',
      properties: {
        extra_per_month: {
          type: 'number',
          description: 'Optional: plan with this much extra per month instead of their saved amount',
        },
      },
      additionalProperties: false,
    },
  },
];

/** What asking answers without an Anthropic API key. */
export const ASK_IS_OFF = 'Asking questions needs an Anthropic API key. Add one in Settings > Keys and services.';

// The status and message for a failed Ask call (a ClaudeError from the
// client), or null for anything else.
export function friendlyAskError(err: unknown): { status: number; message: string } | null {
  return err instanceof ClaudeError ? { status: err.status, message: err.message } : null;
}

/** A tool call's input from the model; each tool reads its own fields. */
type ToolInput = { month?: string; extra_per_month?: number; [field: string]: unknown };

/** A turn of the conversation sent to Claude: text, Claude's own blocks, or tool results. */
type AskMessage = { role: 'user' | 'assistant'; content: string | object[] };

export class AskService implements IReadonlyAskService {
  #getClaudeClient: () => IClaudeClient | null;
  #askReport: IReadonlyAskReport;
  #accountReport: IReadonlyAccountReport;
  #owedReport: IReadonlyOwedReport;
  #readonlyGoalStore: IReadonlyGoalStore;
  #budgetService: IReadonlyBudgetService;
  #netWorthService: IReadonlyNetWorthService;
  #recurringService: IReadonlyRecurringService;
  #forecastService: IReadonlyForecastService;
  #paycheckPlanService: IReadonlyPaycheckPlanService;
  #trendService: IReadonlyTrendService;
  #debtService: IReadonlyDebtService;

  constructor({
    getClaudeClient,
    askReport,
    accountReport,
    owedReport,
    readonlyGoalStore,
    budgetService,
    netWorthService,
    recurringService,
    forecastService,
    paycheckPlanService,
    trendService,
    debtService,
  }: {
    /** Null without ANTHROPIC_API_KEY: Ask is off. The key can change while the server runs. */
    getClaudeClient: () => IClaudeClient | null;
    askReport: IReadonlyAskReport;
    accountReport: IReadonlyAccountReport;
    owedReport: IReadonlyOwedReport;
    readonlyGoalStore: IReadonlyGoalStore;
    budgetService: IReadonlyBudgetService;
    netWorthService: IReadonlyNetWorthService;
    recurringService: IReadonlyRecurringService;
    forecastService: IReadonlyForecastService;
    paycheckPlanService: IReadonlyPaycheckPlanService;
    trendService: IReadonlyTrendService;
    debtService: IReadonlyDebtService;
  }) {
    this.#getClaudeClient = getClaudeClient;
    this.#askReport = askReport;
    this.#accountReport = accountReport;
    this.#owedReport = owedReport;
    this.#readonlyGoalStore = readonlyGoalStore;
    this.#budgetService = budgetService;
    this.#netWorthService = netWorthService;
    this.#recurringService = recurringService;
    this.#forecastService = forecastService;
    this.#paycheckPlanService = paycheckPlanService;
    this.#trendService = trendService;
    this.#debtService = debtService;
  }

  hasClaudeClient(): boolean {
    return Boolean(this.#getClaudeClient());
  }

  async askQuestion(today: string, question: string, history: AskTurn[] = []): Promise<AskAnswer> {
    // One client for the whole question, even if the key changes meanwhile.
    const claude = this.#getClaudeClient();
    if (!claude) throw new ClaudeError(503, ASK_IS_OFF);
    // Earlier turns of this conversation, as plain text only.
    const messages: AskMessage[] = [];
    for (const h of history.slice(-6)) {
      if ((h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim()) {
        messages.push({ role: h.role, content: h.content.slice(0, 4000) });
      }
    }
    // The API needs turns to alternate, starting with the user.
    while (messages.length && messages[0].role !== 'user') messages.shift();
    if (messages.length && messages[messages.length - 1].role === 'user') messages.pop();
    messages.push({ role: 'user', content: `Today is ${today}.\n\n${question}` });

    const toolsUsed: string[] = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await claude.reply({ system: SYSTEM, tools: TOOLS, messages });
      const text = response.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim();

      if (response.stop_reason === 'refusal') {
        return { answer: "Claude couldn't answer that one. Try asking it a different way.", tools_used: toolsUsed };
      }
      if (response.stop_reason !== 'tool_use') {
        return {
          answer: text || "I couldn't come up with an answer. Try asking it a different way.",
          tools_used: toolsUsed,
          truncated: response.stop_reason === 'max_tokens',
        };
      }
      if (round === MAX_TOOL_ROUNDS) break;

      messages.push({ role: 'assistant', content: response.content });
      const results = response.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => {
          // Anthropic's API always names the tool in a tool_use block.
          toolsUsed.push(b.name!);
          let result: unknown;
          try {
            result = this.#runTool(today, b.name, (b.input ?? {}) as ToolInput);
          } catch (err) {
            result = { error: errorMessage(err) };
          }
          const failed = isObject(result) && Boolean(result.error);
          return {
            type: 'tool_result',
            tool_use_id: b.id,
            content: JSON.stringify(result),
            ...(failed ? { is_error: true } : {}),
          };
        });
      messages.push({ role: 'user', content: results });
    }
    return { answer: 'That took too many lookups. Try a narrower question.', tools_used: toolsUsed };
  }

  #runTool(today: string, name: string | undefined, input: ToolInput = {}): unknown {
    switch (name) {
      case 'get_overview':
        return this.#getOverview(today);
      case 'get_month': {
        const { month } = input;
        try {
          // No month fails the same check.
          if (month === undefined) throw new Error('no month');
          monthBounds(month);
        } catch {
          return { error: 'month must look like YYYY-MM' };
        }
        return this.#budgetService.getMonthSummary(month);
      }
      case 'search_transactions':
        return this.#searchTransactions(input);
      case 'spending_breakdown':
        return this.#getSpendingBreakdown(input);
      case 'get_trends':
        return this.#trendService.getSpendingTrends(today);
      case 'get_bills': {
        const { bills, income } = this.#recurringService.getRecurring(today);
        const strip = ({ transaction_ids: _ids, schedule: _schedule, fund_id: _fund, ...rest }: RecurringItem) => rest;
        return { bills: bills.map(strip), income: income.map(strip) };
      }
      case 'get_cash_forecast': {
        const { points, ...rest } = this.#forecastService.getCashForecast(today);
        return rest;
      }
      case 'get_paycheck_plan':
        return this.#paycheckPlanService.getPaycheckPlan(today);
      case 'get_owed':
        return this.#getOwed(today);
      case 'get_debt_plan': {
        const plan = this.#debtService.getDebtPlan(today, { extra: input.extra_per_month });
        // The month-by-month schedule is long and not needed to answer questions.
        if (plan.plans) for (const p of Object.values(plan.plans) as { schedule?: unknown }[]) delete p.schedule;
        return plan;
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  }

  #searchTransactions(input: ToolInput) {
    const filter: AskSearchFilter = {
      from: dateShapedOrNull(input.from),
      to: dateShapedOrNull(input.to),
      text: trimmedOrNull(input.text),
      category: trimmedOrNull(input.category),
      minAmount: finiteOrNull(input.min_amount),
      maxAmount: finiteOrNull(input.max_amount),
    };
    const limit = Math.min(Math.max(1, Number(input.limit) || 25), MAX_ROWS);
    const { n, total, rows } = this.#askReport.getMatchingLinesNewestFirst(filter, limit);
    return { match_count: n, sum_of_matches: round2(total), returned: rows.length, transactions: rows };
  }

  #getSpendingBreakdown(input: ToolInput) {
    const from = dateShapedOrNull(input.from);
    const to = dateShapedOrNull(input.to);
    if (!from || !to) return { error: 'from and to must be YYYY-MM-DD dates' };
    // The report looks the grouping up as a key, which is text either way.
    const rows = this.#askReport.getSpendingBreakdown(String(input.group_by), from, to, trimmedOrNull(input.category));
    if (!rows) return { error: 'group_by must be category, merchant or month' };
    return { from, to, total: round2(rows.reduce((s, r) => s + r.spent, 0)), groups: rows };
  }

  #getOwed(today: string) {
    const strip = ({ owed_by, name, date, amount, paid_back, remaining, closed_on }: OwedPart) => ({
      owed_by,
      charge: name,
      charge_date: date,
      amount,
      paid_back,
      still_owed: closed_on ? 0 : remaining,
      stopped_expecting_on: closed_on,
    });
    const open = this.#owedReport.getOpenOwedPartsOldestFirst();
    const settled = this.#owedReport.getSettledOwedPartsNewestFirst(MAX_SETTLED_OWED);
    return {
      total_still_owed: sumMoney(open, (p) => p.remaining),
      still_owed: open.map((p) => ({ ...strip(p), days_since_charge: daysBetween(p.date, today) })),
      settled: settled.map(strip),
    };
  }

  #getOverview(today: string) {
    // Only what the model needs about each account (never the connection or its token).
    const accounts = this.#accountReport.getAccountsWithLinksByInstitution().map((a) => ({
      name: a.name,
      type: a.type,
      subtype: a.subtype,
      balance: a.balance_current,
      interest_rate: a.interest_rate,
      institution: a.institution_name,
      entered_by_hand: a.manual,
    }));
    // Only what the model needs about each goal.
    const goals = this.#readonlyGoalStore.getGoalsInDisplayOrder().map((g) => ({
      name: g.name,
      target_amount: g.target_amount,
      saved_amount: g.saved_amount,
      target_date: g.target_date,
      is_emergency_fund: g.is_emergency_fund,
    }));
    const month = this.#budgetService.getMonthSummary(today.slice(0, 7));
    return { today, accounts, net_worth: this.#netWorthService.getCurrentNetWorth(), goals, this_month: month };
  }
}
