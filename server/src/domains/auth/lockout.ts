// Passcode checks with a lockout: plain values in and out; api/middleware/auth.ts
// answers the request. (The response headers are in api/middleware/headers.ts.)
import { timingSafeEqual, createHash } from 'node:crypto';

function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Checks a passcode and slows down guessing.
 *
 * After `freeTries` wrong passcodes, every request is refused for a while,
 * even with the right passcode, so guesses can't continue in the background.
 * The wait doubles with each further miss, up to `maxLockMs`. The count is
 * global rather than per address: behind `tailscale serve` every request
 * comes from 127.0.0.1, so a per-address count would be the same thing.
 * Restarting the server clears it.
 */
export function createPasscodeLock(
  passcode: string,
  {
    freeTries = 5,
    baseLockMs = 60 * 1000,
    maxLockMs = 60 * 60 * 1000,
    forgetAfterMs = 60 * 60 * 1000,
    now = () => Date.now(),
    log,
  }: {
    freeTries?: number;
    baseLockMs?: number;
    maxLockMs?: number;
    forgetAfterMs?: number;
    now?: () => number;
    /** Told when sign-in locks. */
    log: (msg: string) => void;
  },
): (candidate: string) => { ok: boolean; retryAfter?: number } {
  let failures = 0;
  let lastFailure = 0;
  let lockedUntil = 0;

  // `candidate` is what the caller sent as the passcode. Returns { ok: true }
  // when it's right; otherwise { ok: false }, counted as a wrong guess, or,
  // while locked, { ok: false, retryAfter } in seconds, not counted.
  return function check(candidate: string) {
    const t = now();
    if (t < lockedUntil) return { ok: false, retryAfter: Math.ceil((lockedUntil - t) / 1000) };
    if (candidate && sameSecret(candidate, passcode)) {
      failures = 0;
      return { ok: true };
    }
    if (t - lastFailure > forgetAfterMs) failures = 0;
    failures++;
    lastFailure = t;
    if (failures >= freeTries) {
      const wait = Math.min(baseLockMs * 2 ** (failures - freeTries), maxLockMs);
      lockedUntil = t + wait;
      // Never log the passcode that was tried.
      // Always the same words, so the log can tell it's a repeat.
      log('Wrong passcode several times in a row; refusing all requests for a while.');
    }
    return { ok: false };
  };
}
