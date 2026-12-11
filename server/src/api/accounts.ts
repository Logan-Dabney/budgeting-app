import express from 'express';
import { addDays, monthOf, shiftMonth } from '../utils/dates.ts';
import type { ISyncService } from '../domains/accounts/interfaces/sync-service.ts';
import type { ILinkService } from '../domains/accounts/interfaces/link-service.ts';
import type { IManualAccountService } from '../domains/accounts/interfaces/manual-account-service.ts';
import type { IReadonlyMortgageService } from '../domains/accounts/interfaces/mortgage-service.ts';
import type { IReadonlyInvestmentService } from '../domains/accounts/interfaces/investment-service.ts';
import type { IHomeValueService } from '../domains/home/interfaces/home-value-service.ts';
import type { IReadonlyDebtService } from '../domains/planning/interfaces/debt-service.ts';
import type { IReadonlyAllocationService } from '../domains/budget/interfaces/allocation-service.ts';
import type { IMortgagePayoffService } from '../domains/planning/interfaces/mortgage-payoff-service.ts';
import type { IReadonlyLinkStore } from '../db/interfaces/link-store.ts';
import type { IReadonlyAccountReport } from '../db/interfaces/account-report.ts';

// Linking and syncing with Plaid, accounts you enter yourself, homes, debts, mortgages and investments.
export default function accountsRoutes({
  syncService,
  linkService,
  manualAccountService,
  homeValueService,
  debtService,
  allocationService,
  mortgageService,
  mortgagePayoffService,
  investmentService,
  readonlyLinkStore,
  accountReport,
  config,
  today,
  runAfterSync,
}: {
  syncService: ISyncService;
  linkService: ILinkService;
  manualAccountService: IManualAccountService;
  homeValueService: IHomeValueService;
  debtService: IReadonlyDebtService;
  allocationService: IReadonlyAllocationService;
  mortgageService: IReadonlyMortgageService;
  mortgagePayoffService: IMortgagePayoffService;
  investmentService: IReadonlyInvestmentService;
  readonlyLinkStore: IReadonlyLinkStore;
  accountReport: IReadonlyAccountReport;
  config: { demo?: boolean };
  today: () => string;
  runAfterSync: () => Promise<unknown>;
}) {
  const router = express.Router();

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
    const token = await linkService.createLinkToken(req.body?.kind);
    res.json({ link_token: token.link_token, expiration: token.expiration });
  });

  // Step 2 of linking: Plaid Link hands back a public token; the connection is saved and synced.
  router.post('/link/exchange', async (req, res) => {
    const { public_token: publicToken, institution, kind } = req.body || {};
    if (!publicToken) return res.status(400).json({ error: 'public_token is required' });
    const linked = await linkService.linkConnection({ publicToken, institution, kind });
    await runAfterSync();
    res.json(linked);
  });

  router.post('/sync', async (req, res) => {
    const result = await syncService.syncAllConnections();
    await runAfterSync();
    res.json(result);
  });

  router.get('/items', (req, res) => {
    res.json(readonlyLinkStore.getPlaidLinksOldestFirst());
  });

  router.delete('/items/:itemId', async (req, res) => {
    const removed = await linkService.removeConnection(req.params.itemId);
    if (!removed) return res.status(404).json({ error: 'Not found' });
    res.json(removed);
  });

  router.get('/accounts', (req, res) => {
    res.json(accountReport.getAccountsWithLinksByInstitution());
  });

  // ---- Accounts you enter yourself (cash, car, home, crypto, loans) -------------

  router.get('/manual-accounts', (req, res) => {
    res.json(manualAccountService.getManualAccountsOverview());
  });

  router.post('/manual-accounts', async (req, res) => {
    res.status(201).json(await manualAccountService.addManualAccount(req.body || {}, today()));
  });

  router.put('/manual-accounts/:id', async (req, res) => {
    const account = await manualAccountService.changeManualAccount(req.params.id, req.body || {}, today());
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Home value and equity ----------------------------------------------------

  const homesNow = () => homeValueService.getHomeSummary(today());

  router.get('/homes', (req, res) => res.json(homesNow()));

  // Get a new estimate now instead of waiting for the monthly one. Uses one request.
  router.post('/homes/:id/refresh', async (req, res) => {
    if (!homeValueService.hasHomeValueLookups()) {
      return res
        .status(400)
        .json({ error: 'Add RENTCAST_API_KEY to the server .env to update home values automatically.' });
    }
    const result = await homeValueService.refreshHome(req.params.id, today());
    if (!result) return res.status(404).json({ error: 'No home with an address and automatic updates on' });
    if (result.limited) return res.status(429).json({ error: result.error });
    if (result.error)
      return res.status(result.status === 401 || result.status === 403 ? 502 : 422).json({ error: result.error });
    res.json(homesNow());
  });

  router.delete('/manual-accounts/:id', async (req, res) => {
    if (!manualAccountService.removeManualAccount(req.params.id, today()))
      return res.status(404).json({ error: 'Not found' });
    res.json({ deleted: req.params.id });
  });

  // ---- Debt payoff planner ------------------------------------------------------

  router.get('/debt-plan', async (req, res) => {
    const now = today();
    const plan = debtService.getDebtPlan(now, {
      extra: req.query.extra as string,
      strategy: req.query.strategy as string,
    });
    // What month end targets uses the saved plan, so it can differ from a preview. The Month end
    // screen opens on last month, so ask about that one.
    const target = allocationService.getMonthEndDebt(shiftMonth(monthOf(now), -1));
    res.json({ ...plan, month_end_debt: target && { account_id: target.account_id, name: target.name } });
  });

  // Interest rate and minimum payment for any card or loan (linked or yours).
  router.put('/accounts/:id/debt', async (req, res) => {
    const account = manualAccountService.updateDebtTerms(req.params.id, req.body || {});
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Mortgages ---------------------------------------------------------------

  router.get('/mortgages', (req, res) => res.json(mortgageService.getMortgageSummary(today())));

  // Payoff date and interest, with your saved extra payments. Pass account_id
  // plus extra_monthly / extra_annual / annual_month / one_time to try other
  // numbers without saving them.
  router.get('/mortgage-payoff', async (req, res) => {
    const { account_id: accountId, ...rest } = req.query;
    const keys = ['extra_monthly', 'extra_annual', 'annual_month', 'one_time'];
    const overrides = Object.fromEntries(keys.filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
    res.json(
      mortgagePayoffService.getMortgagePayoff(today(), {
        accountId: accountId as string,
        overrides: accountId && Object.keys(overrides).length ? overrides : null,
      }),
    );
  });

  router.put('/mortgages/:id/plan', async (req, res) => {
    const plan = mortgagePayoffService.saveMortgagePlan(req.params.id, req.body || {});
    if (!plan) return res.status(404).json({ error: 'Not found' });
    res.json(plan);
  });

  router.get('/holdings', (req, res) => {
    res.json(accountReport.getHoldingsWithAccountNameLargestFirst());
  });

  router.get('/investments', (req, res) => res.json(investmentService.getInvestmentSummary(today())));

  router.get('/investments/history', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(investmentService.getInvestmentHistory(addDays(today(), -days)));
  });

  return router;
}
