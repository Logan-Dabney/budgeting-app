import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { VERSION } from './version.js';
import { createPasscodeGuard, securityHeaders } from './security.js';
import { createPasskeys, isSessionShaped } from './passkeys.js';
import { localToday, monthBounds } from './dates.js';
import { afterSync } from './jobs.js';
import { apiErrorHandler } from './errors.js';
import accountsRoutes from './routes/accounts.js';
import planningRoutes from './routes/planning.js';
import askRoutes from './routes/ask.js';
import transactionsRoutes from './routes/transactions.js';
import categoriesRoutes from './routes/categories.js';
import budgetsRoutes from './routes/budgets.js';
import fundsRoutes from './routes/funds.js';
import insightsRoutes from './routes/insights.js';
import alertsRoutes from './routes/alerts.js';
import taxesRoutes from './routes/taxes.js';
import settingsRoutes from './routes/settings.js';

export function createApp({
  db,
  plaid,
  config,
  notifier = null,
  pushPublicKey = null,
  ask = null,
  now = () => new Date(),
  guardOptions = {},
  fetchImpl = undefined,
}) {
  const timezone = config.timezone || 'America/Denver';
  const today = () => localToday(timezone, now());
  const runAfterSync = () => afterSync({ db, config: { ...config, timezone }, notifier, now });
  // ?month=YYYY-MM (or :month), this month if not given.
  const monthParam = (req) => {
    const month = req.query.month || req.params.month || today().slice(0, 7);
    monthBounds(month);
    return month;
  };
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
  app.get('/api/health', (req, res) =>
    res.json({
      ok: true,
      demo: Boolean(config.demo),
      // Only in demo mode with the built-in passcode, so the lock screen can show it.
      ...(config.demoPasscodeHint ? { demoPasscode: config.demoPasscodeHint } : {}),
    }),
  );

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
    if (isSessionShaped(token)) {
      // An ended Face ID session isn't a wrong passcode, so it doesn't count toward the lockout.
      // Anything else, an "s_" passcode guess included, goes through the counted guard below.
      return passkeys.checkSession(token) ? next() : res.status(401).json({ error: 'Unauthorized' });
    }
    passcodeGuard(req, res, next);
  });

  // Version and Plaid environment, for Settings. Behind the passcode.
  app.get('/api/info', (req, res) =>
    res.json({
      version: VERSION,
      plaidEnv: config.plaidEnv,
      demo: Boolean(config.demo),
      // The app uses these for "this month", so it agrees with the server.
      timezone,
      today: today(),
    }),
  );

  // Face ID setup and removal (needs the passcode).
  passkeys.privateRoutes(app);

  // The routes, one file per area (src/routes/). All need the passcode.
  const ctx = {
    db,
    plaid,
    config,
    notifier,
    pushPublicKey,
    ask,
    now,
    fetchImpl,
    timezone,
    today,
    runAfterSync,
    monthParam,
  };
  app.use('/api', accountsRoutes(ctx));
  app.use('/api', planningRoutes(ctx));
  app.use('/api', askRoutes(ctx));
  app.use('/api', transactionsRoutes(ctx));
  app.use('/api', categoriesRoutes(ctx));
  app.use('/api', budgetsRoutes(ctx));
  app.use('/api', fundsRoutes(ctx));
  app.use('/api', insightsRoutes(ctx));
  app.use('/api', alertsRoutes(ctx));
  app.use('/api', taxesRoutes(ctx));
  app.use('/api', settingsRoutes(ctx));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // Every error from an /api route ends up here (see errors.js).
  app.use('/api', apiErrorHandler);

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
