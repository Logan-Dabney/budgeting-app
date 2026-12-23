// What runs in front of the signed-in /api routes: reading the Authorization
// header, the session check, and the passcode lockout as Express sees it. The
// rules themselves (sessions, the lockout) are in domains/auth/, which take
// plain values; this file only reads the request and writes the answer.
import type { Request, Response, NextFunction } from 'express';
import type { SignedInPerson } from '../../domains/auth/types/passkey.ts';
import type { IPasskeyService } from '../../domains/auth/interfaces/passkey-service.ts';
import { isSessionShaped } from '../../domains/auth/passkey-service.ts';
import { createPasscodeLock } from '../../domains/auth/lockout.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import { waitText } from '../../utils/dates.ts';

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

/** Who the request is from. Only for routes after requireSignIn, which puts it there. */
export function getSignedInPerson(res: Response): SignedInPerson {
  const person: SignedInPerson | undefined = res.locals.person;
  if (!person) throw new Error('This route is not behind requireSignIn');
  return person;
}

export type PasscodeLockOptions = Parameters<typeof createPasscodeLock>[1];
type Answer = Pick<Response, 'set' | 'status'>;

/**
 * The passcode lockout (domains/auth/lockout.ts) as Express sees it: calls next() when
 * `candidate` is right; otherwise answers 401 (counted) or 429 (locked).
 */
export function createPasscodeGuard(passcode: string, options: PasscodeLockOptions) {
  const check = createPasscodeLock(passcode, options);
  return function passcodeGuard(candidate: string, res: Answer, next: () => void) {
    const result = check(candidate);
    if (result.ok) return next();
    if (result.retryAfter !== undefined) {
      res.set('Retry-After', String(result.retryAfter));
      return res.status(429).json({
        error: `Too many wrong passcodes. Try again in ${waitText(result.retryAfter)}. Until then, even the right passcode won't work.`,
      });
    }
    // `passcode: true` tells the app the typed passcode was wrong, not that the session ended.
    return res.status(401).json({ error: 'Unauthorized', passcode: true });
  };
}

// Every other route needs a session token (`Session <token>`), or for
// scripts the owner's passcode itself (`Passcode <passcode>`). The label says which
// it is, so an ended session never counts as a wrong passcode. Either way the request
// then has its person (getSignedInPerson).
export function createRequireSignIn(
  passkeyService: Pick<IPasskeyService, 'checkSession'>,
  readonlyPersonStore: IReadonlyPersonStore,
  passcodeGuard: ReturnType<typeof createPasscodeGuard>,
) {
  return function requireSignIn(req: Request, res: Response, next: NextFunction) {
    const { scheme, value } = readCredentials(req);
    const session = () => {
      const person = passkeyService.checkSession(value);
      if (!person) return res.status(401).json({ error: 'Unauthorized' });
      res.locals.person = person;
      next();
    };
    // Marked, so a route that asks for the passcode again (api/auth.ts) knows this request had it.
    const passcode = () =>
      passcodeGuard(value, res, () => {
        const { id, name, role } = readonlyPersonStore.getOwner();
        res.locals.person = { id, name, role } satisfies SignedInPerson;
        res.locals.passcodeChecked = true;
        next();
      });
    if (scheme === 'session') return session();
    if (scheme === 'passcode') return passcode();
    // `Bearer`: app versions before 1.1, which sent the passcode on every
    // request. A token shaped exactly like a session is one; anything else is
    // a passcode, and counts toward the lockout when wrong.
    if (scheme === 'bearer') return isSessionShaped(value) ? session() : passcode();
    res.status(401).json({ error: 'Unauthorized' });
  };
}
