import express from 'express';
import type { Data } from '../db/index.ts';
import type { IPlaidClient } from '../clients/plaid/interfaces/plaid-client.ts';
import type { IRentCastClient } from '../clients/rentcast/interfaces/rentcast-client.ts';
import { syncAll } from '../domains/accounts/sync.ts';
import { createLinkToken, linkConnection, removeConnection } from '../domains/accounts/link.ts';
import {
  manualAccountsOverview,
  addManualAccount,
  changeManualAccount,
  removeManualAccount,
  updateDebtTerms,
} from '../domains/accounts/manual.ts';
import { debtPlan } from '../domains/planning/debt.ts';
import { mortgageSummary } from '../domains/accounts/mortgage.ts';
import { mortgagePayoff, savePlan } from '../domains/planning/payoff.ts';
import { homeSummary, refreshHome } from '../domains/home/homevalue.ts';
import { addDays } from '../utils/dates.ts';
import { investmentSummary, investmentHistory } from '../domains/accounts/investments.ts';

// Linking and syncing with Plaid, accounts you enter yourself, homes, debts, mortgages and investments.
export default function accountsRoutes({
  data,
  plaidClient,
  rentcastClient,
  config,
  timezone,
  today,
  runAfterSync,
}: {
  data: Data;
  plaidClient: Pick<IPlaidClient, 'link' | 'sync'>;
  rentcastClient: IRentCastClient | null;
  config;
  timezone: string;
  today: () => string;
  runAfterSync: () => Promise<unknown>;
}) {
  const router = express.Router();
  const { encryptionKey } = config;

  // Demo mode never talks to Plaid, so linking is off.
  router.use('/link', (req, res, next) =>
    config.demo
      ? res
          .status(403)
          .json({ error: 'Linking accounts is off in demo mode. Set up your own server to link real accounts.' })
      : next(),
  );

  // Step 1 of linking: the app asks for a link token and opens Plaid Link with it.
  router.post('/link/token', async (req, res) => {
    const token = await createLinkToken(plaidClient.link, req.body?.kind, { redirectUri: config.plaidRedirectUri });
    res.json({ link_token: token.link_token, expiration: token.expiration });
  });

  // Step 2 of linking: Plaid Link hands back a public token; the connection is saved and synced.
  router.post('/link/exchange', async (req, res) => {
    const { public_token: publicToken, institution, kind } = req.body || {};
    if (!publicToken) return res.status(400).json({ error: 'public_token is required' });
    const linked = await linkConnection(
      data,
      plaidClient,
      { publicToken, institution, kind },
      { encryptionKey, timezone },
    );
    await runAfterSync();
    res.json(linked);
  });

  router.post('/sync', async (req, res) => {
    const result = await syncAll(data, plaidClient.sync, encryptionKey, { timezone });
    await runAfterSync();
    res.json(result);
  });

  router.get('/items', (req, res) => {
    res.json(data.links.getPlaidLinksOldestFirst());
  });

  router.delete('/items/:itemId', async (req, res) => {
    const removed = await removeConnection(data, plaidClient.link, encryptionKey, req.params.itemId);
    if (!removed) return res.status(404).json({ error: 'Not found' });
    res.json(removed);
  });

  router.get('/accounts', (req, res) => {
    res.json(data.reports.accounts.getAccountsWithLinksByInstitution());
  });

  // ---- Accounts you enter yourself (cash, car, home, crypto, loans) -------------

  const homeValues = () => ({ rentcast: rentcastClient, today: today(), limit: config.rentcastMonthlyLimit });

  router.get('/manual-accounts', (req, res) => {
    res.json(manualAccountsOverview(data, { homeValueAuto: Boolean(rentcastClient) }));
  });

  router.post('/manual-accounts', async (req, res) => {
    res.status(201).json(await addManualAccount(data, req.body || {}, homeValues()));
  });

  router.put('/manual-accounts/:id', async (req, res) => {
    const account = await changeManualAccount(data, req.params.id, req.body || {}, homeValues());
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Home value and equity ----------------------------------------------------

  const homesNow = () =>
    homeSummary(data, { autoAvailable: Boolean(rentcastClient), today: today(), limit: config.rentcastMonthlyLimit });

  router.get('/homes', (req, res) => res.json(homesNow()));

  // Get a new estimate now instead of waiting for the monthly one. Uses one request.
  router.post('/homes/:id/refresh', async (req, res) => {
    if (!rentcastClient) {
      return res
        .status(400)
        .json({ error: 'Add RENTCAST_API_KEY to the server .env to update home values automatically.' });
    }
    const result = await refreshHome(data, req.params.id, homeValues());
    if (!result) return res.status(404).json({ error: 'No home with an address and automatic updates on' });
    if (result.limited) return res.status(429).json({ error: result.error });
    if (result.error)
      return res.status(result.status === 401 || result.status === 403 ? 502 : 422).json({ error: result.error });
    res.json(homesNow());
  });

  router.delete('/manual-accounts/:id', async (req, res) => {
    if (!removeManualAccount(data, req.params.id, today())) return res.status(404).json({ error: 'Not found' });
    res.json({ deleted: req.params.id });
  });

  // ---- Debt payoff planner ------------------------------------------------------

  router.get('/debt-plan', async (req, res) => {
    res.json(debtPlan(data, today(), { extra: req.query.extra as string, strategy: req.query.strategy as string }));
  });

  // Interest rate and minimum payment for any card or loan (linked or yours).
  router.put('/accounts/:id/debt', async (req, res) => {
    const account = updateDebtTerms(data, req.params.id, req.body || {});
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Mortgages ---------------------------------------------------------------

  router.get('/mortgages', (req, res) => res.json(mortgageSummary(data, today())));

  // Payoff date and interest, with your saved extra payments. Pass account_id
  // plus extra_monthly / extra_annual / annual_month / one_time to try other
  // numbers without saving them.
  router.get('/mortgage-payoff', async (req, res) => {
    const { account_id: accountId, ...rest } = req.query;
    const keys = ['extra_monthly', 'extra_annual', 'annual_month', 'one_time'];
    const overrides = Object.fromEntries(keys.filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
    res.json(
      mortgagePayoff(data, today(), {
        accountId: accountId as string,
        overrides: accountId && Object.keys(overrides).length ? overrides : null,
      }),
    );
  });

  router.put('/mortgages/:id/plan', async (req, res) => {
    const plan = savePlan(data, req.params.id, req.body || {});
    if (!plan) return res.status(404).json({ error: 'Not found' });
    res.json(plan);
  });

  router.get('/holdings', (req, res) => {
    res.json(data.reports.accounts.getHoldingsWithAccountNameLargestFirst());
  });

  router.get('/investments', (req, res) => res.json(investmentSummary(data, today())));

  router.get('/investments/history', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(investmentHistory(data, addDays(today(), -days)));
  });

  return router;
}
