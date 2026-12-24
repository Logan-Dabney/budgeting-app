import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getSignedInPerson, requireOwner } from './middleware/auth.ts';
import { guardIds } from './middleware/access.ts';
import { addDays } from '../utils/dates.ts';
import type { ISyncService } from '../domains/accounts/interfaces/sync-service.ts';
import type { ILinkService } from '../domains/accounts/interfaces/link-service.ts';
import type { ISimplefinAccountService } from '../domains/accounts/interfaces/simplefin-account-service.ts';
import type { IManualAccountService } from '../domains/accounts/interfaces/manual-account-service.ts';
import type { IReadonlyMortgageService } from '../domains/accounts/interfaces/mortgage-service.ts';
import type { IReadonlyInvestmentService } from '../domains/accounts/interfaces/investment-service.ts';
import type { IHomeValueService } from '../domains/home/interfaces/home-value-service.ts';
import type { IReadonlyDebtService } from '../domains/planning/interfaces/debt-service.ts';
import type { IMortgagePayoffService } from '../domains/planning/interfaces/mortgage-payoff-service.ts';
import type { IHouseholdService } from '../domains/household/interfaces/household-service.ts';
import type { IReadonlyAccountReport } from '../db/interfaces/account-report.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';
import type { IReadonlyAccessService } from '../domains/household/interfaces/access-service.ts';

// Linking and syncing with Plaid and SimpleFIN, accounts you enter yourself, homes, debts, mortgages and investments.
export default function accountsRoutes({
  accessService,
  syncService,
  linkService,
  simplefinAccountService,
  manualAccountService,
  homeValueService,
  debtService,
  mortgageService,
  mortgagePayoffService,
  investmentService,
  householdService,
  accountReport,
  config,
  dateService,
  runAfterSync,
}: {
  accessService: IReadonlyAccessService;
  syncService: ISyncService;
  linkService: ILinkService;
  simplefinAccountService: ISimplefinAccountService;
  manualAccountService: IManualAccountService;
  homeValueService: IHomeValueService;
  debtService: IReadonlyDebtService;
  mortgageService: IReadonlyMortgageService;
  mortgagePayoffService: IMortgagePayoffService;
  investmentService: IReadonlyInvestmentService;
  householdService: IHouseholdService;
  accountReport: IReadonlyAccountReport;
  config: { demo?: boolean };
  dateService: IReadonlyDateService;
  runAfterSync: () => Promise<unknown>;
}) {
  const router = express.Router();
  guardIds(router, accessService);

  // Demo mode never talks to Plaid or SimpleFIN, so linking is off.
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
    const onlyMe = householdService.checkOnlyMe(req.body.only_me); // before the token is used up
    const linked = await linkService.linkConnection({
      publicToken,
      institution,
      kind,
      linkedBy: getSignedInPerson(res).id,
      onlyMe,
    });
    await runAfterSync();
    res.json(linked);
  });

  // SimpleFIN: the owner pastes the setup token its site gives; every bank there is linked and synced.
  router.post('/link/simplefin', requireOwner, async (req, res) => {
    const { setup_token: setupToken } = req.body || {};
    if (typeof setupToken !== 'string' || !setupToken.trim()) {
      return res.status(400).json({ error: 'setup_token is required' });
    }
    const onlyMe = householdService.checkOnlyMe(req.body.only_me);
    const linked = await linkService.linkSimplefin(setupToken, getSignedInPerson(res).id, onlyMe);
    await runAfterSync();
    res.json(linked);
  });

  // What a SimpleFIN account is (checking, card, loan...), since SimpleFIN doesn't say.
  // remove_transactions: true when changing it to a kind that only shows a balance.
  // Only the owner may remove an account's transactions.
  const requireOwnerToRemove = (req: Pick<Request, 'body'>, res: Response, next: NextFunction) =>
    req.body?.remove_transactions === true ? requireOwner(req, res, next) : next();
  router.put('/accounts/:accountId/kind', requireOwnerToRemove, (req, res) => {
    const { kind, remove_transactions: removeTransactions } = req.body || {};
    res.json(
      simplefinAccountService.setAccountKind(req.params.accountId, kind, {
        removeTransactions: removeTransactions === true,
      }),
    );
  });

  // What a SimpleFIN account can be, and the accounts SimpleFIN sends that may be ones it stopped
  // sending: whoever linked it says which is which.
  router.get('/simplefin', (req, res) => {
    res.json({
      kinds: simplefinAccountService.getAccountKinds(),
      held_accounts: simplefinAccountService.getHeldAccounts(getSignedInPerson(res).id),
    });
  });

  // The answer for one of them. account_id: the account it is, or null when it is another one.
  router.post('/simplefin/held/:heldId', async (req, res) => {
    const accountId = (req.body || {}).account_id;
    if (typeof accountId !== 'string' && accountId !== null) {
      return res.status(400).json({ error: 'account_id is required: an account, or null for a new one' });
    }
    const sync = await simplefinAccountService.answerHeldAccount(
      req.params.heldId,
      accountId,
      getSignedInPerson(res).id,
    );
    await runAfterSync();
    res.json(sync);
  });

  // One account SimpleFIN no longer sends, with its transactions.
  router.delete('/simplefin/accounts/:accountId', requireOwner, (req, res) => {
    simplefinAccountService.removeMissingAccount(req.params.accountId, dateService.getToday());
    res.json({ deleted: req.params.accountId });
  });

  router.post('/sync', async (req, res) => {
    const result = await syncService.syncAllConnectionsFor(getSignedInPerson(res).id);
    await runAfterSync();
    res.json(result);
  });

  router.get('/items', (req, res) => {
    res.json(linkService.getConnections(getSignedInPerson(res).id));
  });

  // Only for whoever linked it. ?here_only=true removes it from the app even when Plaid can't be told.
  router.delete('/items/:itemId', async (req, res) => {
    const removed = await linkService.removeConnection(req.params.itemId, getSignedInPerson(res).id, {
      hereOnly: req.query.here_only === 'true',
    });
    if (!removed) return res.status(404).json({ error: 'Not found' });
    res.json(removed);
  });

  router.get('/accounts', (req, res) => {
    res.json(accountReport.getAccountsWithLinksByInstitution(getSignedInPerson(res).id));
  });

  // Whose it is: a person's id, or null for everyone's. A label, so anyone may change it.
  router.put('/accounts/:accountId/person', (req, res) => {
    res.json(householdService.setAccountPerson(req.params.accountId, req.body?.person_id));
  });

  // { private: true }: only you see it from today on. For whoever added it.
  router.put('/accounts/:accountId/private', async (req, res) => {
    res.json(await householdService.setAccountPrivate(req.params.accountId, getSignedInPerson(res), req.body?.private));
  });

  // ---- Accounts you enter yourself (cash, car, home, crypto, loans) -------------

  router.get('/manual-accounts', (req, res) => {
    res.json(manualAccountService.getManualAccountsOverview(getSignedInPerson(res).id));
  });

  // The mortgage a home goes with has to be one you see.
  const readManualAccount = (req: Request, res: Response): Record<string, unknown> => {
    const body = req.body || {};
    const mortgageId = body.mortgage_account_id;
    return typeof mortgageId === 'string' || typeof mortgageId === 'number'
      ? { ...body, mortgage_account_id: accessService.getSeenId('account', mortgageId, getSignedInPerson(res).id) }
      : body;
  };

  router.post('/manual-accounts', async (req, res) => {
    const onlyMe = householdService.checkOnlyMe(req.body?.only_me);
    const { id } = getSignedInPerson(res);
    res
      .status(201)
      .json(
        await manualAccountService.addManualAccount(readManualAccount(req, res), dateService.getToday(), id, onlyMe),
      );
  });

  router.put('/manual-accounts/:accountId', async (req, res) => {
    const account = await manualAccountService.changeManualAccount(
      req.params.accountId,
      readManualAccount(req, res),
      dateService.getToday(),
    );
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Home value and equity ----------------------------------------------------

  const homesNow = () => homeValueService.getHomeSummary(dateService.getToday());

  router.get('/homes', (req, res) => res.json(homesNow()));

  // Get a new estimate now instead of waiting for the monthly one. Uses one request.
  router.post('/homes/:accountId/refresh', async (req, res) => {
    if (!homeValueService.hasHomeValueLookups()) {
      return res
        .status(400)
        .json({ error: 'Add a RentCast API key in Settings > Keys and services to update home values automatically.' });
    }
    const result = await homeValueService.refreshHome(req.params.accountId, dateService.getToday());
    if (!result) return res.status(404).json({ error: 'No home with an address and automatic updates on' });
    if (result.limited) return res.status(429).json({ error: result.error });
    if (result.error)
      return res.status(result.status === 401 || result.status === 403 ? 502 : 422).json({ error: result.error });
    res.json(homesNow());
  });

  // The owner, or anyone for an account only they see.
  const requireOwnerOrPrivate = (req: Request<{ accountId: string }>, res: Response, next: NextFunction) =>
    householdService.isPrivateAccount(req.params.accountId) ? next() : requireOwner(req, res, next);
  router.delete('/manual-accounts/:accountId', requireOwnerOrPrivate, async (req, res) => {
    householdService.checkMayRemovePrivateAccount(req.params.accountId, getSignedInPerson(res));
    if (!manualAccountService.removeManualAccount(req.params.accountId, dateService.getToday()))
      return res.status(404).json({ error: 'Not found' });
    res.json({ deleted: req.params.accountId });
  });

  // ---- Debt payoff planner ------------------------------------------------------

  router.get('/debt-plan', async (req, res) => {
    res.json(
      debtService.getDebtPlan(dateService.getToday(), {
        extra: req.query.extra as string,
        strategy: req.query.strategy as string,
      }),
    );
  });

  // Interest rate and minimum payment for any card or loan (linked or yours).
  router.put('/accounts/:accountId/debt', async (req, res) => {
    const account = manualAccountService.updateDebtTerms(req.params.accountId, req.body || {});
    if (!account) return res.status(404).json({ error: 'Not found' });
    res.json(account);
  });

  // ---- Mortgages ---------------------------------------------------------------

  router.get('/mortgages', (req, res) => res.json(mortgageService.getMortgageSummary(dateService.getToday())));

  // Payoff date and interest, with your saved extra payments. Pass account_id
  // plus extra_monthly / extra_annual / annual_month / one_time to try other
  // numbers without saving them.
  router.get('/mortgage-payoff', async (req, res) => {
    const { account_id: accountId, ...rest } = req.query;
    const keys = ['extra_monthly', 'extra_annual', 'annual_month', 'one_time'];
    const overrides = Object.fromEntries(keys.filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
    res.json(
      mortgagePayoffService.getMortgagePayoff(dateService.getToday(), {
        accountId: accountId as string,
        overrides: accountId && Object.keys(overrides).length ? overrides : null,
      }),
    );
  });

  router.put('/mortgages/:accountId/plan', async (req, res) => {
    const plan = mortgagePayoffService.saveMortgagePlan(req.params.accountId, req.body || {});
    if (!plan) return res.status(404).json({ error: 'Not found' });
    res.json(plan);
  });

  router.get('/holdings', (req, res) => {
    res.json(accountReport.getSharedHoldingsWithAccountNameLargestFirst());
  });

  router.get('/investments', (req, res) => res.json(investmentService.getInvestmentSummary(dateService.getToday())));

  router.get('/investments/history', (req, res) => {
    const days = Math.min(Number(req.query.days) || 180, 3650);
    res.json(investmentService.getInvestmentHistory(addDays(dateService.getToday(), -days)));
  });

  return router;
}
