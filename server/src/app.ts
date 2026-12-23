import express from 'express';
import type { Request } from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { VERSION } from './config/version.ts';
import { securityHeaders } from './api/middleware/headers.ts';
import { localToday, monthBounds } from './utils/dates.ts';
import { afterSync } from './jobs/scheduler.ts';
import type { Stores, Services } from './wiring.ts';
import type { Config } from './config/config.ts';
import { createErrorHandler } from './api/middleware/errors.ts';
import { getSignedInPerson } from './api/middleware/auth.ts';
import { authRoutes } from './api/auth.ts';
import peopleRoutes from './api/people.ts';
import accountsRoutes from './api/accounts.ts';
import planningRoutes from './api/planning.ts';
import askRoutes from './api/ask.ts';
import transactionsRoutes from './api/transactions.ts';
import importsRoutes from './api/imports.ts';
import categoriesRoutes from './api/categories.ts';
import budgetsRoutes from './api/budgets.ts';
import fundsRoutes from './api/funds.ts';
import insightsRoutes from './api/insights.ts';
import alertsRoutes from './api/alerts.ts';
import taxesRoutes from './api/taxes.ts';
import exportRoutes from './api/export.ts';
import settingsRoutes from './api/settings.ts';
import problemsRoutes from './api/problems.ts';
import configRoutes from './api/config.ts';
import type { ILogService } from './domains/logging/interfaces/log-service.ts';
import type { IConfigService } from './domains/config/interfaces/config-service.ts';

/** The settings the app reads. loadConfig's result has them all; tests pass the ones they use. */
type AppConfig = Partial<
  Pick<Config, 'timezone' | 'corsOrigin' | 'demo' | 'demoPasscodeHint' | 'plaidEnv' | 'askLimits' | 'backup'>
> & {
  /** Where the built web app is; web/dist when not given. */
  webDist?: string;
};

// The stores and services are built once, by the caller (wiring.ts; the tests use test/wiring.ts),
// and handed in.
export function createApp({
  stores,
  services,
  configService,
  logService,
  getConfig,
  now = () => new Date(),
}: {
  stores: Stores;
  services: Services;
  /** Reads and saves the settings; getConfig gives the ones in effect. */
  configService: IConfigService;
  logService: ILogService;
  /** The settings in effect now: some can change while the server runs, so ask each time. */
  getConfig: () => AppConfig;
  now?: () => Date;
}) {
  // Only .env sets these, so they stay as they were at the start.
  const { corsOrigin, demo, demoPasscodeHint, webDist: webDistDir } = getConfig();
  const timezone = () => getConfig().timezone || 'America/Denver';
  const today = () => localToday(timezone(), now());
  // Routes and jobs get the services and read-only stores, never the database itself.
  const { alertService, pushService, netWorthService, recurringService } = services;
  const runAfterSync = () =>
    afterSync({ netWorthService, recurringService, alertService, pushService, config: { timezone: timezone() }, now });
  // ?month=YYYY-MM (or :month), this month if not given.
  const monthParam = (req: Request): string => {
    // String(): a query value repeated (?month=a&month=b) arrives as a list, which then fails the check.
    const month = String(req.query.month || req.params.month || today().slice(0, 7));
    monthBounds(month);
    return month;
  };
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));

  if (corsOrigin) {
    app.use((req, res, next) => {
      res.set('Access-Control-Allow-Origin', corsOrigin);
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  // No login needed, so it says as little as possible: the version and Plaid
  // environment are behind the passcode at /api/info.
  app.get('/api/health', (req, res) =>
    res.json({
      ok: true,
      demo: Boolean(demo),
      // Only in demo mode with the built-in passcode, so the lock screen can show it.
      ...(demoPasscodeHint ? { demoPasscode: demoPasscodeHint } : {}),
    }),
  );

  // Signing in: the passcode (POST /api/login) or a Face ID signature is traded
  // for a session token, which every other route needs (api/auth.ts; the check is in api/middleware/auth.ts).
  // Repeated wrong passcodes lock that person's sign-in for a while (see domains/auth/lockout.ts).
  const auth = authRoutes({
    passkeyService: services.passkeyService,
    identityService: services.identityService,
  });
  auth.signInRoutes(app);
  app.use('/api', auth.requireSignIn);

  // Version and Plaid environment, for Settings. Behind the passcode.
  app.get('/api/info', (req, res) =>
    res.json({
      version: VERSION,
      plaidEnv: getConfig().plaidEnv,
      demo: Boolean(demo),
      // The app uses these for "this month", so it agrees with the server.
      timezone: timezone(),
      today: today(),
      person: { name: getSignedInPerson(res).name, role: getSignedInPerson(res).role },
    }),
  );

  // Face ID setup (which asks for the passcode again) and removal, and signing out.
  auth.signedInRoutes(app);

  app.use('/api', peopleRoutes({ identityService: services.identityService, readonlyPersonStore: stores.people }));

  // The routes, one file per area (src/api/). All need the passcode. Each gets exactly the parts
  // it uses, named for their kind (CONTRIBUTING.md, "Names of what is handed in"): plain reads go
  // straight to a read-only store or report, everything else to the services.
  const {
    syncService,
    linkService,
    simplefinAccountService,
    manualAccountService,
    homeValueService,
    debtService,
    mortgageService,
    mortgagePayoffService,
    investmentService,
    retirementService,
    trendService,
    askService,
    transactionService,
    importService,
    splitService,
    receiptService,
    categoryService,
    ruleService,
    budgetService,
    allocationService,
    goalService,
    fundService,
    forecastService,
    calendarService,
    monthlyReportService,
    taxService,
    exportService,
    backupService,
    budgetSettingsService,
  } = services;
  app.use(
    '/api',
    accountsRoutes({
      syncService,
      linkService,
      simplefinAccountService,
      manualAccountService,
      homeValueService,
      debtService,
      mortgageService,
      mortgagePayoffService,
      investmentService,
      accountReport: stores.reports.accounts,
      config: { demo },
      today,
      runAfterSync,
    }),
  );
  app.use('/api', planningRoutes({ retirementService, trendService, today }));
  app.use('/api', askRoutes({ askService, logService, getConfig, now, today }));
  app.use(
    '/api',
    transactionsRoutes({
      transactionService,
      splitService,
      receiptService,
      readonlyReceiptStore: stores.receipts,
      today,
    }),
  );
  app.use('/api', importsRoutes({ importService }));
  app.use('/api', categoriesRoutes({ categoryService, ruleService, readonlyCategoryStore: stores.categories, today }));
  app.use('/api', budgetsRoutes({ budgetService, allocationService, goalService, today, monthParam }));
  app.use('/api', fundsRoutes({ fundService, today }));
  app.use(
    '/api',
    insightsRoutes({
      recurringService,
      forecastService,
      calendarService,
      netWorthService,
      monthlyReportService,
      alertService,
      today,
      monthParam,
    }),
  );
  app.use(
    '/api',
    alertsRoutes({ alertService, pushService, readonlyPushSubscriptionStore: stores.pushSubscriptions, today }),
  );
  app.use('/api', taxesRoutes({ taxService, today }));
  app.use('/api', exportRoutes({ exportService, now, today }));
  app.use('/api', settingsRoutes({ backupService, budgetSettingsService, getConfig, now }));
  app.use('/api', configRoutes({ configService, logService, requireRecentPasscode: auth.requireRecentPasscode }));

  app.use('/api', problemsRoutes({ readonlyLogService: logService, config: { demo } }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ---- The web app ------------------------------------------------------------
  // In production the built React app (web/dist) is served from here too, so
  // there is one thing to host.
  const webDist = webDistDir ?? join(dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(join(webDist, 'index.html')));
  }

  // Every error ends up here, so it comes last (see api/middleware/errors.ts).
  app.use(createErrorHandler(logService, { demo }));

  return app;
}
