import express from 'express';
import { encrypt } from '../crypto.js';
import { syncAll, syncItem, readAccessToken } from '../sync.js';
import {
  listManualAccounts,
  createManualAccount,
  updateManualAccount,
  deleteManualAccount,
  updateDebtTerms,
  MANUAL_KINDS,
} from '../manual.js';
import { debtPlan } from '../debt.js';
import { mortgageSummary } from '../mortgage.js';
import { mortgagePayoff, savePlan } from '../payoff.js';
import { homeSummary, refreshHomeValues, PROPERTY_TYPES } from '../homevalue.js';
import { recordNetWorth } from '../networth.js';
import { addDays } from '../dates.js';
import { investmentSummary, investmentHistory } from '../investments.js';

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

// Linking and syncing with Plaid, accounts you enter yourself, homes, debts, mortgages and investments.
export default function accountsRoutes({ db, plaid, config, now, fetchImpl, timezone, today, runAfterSync }) {
  const router = express.Router();

  // Demo mode has no Plaid keys, so linking is off.
  router.use('/link', (req, res, next) =>
    config.demo
      ? res
          .status(403)
          .json({ error: 'Linking accounts is off in demo mode. Set up your own server to link real accounts.' })
      : next(),
  );

  // Step 1 of linking: the app asks for a link token and opens Plaid Link with it.
  router.post('/link/token', async (req, res) => {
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
  });

  // Step 2 of linking: Plaid Link hands back a public token, which we swap for
  // a long-lived access token, store encrypted, and sync right away.
  router.post('/link/exchange', async (req, res) => {
    const { public_token: publicToken, institution, kind: rawKind } = req.body || {};
    if (!publicToken) return res.status(400).json({ error: 'public_token is required' });
    const kind = linkKind(rawKind);
    const { data } = await plaid.itemPublicTokenExchange({ public_token: publicToken });
    db.prepare(
      `
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc`,
    ).run(
      data.item_id,
      encrypt(data.access_token, config.encryptionKey),
      institution?.institution_id ?? null,
      institution?.name ?? null,
      kind,
    );
    const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(data.item_id);
    const sync = await syncItem(db, plaid, config.encryptionKey, item, { timezone });
    await runAfterSync();
    res.json({ item_id: data.item_id, sync });
  });

  router.post('/sync', async (req, res) => {
    const result = await syncAll(db, plaid, config.encryptionKey, { timezone });
    await runAfterSync();
    res.json(result);
  });

  router.get('/items', (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at FROM items
      WHERE kind != 'manual' ORDER BY created_at`,
        )
        .all(),
    );
  });

  router.delete('/items/:itemId', async (req, res) => {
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
  });

  router.get('/accounts', (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT a.*, i.institution_name, i.kind, i.kind = 'manual' AS manual FROM accounts a JOIN items i USING (item_id)
      ORDER BY i.institution_name, a.name`,
        )
        .all(),
    );
  });

  // ---- Accounts you enter yourself (cash, car, home, crypto, loans) -------------

  const recordToday = () => recordNetWorth(db, today());

  router.get('/manual-accounts', (req, res) => {
    res.json({
      kinds: Object.entries(MANUAL_KINDS).map(([id, k]) => ({ id, label: k.label, debt: Boolean(k.debt) })),
      accounts: listManualAccounts(db),
      property_types: PROPERTY_TYPES,
      home_value_auto: Boolean(config.rentcastApiKey),
    });
  });

  // A home with automatic updates on gets its first estimate as soon as it's
  // saved (only when one is due, so re-saving doesn't use up requests).
  const homeValueOpts = () => ({
    apiKey: config.rentcastApiKey,
    today: today(),
    fetchImpl,
    limit: config.rentcastMonthlyLimit,
  });
  const homesNow = () =>
    homeSummary(db, {
      autoAvailable: Boolean(config.rentcastApiKey),
      today: today(),
      limit: config.rentcastMonthlyLimit,
    });
  const refreshIfHome = async (account) => {
    if (account?.manual_kind !== 'property' || !account.auto_update) return account;
    await refreshHomeValues(db, homeValueOpts());
    return listManualAccounts(db).find((a) => a.account_id === account.account_id) ?? account;
  };

  router.post('/manual-accounts', async (req, res) => {
    const account = await refreshIfHome(createManualAccount(db, req.body || {}, today()));
    recordToday();
    res.status(201).json(account);
  });

  router.put('/manual-accounts/:id', async (req, res) => {
    const account = await refreshIfHome(updateManualAccount(db, req.params.id, req.body || {}, today()));
    if (!account) return res.status(404).json({ error: 'Not found' });
    recordToday();
    res.json(account);
  });

  // ---- Home value and equity ----------------------------------------------------

  router.get('/homes', (req, res) => res.json(homesNow()));

  // Get a new estimate now instead of waiting for the monthly one. Uses one request.
  router.post('/homes/:id/refresh', async (req, res) => {
    if (!config.rentcastApiKey) {
      return res
        .status(400)
        .json({ error: 'Add RENTCAST_API_KEY to the server .env to update home values automatically.' });
    }
    const [result] = await refreshHomeValues(db, { ...homeValueOpts(), accountId: req.params.id });
    if (!result) return res.status(404).json({ error: 'No home with an address and automatic updates on' });
    if (result.limited) return res.status(429).json({ error: result.error });
    if (result.error)
      return res.status(result.status === 401 || result.status === 403 ? 502 : 422).json({ error: result.error });
    recordToday();
    res.json(homesNow());
  });

  router.delete('/manual-accounts/:id', async (req, res) => {
    if (!deleteManualAccount(db, req.params.id)) return res.status(404).json({ error: 'Not found' });
    recordToday();
    res.json({ deleted: req.params.id });
  });

  // ---- Debt payoff planner ------------------------------------------------------

  router.get('/debt-plan', async (req, res) => {
    res.json(debtPlan(db, today(), { extra: req.query.extra, strategy: req.query.strategy }));
  });

  // Interest rate and minimum payment for any card or loan (linked or yours).
  router.put('/accounts/:id/debt', async (req, res) => {
    const account = updateDebtTerms(db, req.params.id, req.body || {});
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Mortgages ---------------------------------------------------------------

  router.get('/mortgages', (req, res) => res.json(mortgageSummary(db, today())));

  // Payoff date and interest, with your saved extra payments. Pass account_id
  // plus extra_monthly / extra_annual / annual_month / one_time to try other
  // numbers without saving them.
  router.get('/mortgage-payoff', async (req, res) => {
    const { account_id: accountId, ...rest } = req.query;
    const keys = ['extra_monthly', 'extra_annual', 'annual_month', 'one_time'];
    const overrides = Object.fromEntries(keys.filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
    res.json(
      mortgagePayoff(db, today(), {
        accountId,
        overrides: accountId && Object.keys(overrides).length ? overrides : null,
      }),
    );
  });

  router.put('/mortgages/:id/plan', async (req, res) => {
    const plan = savePlan(db, req.params.id, req.body || {});
    if (!plan) return res.status(404).json({ error: 'Not found' });
    res.json(plan);
  });

  router.get('/holdings', (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      ORDER BY h.institution_value DESC`,
        )
        .all(),
    );
  });

  router.get('/investments', (req, res) => res.json(investmentSummary(db, today())));

  router.get('/investments/history', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(investmentHistory(db, addDays(today(), -days)));
  });

  return router;
}
