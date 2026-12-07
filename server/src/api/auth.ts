// Signing in and Face ID: the routes, and the check in front of every other
// /api route, wired together. Reading the Authorization header, the session
// check and the passcode lockout adapter are in middleware/auth.ts; the rules
// themselves (sessions, Face ID, the passcode lockout) are in
// domains/auth/passkey-service.ts and domains/auth/lockout.ts, which take plain values.
//
// The routes go straight on the app (not a Router) so they run in exactly the
// order app.ts gives: sign-in routes, then the check, then the signed-in routes.
import type { Express, Request } from 'express';
import type { IPasskeyService } from '../domains/auth/interfaces/passkey-service.ts';
import { readCredentials, createPasscodeGuard, createRequireSignIn } from './middleware/auth.ts';
import type { PasscodeLockOptions } from './middleware/auth.ts';

interface AuthContext {
  /** Sessions and Face ID, built once (wiring.ts). */
  passkeys: IPasskeyService;
  config: { appPasscode: string };
  guardOptions?: PasscodeLockOptions;
}

export function authRoutes({ passkeys, config, guardOptions = {} }: AuthContext) {
  const passcodeGuard = createPasscodeGuard(config.appPasscode, guardOptions);
  const origin = (req: Request) => req.get('origin');

  // Signing in: the passcode (POST /api/login) or a Face ID signature is traded
  // for a session token. Anyone may call these.
  function signInRoutes(app: Express) {
    app.get('/api/passkey/status', (req, res) => {
      res.json(passkeys.getPasskeyStatus());
    });

    app.post('/api/passkey/login/options', async (req, res) => {
      res.json(await passkeys.getLoginOptions(origin(req)));
    });

    app.post('/api/passkey/login/verify', async (req, res) => {
      res.json(await passkeys.verifyLogin(origin(req), req.body?.response));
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

  const requireSignIn = createRequireSignIn(passkeys, passcodeGuard);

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
      res.json(await passkeys.getRegistrationOptions(origin(req)));
    });

    app.post('/api/passkey/register/verify', async (req, res) => {
      res.json(await passkeys.verifyRegistration(origin(req), req.body?.response, req.body?.name));
    });

    app.get('/api/passkeys', (req, res) => {
      res.json(passkeys.getPasskeys());
    });

    app.delete('/api/passkeys/:id', (req, res) => {
      if (!passkeys.deletePasskey(req.params.id)) return res.status(404).json({ error: 'Not found' });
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
