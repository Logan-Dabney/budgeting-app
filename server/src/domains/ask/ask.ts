// "Ask your budget": plain-language questions answered by Claude, which looks
// things up in your data through read-only tools. Needs ANTHROPIC_API_KEY;
// without it the feature is turned off and the app says how to turn it on.
import Anthropic from '@anthropic-ai/sdk';
import { monthSummary } from '../budget/budget.ts';
import { currentNetWorth } from '../insights/networth.ts';
import { loadRecurring } from '../planning/recurring.ts';
import { cashForecast } from '../planning/forecast.ts';
import { spendingTrends } from '../insights/trends.ts';
import { debtPlan } from '../planning/debt.ts';
import { monthBounds } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { dataFor } from '../../db/index.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_TOOL_ROUNDS = 8;
const MAX_ROWS = 200;

const SYSTEM = `You answer questions about one person's money, inside their personal budgeting app.
Use the tools to look up their real data before answering. Never guess numbers; if the data can't answer the question, say what's missing.

How the data works:
- Transaction amounts are positive for money going out and negative for money coming in.
- Categories have a kind: "expense" counts as spending, "income" as income, and "transfer" (moving money between their own accounts, card payments) is ignored for spending.
- Months are written YYYY-MM and dates YYYY-MM-DD. Today's date is given with each question.
- Accounts include linked banks, cards and brokerages, plus ones they enter by hand (cash, car, home, crypto, loans).

How to answer:
- They read this on a phone. Lead with the answer in a sentence or two, then a few short supporting lines if useful. No tables, no headings.
- Use US dollars, rounded to whole dollars unless cents matter.
- You can only read data. You can't move money, change budgets or categorize anything. If asked to, say where in the app to do it (Activity to change a category, Budget for budgets, Month end for leftover money).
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
        text: { type: 'string', description: 'Words in the merchant name or description, e.g. "starbucks"' },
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
    description: 'Projected checking balance from today until the next payday, with the bills due before then.',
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

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const validDate = (d) => (str(d) && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);

function searchTransactions(db, input) {
  const filter = {
    from: validDate(input.from),
    to: validDate(input.to),
    text: str(input.text),
    category: str(input.category),
    minAmount: Number.isFinite(input.min_amount) ? input.min_amount : null,
    maxAmount: Number.isFinite(input.max_amount) ? input.max_amount : null,
  };
  const limit = Math.min(Math.max(1, Number(input.limit) || 25), MAX_ROWS);
  const { n, total, rows } = dataFor(db).reports.ask.search(filter, limit);
  return { match_count: n, sum_of_matches: round2(total), returned: rows.length, transactions: rows };
}

function spendingBreakdown(db, input) {
  const from = validDate(input.from);
  const to = validDate(input.to);
  if (!from || !to) return { error: 'from and to must be YYYY-MM-DD dates' };
  const rows = dataFor(db).reports.ask.breakdown(input.group_by, from, to, str(input.category));
  if (!rows) return { error: 'group_by must be category, merchant or month' };
  return { from, to, total: round2(rows.reduce((s, r) => s + r.spent, 0)), groups: rows };
}

function overview(db, today) {
  const reads = dataFor(db).reports.ask;
  const accounts = reads.accounts();
  const goals = reads.goals();
  const month = monthSummary(db, today.slice(0, 7));
  return { today, accounts, net_worth: currentNetWorth(db), goals, this_month: month };
}

/** A tool call's input from the model; each tool reads its own fields. */
type ToolInput = { month?: string; extra_per_month?: number; [field: string]: unknown };

export function runTool(db, today, name, input: ToolInput = {}) {
  switch (name) {
    case 'get_overview':
      return overview(db, today);
    case 'get_month': {
      try {
        monthBounds(input.month);
      } catch {
        return { error: 'month must look like YYYY-MM' };
      }
      return monthSummary(db, input.month);
    }
    case 'search_transactions':
      return searchTransactions(db, input);
    case 'spending_breakdown':
      return spendingBreakdown(db, input);
    case 'get_trends':
      return spendingTrends(db, today);
    case 'get_bills': {
      const { bills, income } = loadRecurring(db, today);
      const strip = ({ transaction_ids, ...rest }) => rest;
      return { bills: bills.map(strip), income: income.map(strip) };
    }
    case 'get_cash_forecast': {
      const { points, ...rest } = cashForecast(db, today);
      return rest;
    }
    case 'get_debt_plan': {
      const plan = debtPlan(db, today, { extra: input.extra_per_month });
      // The month-by-month schedule is long and not needed to answer questions.
      if (plan.plans) for (const p of Object.values(plan.plans) as { schedule?: unknown }[]) delete p.schedule;
      return plan;
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

export function friendlyAskError(err) {
  if (err instanceof Anthropic.AuthenticationError)
    return { status: 502, message: 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in the server .env.' };
  if (err instanceof Anthropic.PermissionDeniedError)
    return { status: 502, message: "This Anthropic API key isn't allowed to use that model." };
  if (err instanceof Anthropic.RateLimitError)
    return { status: 429, message: 'Claude is busy right now. Try again in a minute.' };
  if (err instanceof Anthropic.APIConnectionError)
    return { status: 502, message: "Couldn't reach Claude. Check the server's internet connection." };
  if (err instanceof Anthropic.APIError)
    return { status: 502, message: `Claude couldn't answer (${err.status ?? 'error'}). Try again.` };
  return null;
}

/**
 * Make the ask function. `client` is an Anthropic client (or a fake with the
 * same beta.messages.create in tests).
 */
export function createAsk({ client, model = DEFAULT_MODEL }) {
  return async function ask(db, today, question, history = []) {
    // Earlier turns of this conversation, as plain text only.
    const messages = [];
    for (const h of history.slice(-6)) {
      if ((h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim()) {
        messages.push({ role: h.role, content: h.content.slice(0, 4000) });
      }
    }
    // The API needs turns to alternate, starting with the user.
    while (messages.length && messages[0].role !== 'user') messages.shift();
    if (messages.length && messages[messages.length - 1].role === 'user') messages.pop();
    messages.push({ role: 'user', content: `Today is ${today}.\n\n${question}` });

    const toolsUsed = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system: SYSTEM,
        tools: TOOLS,
        messages,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        cache_control: { type: 'ephemeral' },
        // If the model declines, let the API retry on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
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
          toolsUsed.push(b.name);
          let result;
          try {
            result = runTool(db, today, b.name, b.input ?? {});
          } catch (err) {
            result = { error: err.message };
          }
          return {
            type: 'tool_result',
            tool_use_id: b.id,
            content: JSON.stringify(result),
            ...(result?.error ? { is_error: true } : {}),
          };
        });
      messages.push({ role: 'user', content: results });
    }
    return { answer: 'That took too many lookups. Try a narrower question.', tools_used: toolsUsed };
  };
}
