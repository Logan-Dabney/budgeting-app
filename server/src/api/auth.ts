// Signing in and Face ID: the routes, and the check in front of every other
// /api route, wired together. Reading the Authorization header, the session
// check and the owner check are in middleware/auth.ts; the rules themselves are in
// domains/auth/passkey-service.ts (sessions, Face ID) and domains/identity/identity-service.ts
// (passcodes and their lockout), which take plain values.
//
// The routes go straight on the app (not a Router) so they run in exactly the
// order app.ts gives: sign-in routes, then the check, then the signed-in routes.
import type { Express, Request, RequestHandler } from 'express';
import type { IPasskeyService } from '../domains/auth/interfaces/passkey-service.ts';
import type { IIdentityService } from '../domains/identity/interfaces/identity-service.ts';
import { readCredentials, createRequireSignIn, getSignedInPerson } from './middleware/auth.ts';
import type { ConfigSaveRefusal } from '../../../shared/types/config.ts';

interface AuthContext {
  /** Sessions and Face ID, built once (wiring.ts). */
  passkeyService: IPasskeyService;
  /** People and their passcodes, built once too: it counts the wrong ones. */
  identityService: IIdentityService;
}

export function authRoutes({ passkeyService, identityService }: AuthContext) {
  const origin = (req: Request) => req.get('origin');

  // Signing in: the passcode (POST /api/login) or a Face ID signature is traded
  // for a session token. Anyone may call these.
  function signInRoutes(app: Express) {
    app.get('/api/passkey/status', (req, res) => {
      res.json(passkeyService.getPasskeyStatus());
    });

    app.post('/api/passkey/login/options', async (req, res) => {
      res.json(await passkeyService.getLoginOptions(origin(req)));
    });

    app.post('/api/passkey/login/verify', async (req, res) => {
      res.json(await passkeyService.verifyLogin(origin(req), req.body?.response));
    });

    app.post('/api/login', async (req, res) => {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      // Not a guess (a passcode is never empty), so it doesn't count toward the lockout.
      if (!passcode) return res.status(400).json({ error: 'passcode is required' });
      res.json(await identityService.signIn({ name: req.body.name, passcode, lasting: req.body.remember === true }));
    });
  }

  const requireSignIn = createRequireSignIn(passkeyService, identityService);

  // In front of saving keys and other sensitive settings, after requireSignIn: the person's own
  // passcode has to be typed again, in the body's `passcode`. That covers this session for 10 minutes, so an
  // unlocked phone or a stolen token isn't enough by itself. Wrong ones count toward the lockout.
  const requireRecentPasscode: RequestHandler = async (req, res, next) => {
    if (res.locals.passcodeChecked === true) return next(); // this very request signed in with it
    const { value: token } = readCredentials(req);
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (passcode) {
      await identityService.checkPasscode(getSignedInPerson(res).id, passcode);
      passkeyService.openPasscodeWindow(token);
      return next();
    }
    if (passkeyService.isPasscodeWindowOpen(token)) return next();
    const refusal: ConfigSaveRefusal = { error: 'Enter your passcode to save this.', needs: 'passcode' };
    res.status(403).json(refusal);
  };

  // Face ID setup and removal, and signing out. Add after requireSignIn.
  function signedInRoutes(app: Express) {
    // Adding a Face ID key needs the person's own passcode again, not just a session, so a
    // stolen phone or token can't add a key of its own. Wrong ones count.
    app.post('/api/passkey/register/options', async (req, res) => {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (!passcode) return res.status(400).json({ error: 'Enter your passcode to set up Face ID' });
      const person = await identityService.checkPasscode(getSignedInPerson(res).id, passcode);
      res.json(await passkeyService.getRegistrationOptions(person.id, origin(req)));
    });

    app.post('/api/passkey/register/verify', async (req, res) => {
      res.json(
        await passkeyService.verifyRegistration(
          getSignedInPerson(res).id,
          origin(req),
          req.body?.response,
          req.body?.name,
        ),
      );
    });

    app.get('/api/passkeys', (req, res) => {
      res.json(passkeyService.getPasskeys(getSignedInPerson(res).id));
    });

    app.delete('/api/passkeys/:id', (req, res) => {
      if (!passkeyService.deletePasskey(getSignedInPerson(res).id, req.params.id))
        return res.status(404).json({ error: 'Not found' });
      res.json({ removed: req.params.id });
    });

    // "Lock the app" or "Sign out": ends this session right away. The
    // /api/passkey/logout path is what app versions before 1.1 call.
    for (const path of ['/api/logout', '/api/passkey/logout']) {
      app.post(path, (req, res) => {
        passkeyService.endSession(readCredentials(req).value);
        res.json({ locked: true });
      });
    }
  }

  return { signInRoutes, requireSignIn, signedInRoutes, requireRecentPasscode };
}
