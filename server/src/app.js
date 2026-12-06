import express from 'express';
import { VERSION } from './version.js';
import { createPasscodeGuard, securityHeaders, isPushEndpoint } from './security.js';
import { encrypt, decrypt } from './crypto.js';
import { syncAll, syncItem, readAccessToken } from './sync.js';
import { describePlaidError } from './plaid.js';
import {
  categorizeAll, rulePatternFor, saveRule, rulesWithCounts, previewRule, ruleSuggestions,
  ruleFields, updateRule, releaseHandPicked,
} from './categories.js';
import {
  listManualAccounts, createManualAccount, updateManualAccount, deleteManualAccount, updateDebtTerms,
  MANUAL_KINDS,
} from './manual.js';
import { debtPlan } from './debt.js';
import { mortgageSummary } from './mortgage.js';
import { mortgagePayoff, savePlan } from './payoff.js';
import { homeSummary, refreshHomeValues, PROPERTY_TYPES } from './homevalue.js';
import { spendingTrends } from './trends.js';
import { friendlyAskError } from './ask.js';
import { recordNetWorth } from './networth.js';
import { createPasskeys, SESSION_PREFIX } from './passkeys.js';
import {
  monthSummary, suggestAllocations, applyAllocations, undoAllocations,
  getSettings, saveSettings, monthBounds,
} from './budget.js';
import { existsSync } from 'node:fs';
import { localToday, addDays, isDate } from './dates.js';
import { transaction } from './db.js';
import { createAskLimiter } from './asklimit.js';
import { loadRecurring } from './recurring.js';
import { cashForecast } from './forecast.js';
import { billCalendar } from './calendar.js';
import { netWorthHistory } from './networth.js';
import { investmentSummary, investmentHistory } from './investments.js';
import { retirementSummary, savePlan as saveRetirementPlan, PLAN_DEFAULTS as RETIREMENT_DEFAULTS } from './retirement.js';
import { weeklyDigest, checkAlerts } from './alerts.js';
import { afterSync } from './jobs.js';
import { taxSummary, saveTaxSettings, setTaxTag, effectiveTaxTag, taxCsv } from './taxes.js';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { monthlyReport } from './report.js';
import { backupStatus, backupAndRecord } from './backup.js';
import {
  addReceipt, getReceipt, deleteReceipt, listReceipts, MAX_RECEIPT_BYTES, RECEIPT_TYPES,
} from './receipts.js';
import { getSplits, splitsFor, saveSplits, setSplitTaxTag } from './splits.js';
import {
  fundPlan, createFund, updateFund, deleteFund, addContribution, deleteContribution, fundActivity,
  setTransactionFund, fundLabels, checkFundId,
} from './funds.js';

const LINK_PRODUCTS = {
  // Liabilities is optional: banks that hold your mortgage, card or student
  // loan send its rate, payment and due date; others link just the same.
  bank: { products: ['transactions'], optional_products: ['liabilities'] },
  // Brokerages like Robinhood: holdings and balances rather than spending.
  investments: { products: ['investments'] },
  // Mortgage lenders and loan servicers, which often have no transactions.
  liabilities: { products: ['liabilities'] },
};
const linkKind = (k) => (Object.hasOwn(LINK_PRODUCTS, k) ? k : 'bank');

export function createApp({
  db, plaid, config, notifier = null, pushPublicKey = null, ask = null, now = () => new Date(), guardOptions = {},
  fetchImpl = undefined,
}) {
  const timezone = config.timezone || 'America/Denver';
  const today = () => localToday(timezone, now());
  const runAfterSync = () => afterSync({ db, config: { ...config, timezone }, notifier, now });
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));

  if (config.corsOrigin) {
    app.use((req, res, next) => {
      res.set('Access-Control-Allow-Origin', config.corsOrigin);
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  // No login needed, so it says as little as possible: the version and Plaid
  // environment are behind the passcode at /api/info.
  app.get('/api/health', (req, res) => res.json({
    ok: true,
    demo: Boolean(config.demo),
    // Only in demo mode with the built-in passcode, so the lock screen can show it.
    ...(config.demoPasscodeHint ? { demoPasscode: config.demoPasscodeHint } : {}),
  }));

  // Face ID unlock: these routes trade a Face ID signature for a session token.
  const passkeys = createPasskeys({ db, config, now: () => now().getTime() });
  passkeys.publicRoutes(app);

  // Single-user app: every other route needs the passcode, or a session token
  // from a Face ID unlock, as a bearer token. Repeated wrong passcodes lock the
  // API for a while (see security.js).
  const passcodeGuard = createPasscodeGuard(config.appPasscode, guardOptions);
  app.use('/api', (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token.startsWith(SESSION_PREFIX)) {
      // An ended Face ID session isn't a wrong passcode, so it doesn't count toward the lockout.
      return passkeys.checkSession(token) ? next() : res.status(401).json({ error: 'Unauthorized' });
    }
    passcodeGuard(req, res, next);
  });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      // Never log the raw error: Plaid's axios errors include the API secret header.
      console.error(describePlaidError(err));
      const status = err.status || (err.response ? 502 : 500);
      // Plaid's own messages and errors we raised on purpose (with a status) are
      // meant for the app. Anything else is internal, so it stays in the log.
      const error = err.status || err.response ? describePlaidError(err) : 'Something went wrong. The server log has details.';
      res.status(status).json({ error });
    }
  };

  // Version and Plaid environment, for Settings. Behind the passcode.
  app.get('/api/info', (req, res) => res.json({
    version: VERSION,
    plaidEnv: config.plaidEnv,
    demo: Boolean(config.demo),
    // The app uses these for "this month", so it agrees with the server.
    timezone,
    today: today(),
  }));

  // Demo mode has no Plaid keys, so linking is off.
  app.use('/api/link', (req, res, next) => (config.demo
    ? res.status(403).json({ error: 'Linking accounts is off in demo mode. Set up your own server to link real accounts.' })
    : next()));

  // Step 1 of linking: the app asks for a link token and opens Plaid Link with it.
  app.post('/api/link/token', wrap(async (req, res) => {
    const kind = linkKind(req.body?.kind);
    const { data } = await plaid.linkTokenCreate({
      user: { client_user_id: 'owner' },
      client_name: 'Budget',
      language: 'en',
      country_codes: ['US'],
      ...LINK_PRODUCTS[kind],
      ...(kind === 'bank' ? { transactions: { days_requested: 730 } } : {}),
      ...(config.plaidRedirectUri ? { redirect_uri: config.plaidRedirectUri } : {}),
    });
    res.json({ link_token: data.link_token, expiration: data.expiration });
  }));

  // Step 2 of linking: Plaid Link hands back a public token, which we swap for
  // a long-lived access token, store encrypted, and sync right away.
  app.post('/api/link/exchange', wrap(async (req, res) => {
    const { public_token: publicToken, institution, kind: rawKind } = req.body || {};
    if (!publicToken) return res.status(400).json({ error: 'public_token is required' });
    const kind = linkKind(rawKind);
    const { data } = await plaid.itemPublicTokenExchange({ public_token: publicToken });
    db.prepare(`
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc`)
      .run(data.item_id, encrypt(data.access_token, config.encryptionKey),
        institution?.institution_id ?? null, institution?.name ?? null, kind);
    const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(data.item_id);
    const sync = await syncItem(db, plaid, config.encryptionKey, item, { timezone });
    await runAfterSync();
    res.json({ item_id: data.item_id, sync });
  }));

  app.post('/api/sync', wrap(async (req, res) => {
    const result = await syncAll(db, plaid, config.encryptionKey, { timezone });
    await runAfterSync();
    res.json(result);
  }));

  app.get('/api/items', (req, res) => {
    res.json(db.prepare(`
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at FROM items
      WHERE kind != 'manual' ORDER BY created_at`).all());
  });

  app.delete('/api/items/:itemId', wrap(async (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.itemId);
    if (!item || item.kind === 'manual') return res.status(404).json({ error: 'Not found' });
    const accessToken = readAccessToken(item, config.encryptionKey);
    // A connection saved under an old ENCRYPTION_KEY can't be read, so Plaid can't
    // be told. Remove it here anyway so it can be linked again; it can be
    // disconnected at Plaid through my.plaid.com.
    // Demo connections were never at Plaid.
    const atPlaid = Boolean(accessToken) && !item.item_id.startsWith('demo-');
    if (atPlaid) await plaid.itemRemove({ access_token: accessToken });
    db.prepare('DELETE FROM items WHERE item_id = ?').run(item.item_id);
    res.json({ removed: item.item_id, plaid_notified: atPlaid });
  }));

  app.get('/api/accounts', (req, res) => {
    res.json(db.prepare(`
      SELECT a.*, i.institution_name, i.kind, i.kind = 'manual' AS manual FROM accounts a JOIN items i USING (item_id)
      ORDER BY i.institution_name, a.name`).all());
  });

  // ---- Accounts you enter yourself (cash, car, home, crypto, loans) -------------

  const recordToday = () => recordNetWorth(db, today());

  app.get('/api/manual-accounts', (req, res) => {
    res.json({
      kinds: Object.entries(MANUAL_KINDS).map(([id, k]) => ({ id, label: k.label, debt: Boolean(k.debt) })),
      accounts: listManualAccounts(db),
      property_types: PROPERTY_TYPES,
      home_value_auto: Boolean(config.rentcastApiKey),
    });
  });

  // A home with automatic updates on gets its first estimate as soon as it's
  // saved (only when one is due, so re-saving doesn't use up requests).
  const homeValueOpts = () => ({ apiKey: config.rentcastApiKey, today: today(), fetchImpl, limit: config.rentcastMonthlyLimit });
  const homesNow = () => homeSummary(db, { autoAvailable: Boolean(config.rentcastApiKey), today: today(), limit: config.rentcastMonthlyLimit });
  const refreshIfHome = async (account) => {
    if (account?.manual_kind !== 'property' || !account.auto_update) return account;
    await refreshHomeValues(db, homeValueOpts());
    return listManualAccounts(db).find((a) => a.account_id === account.account_id) ?? account;
  };

  app.post('/api/manual-accounts', wrap(async (req, res) => {
    const account = await refreshIfHome(createManualAccount(db, req.body || {}, today()));
    recordToday();
    res.status(201).json(account);
  }));

  app.put('/api/manual-accounts/:id', wrap(async (req, res) => {
    const account = await refreshIfHome(updateManualAccount(db, req.params.id, req.body || {}, today()));
    if (!account) return res.status(404).json({ error: 'Not found' });
    recordToday();
    res.json(account);
  }));

  // ---- Home value and equity ----------------------------------------------------

  app.get('/api/homes', (req, res) => res.json(homesNow()));

  // Get a new estimate now instead of waiting for the monthly one. Uses one request.
  app.post('/api/homes/:id/refresh', wrap(async (req, res) => {
    if (!config.rentcastApiKey) {
      return res.status(400).json({ error: 'Add RENTCAST_API_KEY to the server .env to update home values automatically.' });
    }
    const [result] = await refreshHomeValues(db, { ...homeValueOpts(), accountId: req.params.id });
    if (!result) return res.status(404).json({ error: 'No home with an address and automatic updates on' });
    if (result.limited) return res.status(429).json({ error: result.error });
    if (result.error) return res.status(result.status === 401 || result.status === 403 ? 502 : 422).json({ error: result.error });
    recordToday();
    res.json(homesNow());
  }));

  app.delete('/api/manual-accounts/:id', wrap(async (req, res) => {
    if (!deleteManualAccount(db, req.params.id)) return res.status(404).json({ error: 'Not found' });
    recordToday();
    res.json({ deleted: req.params.id });
  }));

  // ---- Debt payoff planner ------------------------------------------------------

  app.get('/api/debt-plan', wrap(async (req, res) => {
    res.json(debtPlan(db, today(), { extra: req.query.extra, strategy: req.query.strategy }));
  }));

  // Interest rate and minimum payment for any card or loan (linked or yours).
  app.put('/api/accounts/:id/debt', wrap(async (req, res) => {
    const account = updateDebtTerms(db, req.params.id, req.body || {});
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  }));

  // ---- Mortgages ---------------------------------------------------------------

  app.get('/api/mortgages', (req, res) => res.json(mortgageSummary(db, today())));

  // Payoff date and interest, with your saved extra payments. Pass account_id
  // plus extra_monthly / extra_annual / annual_month / one_time to try other
  // numbers without saving them.
  app.get('/api/mortgage-payoff', wrap(async (req, res) => {
    const { account_id: accountId, ...rest } = req.query;
    const keys = ['extra_monthly', 'extra_annual', 'annual_month', 'one_time'];
    const overrides = Object.fromEntries(keys.filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
    res.json(mortgagePayoff(db, today(), { accountId, overrides: accountId && Object.keys(overrides).length ? overrides : null }));
  }));

  app.put('/api/mortgages/:id/plan', wrap(async (req, res) => {
    const plan = savePlan(db, req.params.id, req.body || {});
    if (!plan) return res.status(404).json({ error: 'Not found' });
    res.json(plan);
  }));

  // ---- Retirement projection ----------------------------------------------------

  // Your saved plan and the projection. Pass any plan field in the query to
  // try other numbers without saving them.
  app.get('/api/retirement', wrap(async (req, res) => {
    const overrides = Object.fromEntries(Object.keys(RETIREMENT_DEFAULTS)
      .filter((k) => req.query[k] !== undefined).map((k) => [k, req.query[k]]));
    res.json(retirementSummary(db, today(), Object.keys(overrides).length ? overrides : null));
  }));

  app.put('/api/retirement/plan', wrap(async (req, res) => {
    saveRetirementPlan(db, req.body || {});
    res.json(retirementSummary(db, today()));
  }));

  // ---- Spending trends ----------------------------------------------------------

  app.get('/api/trends', wrap(async (req, res) => {
    const months = Math.min(Math.max(Number(req.query.months) || 6, 3), 12);
    res.json(spendingTrends(db, today(), { months }));
  }));

  // ---- Ask your budget ----------------------------------------------------------

  const askLimiter = createAskLimiter(config.askLimits, () => now().getTime());
  app.get('/api/ask', (req, res) => res.json({ enabled: Boolean(ask) }));

  app.post('/api/ask', async (req, res) => {
    if (!ask) {
      return res.status(503).json({ error: 'Asking questions needs an Anthropic API key. Add ANTHROPIC_API_KEY to the server .env and restart it.' });
    }
    const question = String(req.body?.question ?? '').trim();
    if (!question) return res.status(400).json({ error: 'Type a question first' });
    if (question.length > 2000) return res.status(400).json({ error: 'That question is too long' });
    const limited = askLimiter.take();
    if (limited) {
      res.set('Retry-After', String(limited.retryAfter));
      return res.status(429).json({ error: limited.message });
    }
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    try {
      res.json(await ask(db, today(), question, history));
    } catch (err) {
      const friendly = friendlyAskError(err);
      // Log the kind of failure only, never request contents (they hold your financial data).
      console.error('Ask failed:', friendly?.message ?? err.message);
      res.status(friendly?.status ?? 500).json({ error: friendly?.message ?? 'Something went wrong answering that.' });
    }
  });

  app.get('/api/transactions', (req, res) => {
    const { from, to, account_id: accountId } = req.query;
    const limit = Math.min(Number(req.query.limit) || 200, 2000);
    const where = [];
    const params = [];
    if (from) { where.push('t.date >= ?'); params.push(from); }
    if (to) { where.push('t.date <= ?'); params.push(to); }
    if (accountId) { where.push('t.account_id = ?'); params.push(accountId); }
    // A split transaction is in a category if one of its parts is.
    const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
    if (categoryId) {
      where.push(`(t.category_id = ? AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
        OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.category_id = ?))`);
      params.push(categoryId, categoryId);
    }
    if (req.query.q) {
      where.push("(t.name LIKE ? OR COALESCE(t.merchant_name, '') LIKE ?)");
      params.push(`%${req.query.q}%`, `%${req.query.q}%`);
    }
    const sql = `
      SELECT t.*, a.name AS account_name, a.type AS account_type, c.name AS category, c.kind AS category_kind,
        x.tag AS tax_tag,
        (SELECT COUNT(*) FROM receipts r WHERE r.transaction_id = t.transaction_id) AS receipt_count
      FROM transactions t JOIN accounts a USING (account_id)
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.date DESC, t.transaction_id LIMIT ?`;
    const rows = db.prepare(sql).all(...params, limit);
    const splits = splitsFor(db, rows.map((t) => t.transaction_id));
    const funds = fundLabels(db);
    const fundOf = (id) => (id ? funds.get(id)?.label ?? null : null);
    res.json(rows.map((t) => {
      const { tag, source } = effectiveTaxTag(t);
      const parts = (splits.get(t.transaction_id) ?? []).map((p) => ({ ...p, fund: fundOf(p.fund_id) }));
      t.fund = fundOf(t.fund_id);
      const out = { ...t, tax_tag: tag, tax_tag_source: source, tax_tag_set: t.tax_tag ?? null, splits: parts };
      // How much of it counts toward the category you filtered by.
      if (categoryId && parts.length) {
        out.category_amount = Math.round(parts.filter((s) => s.category_id === categoryId)
          .reduce((sum, s) => sum + s.amount, 0) * 100) / 100;
      }
      return out;
    }));
  });

  app.get('/api/holdings', (req, res) => {
    res.json(db.prepare(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      ORDER BY h.institution_value DESC`).all());
  });

  app.get('/api/investments', (req, res) => res.json(investmentSummary(db, today())));

  app.get('/api/investments/history', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(investmentHistory(db, addDays(today(), -days)));
  });

  // ---- Categories and rules -------------------------------------------------

  app.get('/api/categories', (req, res) => {
    res.json(db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all());
  });

  const CATEGORY_KINDS = ['expense', 'income', 'transfer'];
  const badKind = (kind) => !CATEGORY_KINDS.includes(kind);

  app.post('/api/categories', wrap(async (req, res) => {
    const { name, kind = 'expense', monthly_budget: budget = 0 } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name is required' });
    if (badKind(kind)) return res.status(400).json({ error: `kind must be one of ${CATEGORY_KINDS.join(', ')}` });
    const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
    const r = db.prepare('INSERT INTO categories (name, kind, monthly_budget, sort_order) VALUES (?, ?, ?, ?)')
      .run(name.trim(), kind, Number(budget) || 0, max + 1);
    res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ?').get(r.lastInsertRowid));
  }));

  app.put('/api/categories/:id', wrap(async (req, res) => {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(req.params.id));
    if (!cat) return res.status(404).json({ error: 'Not found' });
    // Only these fields can change; anything else in the body is ignored.
    const body = req.body || {};
    const next = { ...cat };
    for (const key of ['name', 'kind', 'monthly_budget', 'sort_order']) {
      if (body[key] !== undefined) next[key] = body[key];
    }
    if (typeof next.name !== 'string' || !next.name.trim()) return res.status(400).json({ error: 'name is required' });
    if (badKind(next.kind)) return res.status(400).json({ error: `kind must be one of ${CATEGORY_KINDS.join(', ')}` });
    db.prepare('UPDATE categories SET name = ?, kind = ?, monthly_budget = ?, sort_order = ? WHERE id = ?')
      .run(String(next.name).trim(), next.kind, Number(next.monthly_budget) || 0, Number(next.sort_order) || 0, cat.id);
    res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(cat.id));
  }));

  app.delete('/api/categories/:id', wrap(async (req, res) => {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(req.params.id));
    if (!cat) return res.status(404).json({ error: 'Not found' });
    if (cat.name === 'Uncategorized') return res.status(400).json({ error: 'Uncategorized cannot be deleted' });
    // All or nothing, so a failure part way doesn't leave things half moved.
    transaction(db, () => {
      db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
      // Hand-picked transactions in that category go back to automatic.
      db.prepare("UPDATE transactions SET category_source = NULL WHERE category_id IS NULL").run();
      // Parts of split transactions in that category move to Uncategorized.
      db.prepare(`UPDATE transaction_splits SET category_id = (SELECT id FROM categories WHERE name = 'Uncategorized')
        WHERE category_id IS NULL`).run();
      categorizeAll(db);
    });
    res.json({ deleted: cat.id });
  }));

  // Rules, newest first, with how many transactions each one sorts.
  app.get('/api/rules', (req, res) => res.json(rulesWithCounts(db)));

  // Merchants you keep moving by hand: offered as rules.
  app.get('/api/rules/suggestions', (req, res) => res.json(ruleSuggestions(db)));

  app.get('/api/rules/preview', (req, res) => res.json(previewRule(db, req.query, today())));

  const checkRule = (f) => {
    if (!f.pattern || !f.category_id) return 'pattern and category_id are required';
    if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) return 'Unknown category';
    if (f.min_amount != null && f.max_amount != null && f.min_amount > f.max_amount) return 'The smallest amount is bigger than the largest';
    if (f.fund_id != null && !db.prepare('SELECT 1 FROM funds WHERE id = ?').get(f.fund_id)) return 'Unknown fund';
    return null;
  };

  // include_by_hand: also re-sort past transactions you categorized yourself
  // that this rule catches.
  const afterRuleSaved = (id, body) => {
    const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
    const released = body?.include_by_hand ? releaseHandPicked(db, rule) : 0;
    return { id, recategorized: categorizeAll(db), released };
  };

  app.post('/api/rules', wrap(async (req, res) => {
    const f = ruleFields(req.body, {}, today());
    const problem = checkRule(f);
    if (problem) return res.status(400).json({ error: problem });
    res.status(201).json(transaction(db, () => afterRuleSaved(saveRule(db, f), req.body)));
  }));

  app.put('/api/rules/:id', wrap(async (req, res) => {
    const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(Number(req.params.id));
    if (!rule) return res.status(404).json({ error: 'Not found' });
    const f = ruleFields(req.body, rule, today());
    const problem = checkRule(f);
    if (problem) return res.status(400).json({ error: problem });
    res.json(transaction(db, () => {
      updateRule(db, rule.id, f);
      return afterRuleSaved(rule.id, req.body);
    }));
  }));

  app.delete('/api/rules/:id', wrap(async (req, res) => {
    res.json(transaction(db, () => {
      db.prepare('DELETE FROM rules WHERE id = ?').run(Number(req.params.id));
      return { recategorized: categorizeAll(db) };
    }));
  }));

  // Change one transaction's category. With remember: true, also create a
  // rule so future transactions from the same merchant land there too
  // (apply_past: false keeps past ones where they are). Without it, the reply
  // says how many other transactions from the merchant sit elsewhere, so the
  // app can offer a rule.
  app.patch('/api/transactions/:id', wrap(async (req, res) => {
    const txn = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const { category_id: categoryId, remember, apply_past: applyPast } = req.body || {};
    let rule = null;
    let offer = null;
    if (categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(Number(categoryId))) {
      return res.status(400).json({ error: 'Unknown category' });
    }
    // The category, splits, rule and re-sort are saved together or not at all.
    transaction(db, () => {
      if (categoryId === null) {
        // Back to automatic.
        db.prepare('UPDATE transactions SET category_source = NULL WHERE transaction_id = ?').run(txn.transaction_id);
        categorizeAll(db);
      } else {
        db.prepare("UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id = ?")
          .run(Number(categoryId), txn.transaction_id);
        // One category for the whole thing replaces a split.
        db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(txn.transaction_id);
        const pattern = rulePatternFor(txn);
        if (remember && pattern) {
          const id = saveRule(db, ruleFields({ pattern, category_id: categoryId, apply_past: applyPast !== false }, {}, today()));
          rule = { id, pattern, recategorized: categorizeAll(db) };
        } else if (pattern) {
          const others = db.prepare(`SELECT COUNT(*) AS n FROM transactions
            WHERE transaction_id != ? AND category_source IS NOT 'user' AND (category_id IS NOT ?)
              AND instr(lower(COALESCE(merchant_name, '') || ' ' || name), lower(?)) > 0`)
            .get(txn.transaction_id, Number(categoryId), pattern).n;
          offer = { pattern, category_id: Number(categoryId), others };
        }
      }
    });
    res.json({
      ...db.prepare(`
        SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE transaction_id = ?`).get(txn.transaction_id),
      splits: getSplits(db, txn.transaction_id),
      rule,
      offer,
    });
  }));

  // Split one transaction across categories. splits: [{ category_id, amount,
  // note?, tax_tag? }] adding up to the transaction's amount; [] un-splits it.
  app.put('/api/transactions/:id/splits', wrap(async (req, res) => {
    const splits = saveSplits(db, req.params.id, req.body?.splits);
    res.json({ transaction_id: req.params.id, splits });
  }));
  // Which sinking fund paid for this. fund_id: a fund or group, null = none,
  // 'auto' = let auto-rules decide. remember: true also makes the merchant's
  // rule (or a new one) send future ones to the same fund.
  app.put('/api/transactions/:id/fund', wrap(async (req, res) => {
    const txn = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const fundId = req.body?.fund_id === 'auto' ? 'auto' : checkFundId(db, req.body?.fund_id);
    let rule = null;
    const pattern = rulePatternFor(txn);
    const out = transaction(db, () => {
      const saved = setTransactionFund(db, txn.transaction_id, fundId);
      if (req.body?.remember && fundId != null && fundId !== 'auto' && pattern) {
        // Reuse the merchant's plain rule if there is one, so its category and start day stay.
        const existing = db.prepare(`SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL`).get(pattern);
        let id;
        if (existing) {
          db.prepare('UPDATE rules SET fund_id = ? WHERE id = ?').run(fundId, existing.id);
          id = existing.id;
        } else {
          id = saveRule(db, ruleFields({ pattern, category_id: txn.category_id, fund_id: fundId, apply_past: req.body.apply_past !== false }, {}, today()));
        }
        const before = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?').get(fundId).n;
        categorizeAll(db);
        rule = { id, pattern, moved: db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?').get(fundId).n - before };
      }
      return saved;
    });
    res.json({ transaction_id: txn.transaction_id, ...out, fund: out.fund_id ? fundLabels(db).get(out.fund_id)?.label : null, rule });
  }));

  app.put('/api/transactions/:id/splits/:splitId/tax', wrap(async (req, res) => {
    setSplitTaxTag(db, req.params.id, req.params.splitId, req.body?.tag ?? null);
    res.json({ ok: true });
  }));

  // ---- Receipt photos -------------------------------------------------------
  // The app uploads the shrunk photo as the raw request body. Photos are only
  // ever served to a signed-in app (the guard above covers every /api route),
  // and never cached by the browser on disk.

  app.get('/api/transactions/:id/receipts', (req, res) => res.json(listReceipts(db, req.params.id)));

  app.post('/api/transactions/:id/receipts',
    express.raw({ type: RECEIPT_TYPES, limit: MAX_RECEIPT_BYTES }),
    wrap(async (req, res) => {
      res.status(201).json(addReceipt(db, req.params.id, Buffer.isBuffer(req.body) ? req.body : null));
    }));

  app.get('/api/receipts/:id', (req, res) => {
    const receipt = getReceipt(db, req.params.id);
    if (!receipt) return res.status(404).json({ error: 'Not found' });
    res.set({
      'Content-Type': receipt.mime,
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(receipt.data));
  });

  app.delete('/api/receipts/:id', (req, res) => {
    if (!deleteReceipt(db, req.params.id)) return res.status(404).json({ error: 'Not found' });
    res.json({ removed: Number(req.params.id) });
  });

  // ---- Budgets, goals and month-end ------------------------------------------

  const monthParam = (req) => {
    const month = req.query.month || req.params.month || today().slice(0, 7);
    monthBounds(month);
    return month;
  };

  app.get('/api/summary', wrap(async (req, res) => res.json(monthSummary(db, monthParam(req)))));

  app.put('/api/budgets/:month/:categoryId', wrap(async (req, res) => {
    const month = monthParam(req);
    const amount = Number(req.body?.amount);
    if (!(amount >= 0)) return res.status(400).json({ error: 'amount must be 0 or more' });
    db.prepare(`INSERT INTO month_budgets (month, category_id, amount) VALUES (?, ?, ?)
      ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`)
      .run(month, Number(req.params.categoryId), amount);
    res.json(monthSummary(db, month));
  }));

  app.get('/api/months/:month/suggestions', wrap(async (req, res) => {
    res.json(suggestAllocations(db, monthParam(req), { today: today() }));
  }));

  app.post('/api/months/:month/apply', wrap(async (req, res) => {
    const allocations = req.body?.allocations;
    if (!Array.isArray(allocations)) return res.status(400).json({ error: 'allocations must be a list' });
    try {
      res.json({ applied: applyAllocations(db, monthParam(req), allocations) });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  }));

  app.delete('/api/months/:month/apply', wrap(async (req, res) => {
    undoAllocations(db, monthParam(req));
    res.json({ undone: true });
  }));

  // Each goal with how much it needs per month to hit its date.
  app.get('/api/goals', (req, res) => {
    const goals = db.prepare('SELECT * FROM goals ORDER BY is_emergency_fund DESC, target_date IS NULL, target_date, id').all();
    const month = today().slice(0, 7);
    const [y1, m1] = month.split('-').map(Number);
    res.json(goals.map((g) => {
      const gap = g.target_amount ? Math.max(0, g.target_amount - g.saved_amount) : null;
      let monthsLeft = null, monthly = null;
      if (gap && g.target_date) {
        const [y2, m2] = g.target_date.split('-').map(Number);
        monthsLeft = Math.max(1, (y2 - y1) * 12 + (m2 - m1));
        monthly = Math.ceil(gap / monthsLeft);
      }
      const contributed = db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?").get(g.id).s;
      return { ...g, remaining: gap, months_left: monthsLeft, monthly_needed: monthly, from_month_end: contributed,
        done: g.target_amount ? g.saved_amount >= g.target_amount : false };
    }));
  });

  app.post('/api/goals', wrap(async (req, res) => {
    const { name, target_amount: target, target_date: date, saved_amount: saved = 0 } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'name is required' });
    const r = db.prepare('INSERT INTO goals (name, target_amount, target_date, saved_amount) VALUES (?, ?, ?, ?)')
      .run(name.trim(), target ? Number(target) : null, date || null, Number(saved) || 0);
    res.status(201).json(db.prepare('SELECT * FROM goals WHERE id = ?').get(r.lastInsertRowid));
  }));

  app.put('/api/goals/:id', wrap(async (req, res) => {
    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(req.params.id));
    if (!goal) return res.status(404).json({ error: 'Not found' });
    const g = { ...goal, ...req.body };
    db.prepare('UPDATE goals SET name = ?, target_amount = ?, target_date = ?, saved_amount = ? WHERE id = ?')
      .run(String(g.name).trim(), g.target_amount === '' || g.target_amount == null ? null : Number(g.target_amount),
        g.target_date || null, Number(g.saved_amount) || 0, goal.id);
    res.json(db.prepare('SELECT * FROM goals WHERE id = ?').get(goal.id));
  }));

  app.delete('/api/goals/:id', wrap(async (req, res) => {
    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(req.params.id));
    if (goal?.is_emergency_fund) return res.status(400).json({ error: 'The emergency fund cannot be deleted' });
    db.prepare('DELETE FROM goals WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: Number(req.params.id) });
  }));

  // ---- Sinking funds ------------------------------------------------------------

  app.get('/api/funds', (req, res) => res.json(fundPlan(db, today())));

  app.post('/api/funds', wrap(async (req, res) => {
    const id = createFund(db, req.body || {});
    res.status(201).json({ id, ...fundPlan(db, today()) });
  }));

  app.put('/api/funds/:id', wrap(async (req, res) => {
    updateFund(db, req.params.id, req.body || {});
    res.json(fundPlan(db, today()));
  }));

  app.delete('/api/funds/:id', wrap(async (req, res) => {
    res.json({ deleted: deleteFund(db, req.params.id) });
  }));

  app.get('/api/funds/:id/activity', wrap(async (req, res) => res.json(fundActivity(db, req.params.id))));

  // Put money in (amount > 0) or take it out (amount < 0) by hand.
  app.post('/api/funds/:id/contributions', wrap(async (req, res) => {
    const id = addContribution(db, req.params.id, req.body || {}, today());
    res.status(201).json({ id, ...fundPlan(db, today()) });
  }));

  app.delete('/api/fund-contributions/:id', wrap(async (req, res) => {
    deleteContribution(db, req.params.id);
    res.json(fundPlan(db, today()));
  }));

  // ---- Insights ---------------------------------------------------------------

  app.get('/api/recurring', (req, res) => {
    const { bills, income } = loadRecurring(db, today());
    const strip = ({ transaction_ids, ...rest }) => rest;
    res.json({
      bills: bills.map(strip),
      income: income.map(strip),
      monthly_total: Math.round(bills.reduce((s, b) => s + b.monthly_cost, 0) * 100) / 100,
    });
  });

  app.get('/api/forecast', (req, res) => res.json(cashForecast(db, today())));

  // Bills and paychecks on a month calendar, with the projected checking balance.
  app.get('/api/bill-calendar', wrap(async (req, res) => res.json(billCalendar(db, today(), monthParam(req)))));

  app.get('/api/net-worth', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(netWorthHistory(db, addDays(today(), -days)));
  });

  // The look back at a finished month (sent as a notification on the 1st).
  app.get('/api/reports/:month', wrap(async (req, res) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.params.month)) return res.status(400).json({ error: 'month must look like YYYY-MM' });
    res.json(monthlyReport(db, req.params.month));
  }));

  app.get('/api/digest', (req, res) => {
    const { date } = req.query;
    if (date !== undefined && !isDate(date)) return res.status(400).json({ error: 'date must look like YYYY-MM-DD' });
    res.json(weeklyDigest(db, date || today()));
  });

  // ---- Alerts and push ----------------------------------------------------------

  app.get('/api/alerts', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const rows = db.prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT ?').all(limit)
      .map((a) => ({ ...a, data: a.data ? JSON.parse(a.data) : null, read: Boolean(a.read) }));
    const unread = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE read = 0').get().n;
    res.json({ unread, alerts: rows });
  });

  app.post('/api/alerts/read', (req, res) => {
    db.prepare('UPDATE alerts SET read = 1 WHERE read = 0').run();
    res.json({ ok: true });
  });

  // Re-check alerts now (they also run after every sync).
  app.post('/api/alerts/check', wrap(async (req, res) => {
    const created = checkAlerts(db, today());
    await notifier?.send(created);
    res.json({ created: created.length });
  }));

  passkeys.privateRoutes(app);

  app.get('/api/push/key', (req, res) => res.json({ publicKey: pushPublicKey }));

  app.post('/api/push/subscribe', (req, res) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ error: 'A push subscription is required' });
    }
    if (!isPushEndpoint(sub.endpoint)) {
      return res.status(400).json({ error: 'That is not a known push service' });
    }
    const clean = {
      endpoint: String(sub.endpoint),
      expirationTime: sub.expirationTime ?? null,
      keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
    };
    db.prepare(`INSERT INTO push_subscriptions (endpoint, subscription) VALUES (?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`).run(clean.endpoint, JSON.stringify(clean));
    res.json({ subscribed: true });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    if (req.body?.endpoint) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(req.body.endpoint);
    res.json({ subscribed: false });
  });

  app.post('/api/push/test', wrap(async (req, res) => {
    const result = await notifier?.send([{ kind: 'test', title: 'Notifications are on', body: "You'll hear from Budget here.", url: '#/insights' }]);
    res.json(result ?? { sent: 0 });
  }));

  // ---- Tax helper -------------------------------------------------------------

  const taxYear = (req) => {
    const y = Number(req.query.year || req.params.year || today().slice(0, 4));
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw Object.assign(new Error('Pick a year'), { status: 400 });
    return y;
  };
  app.get('/api/taxes', wrap(async (req, res) => res.json(taxSummary(db, taxYear(req), today()))));
  app.put('/api/taxes/:year', wrap(async (req, res) => {
    const year = taxYear(req);
    saveTaxSettings(db, year, req.body || {});
    res.json(taxSummary(db, year, today()));
  }));
  app.get('/api/taxes/:year/export.csv', wrap(async (req, res) => {
    const year = taxYear(req);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="taxes-${year}.csv"`);
    res.send(taxCsv(taxSummary(db, year, today())));
  }));
  // tag: a tax tag id, 'none' (not tax-related), or null (let the app decide).
  app.put('/api/transactions/:id/tax', wrap(async (req, res) => {
    if (!db.prepare('SELECT 1 FROM transactions WHERE transaction_id = ?').get(req.params.id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    setTaxTag(db, req.params.id, req.body?.tag ?? null);
    res.json({ ok: true });
  }));

  // Off-server backups: status, and "Back up now".
  app.get('/api/backup', (req, res) => res.json(backupStatus(db, config.backup, { now: now() })));
  app.post('/api/backup', wrap(async (req, res) => {
    const result = backupAndRecord(db, config.backup || {}, { now: now(), timezone });
    res.status(result.ok ? 200 : 400).json({ ...backupStatus(db, config.backup, { now: now() }), ok: result.ok, error: result.error });
  }));

  app.get('/api/settings', (req, res) => res.json(getSettings(db)));
  app.put('/api/settings', (req, res) => res.json(saveSettings(db, req.body || {})));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // Body errors (e.g. a photo over the size limit) come back as JSON too.
  // eslint-disable-next-line no-unused-vars
  app.use('/api', (err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ error: status === 413 ? 'That photo is too large' : status < 500 ? 'Bad request' : 'Something went wrong' });
  });

  // ---- The web app ------------------------------------------------------------
  // In production the built React app (web/dist) is served from here too, so
  // there is one thing to host.
  const webDist = config.webDist ?? join(dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(join(webDist, 'index.html')));
  }

  return app;
}
