// Signing in and Face ID: the routes, reading the Authorization header, and the
// check in front of every other /api route. The rules themselves (sessions,
// Face ID, the passcode lockout) are in domains/auth/passkeys.ts and domains/auth/lockout.ts, which
// take plain values; this file only reads the request and writes the answer.
//
// The routes go straight on the app (not a Router) so they run in exactly the
// order app.js gives: sign-in routes, then the check, then the signed-in routes.
import type { Express, Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createPasskeys, isSessionShaped } from '../domains/auth/passkeys.ts';
import { createPasscodeLock } from '../domains/auth/lockout.ts';

/**
 * What the caller sent in the Authorization header, as { scheme, value }.
 * The app sends `Session <token>`; scripts may send `Passcode <passcode>`.
 * `Bearer <either>` is what app versions before 1.1 sent; it still works for now.
 */
export function readCredentials(req: { get(name: string): string | undefined }): { scheme: string; value: string } {
  const header = req.get('authorization') || '';
  const space = header.indexOf(' ');
  if (space < 1) return { scheme: '', value: '' };
  return { scheme: header.slice(0, space).toLowerCase(), value: header.slice(space + 1) };
}

type PasscodeLockOptions = Parameters<typeof createPasscodeLock>[1];
type Answer = Pick<Response, 'set' | 'status'>;

/**
 * The passcode lockout (domains/auth/lockout.ts) as Express sees it: calls next() when
 * `candidate` is right; otherwise answers 401 (counted) or 429 (locked).
 */
export function createPasscodeGuard(passcode: string, options?: PasscodeLockOptions) {
  const check = createPasscodeLock(passcode, options);
  return function passcodeGuard(candidate: string, res: Answer, next: () => void) {
    const result = check(candidate);
    if (result.ok) return next();
    if (result.retryAfter !== undefined) {
      res.set('Retry-After', String(result.retryAfter));
      return res.status(429).json({ error: 'Too many wrong passcodes. Try again later.' });
    }
    return res.status(401).json({ error: 'Unauthorized' });
  };
}

interface AuthContext {
  db: DatabaseSync;
  config: { appPasscode: string; appOrigin?: string; encryptionKey: Buffer };
  now: () => Date;
  guardOptions?: PasscodeLockOptions;
}

export function authRoutes({ db, config, now, guardOptions = {} }: AuthContext) {
  const passkeys = createPasskeys({ db, config, now: () => now().getTime() });
  const passcodeGuard = createPasscodeGuard(config.appPasscode, guardOptions);
  const origin = (req: Request) => req.get('origin');

  // Signing in: the passcode (POST /api/login) or a Face ID signature is traded
  // for a session token. Anyone may call these.
  function signInRoutes(app: Express) {
    app.get('/api/passkey/status', (req, res) => {
      res.json(passkeys.status());
    });

    app.post('/api/passkey/login/options', async (req, res) => {
      res.json(await passkeys.loginOptions(origin(req)));
    });

    app.post('/api/passkey/login/verify', async (req, res) => {
      res.json(await passkeys.loginVerify(origin(req), req.body?.response));
    });

    app.post('/api/login', (req, res) => {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      // Not a guess (a passcode is never empty), so it doesn't count toward the lockout.
      if (!passcode) return res.status(400).json({ error: 'passcode is required' });
      passcodeGuard(passcode, res, () =>
        res.json(passkeys.createSession(null, { passcode: true, lasting: req.body?.remember === true })),
      );
    });
  }

  // Every other route needs a session token (`Session <token>`), or for
  // scripts the passcode itself (`Passcode <passcode>`). The label says which
  // it is, so an ended session never counts as a wrong passcode.
  function requireSignIn(req: Request, res: Response, next: NextFunction) {
    const { scheme, value } = readCredentials(req);
    const session = () => (passkeys.checkSession(value) ? next() : res.status(401).json({ error: 'Unauthorized' }));
    if (scheme === 'session') return session();
    if (scheme === 'passcode') return passcodeGuard(value, res, next);
    // `Bearer`: app versions before 1.1, which sent the passcode on every
    // request. A token shaped exactly like a session is one; anything else is
    // a passcode, and counts toward the lockout when wrong.
    if (scheme === 'bearer') return isSessionShaped(value) ? session() : passcodeGuard(value, res, next);
    res.status(401).json({ error: 'Unauthorized' });
  }

  // Face ID setup and removal, and signing out. Add after requireSignIn.
  function signedInRoutes(app: Express) {
    // Adding a Face ID key needs the passcode again, not just a session, so a
    // stolen phone or token can't add a key of its own. Wrong ones count.
    app.post('/api/passkey/register/options', (req, res, next) => {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (!passcode) return res.status(400).json({ error: 'Enter your passcode to set up Face ID' });
      passcodeGuard(passcode, res, next);
    });

    app.post('/api/passkey/register/options', async (req, res) => {
      res.json(await passkeys.registerOptions(origin(req)));
    });

    app.post('/api/passkey/register/verify', async (req, res) => {
      res.json(await passkeys.registerVerify(origin(req), req.body?.response, req.body?.name));
    });

    app.get('/api/passkeys', (req, res) => {
      res.json(passkeys.list());
    });

    app.delete('/api/passkeys/:id', (req, res) => {
      if (!passkeys.remove(req.params.id)) return res.status(404).json({ error: 'Not found' });
      res.json({ removed: req.params.id });
    });

    // "Lock the app" or "Sign out": ends this session right away. The
    // /api/passkey/logout path is what app versions before 1.1 call.
    for (const path of ['/api/logout', '/api/passkey/logout']) {
      app.post(path, (req, res) => {
        passkeys.endSession(readCredentials(req).value);
        res.json({ locked: true });
      });
    }
  }

  return { signInRoutes, requireSignIn, signedInRoutes };
}
