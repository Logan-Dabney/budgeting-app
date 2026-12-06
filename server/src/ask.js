// "Ask your budget": plain-language questions answered by Claude, which looks
// things up in your data through read-only tools. Needs ANTHROPIC_API_KEY;
// without it the feature is turned off and the app says how to turn it on.
import Anthropic from '@anthropic-ai/sdk';
import { monthSummary } from './budget.js';
import { currentNetWorth } from './networth.js';
import { loadRecurring } from './recurring.js';
import { cashForecast } from './forecast.js';
import { spendingTrends } from './trends.js';
import { debtPlan } from './debt.js';
import { monthBounds } from './dates.js';
import { round2 } from './money.js';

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
  const where = [];
  const params = [];
  if (validDate(input.from)) {
    where.push('t.date >= ?');
    params.push(input.from);
  }
  if (validDate(input.to)) {
    where.push('t.date <= ?');
    params.push(input.to);
  }
  if (str(input.text)) {
    where.push("(t.name LIKE ? OR COALESCE(t.merchant_name, '') LIKE ?)");
    params.push(`%${input.text.trim()}%`, `%${input.text.trim()}%`);
  }
  if (str(input.category)) {
    where.push('c.name = ? COLLATE NOCASE');
    params.push(input.category.trim());
  }
  if (Number.isFinite(input.min_amount)) {
    where.push('t.amount >= ?');
    params.push(input.min_amount);
  }
  if (Number.isFinite(input.max_amount)) {
    where.push('t.amount <= ?');
    params.push(input.max_amount);
  }
  const base = `FROM transaction_lines t JOIN accounts a USING (account_id) LEFT JOIN categories c ON c.id = t.category_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  const agg = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(t.amount), 0) AS total ${base}`).get(...params);
  const limit = Math.min(Math.max(1, Number(input.limit) || 25), MAX_ROWS);
  const rows = db
    .prepare(
      `SELECT t.date, COALESCE(t.merchant_name, t.name) AS merchant, t.name AS description, t.amount,
      c.name AS category, a.name AS account, t.pending,
      CASE WHEN t.split_id IS NULL THEN NULL ELSE t.total_amount END AS part_of_split_totaling
    ${base} ORDER BY t.date DESC, t.transaction_id LIMIT ?`,
    )
    .all(...params, limit);
  return { match_count: agg.n, sum_of_matches: round2(agg.total), returned: rows.length, transactions: rows };
}

function spendingBreakdown(db, input) {
  const from = validDate(input.from);
  const to = validDate(input.to);
  if (!from || !to) return { error: 'from and to must be YYYY-MM-DD dates' };
  const key = { category: 'c.name', merchant: 'COALESCE(t.merchant_name, t.name)', month: 'substr(t.date, 1, 7)' }[
    input.group_by
  ];
  if (!key) return { error: 'group_by must be category, merchant or month' };
  const params = [from, to];
  let extra = '';
  if (str(input.category)) {
    extra = ' AND c.name = ? COLLATE NOCASE';
    params.push(input.category.trim());
  }
  const rows = db
    .prepare(
      `SELECT ${key} AS name, ROUND(SUM(t.amount), 2) AS spent, COUNT(DISTINCT t.transaction_id) AS transactions
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?${extra}
    GROUP BY 1 ORDER BY ${input.group_by === 'month' ? '1' : 'spent DESC'} LIMIT 100`,
    )
    .all(...params);
  return { from, to, total: round2(rows.reduce((s, r) => s + r.spent, 0)), groups: rows };
}

function overview(db, today) {
  const accounts = db
    .prepare(
      `SELECT a.name, a.type, a.subtype, a.balance_current AS balance, a.interest_rate,
      i.institution_name AS institution, i.kind = 'manual' AS entered_by_hand
    FROM accounts a JOIN items i USING (item_id) ORDER BY i.institution_name, a.name`,
    )
    .all();
  const goals = db.prepare('SELECT name, target_amount, saved_amount, target_date, is_emergency_fund FROM goals').all();
  const month = monthSummary(db, today.slice(0, 7));
  return { today, accounts, net_worth: currentNetWorth(db), goals, this_month: month };
}

export function runTool(db, today, name, input = {}) {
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
      if (plan.plans) for (const p of Object.values(plan.plans)) delete p.schedule;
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
