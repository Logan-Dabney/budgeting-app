// Small security pieces kept apart from the routes: passcode checks with a
// lockout (plain values in and out; routes/auth.ts answers the request), and
// response headers.
import { timingSafeEqual, createHash } from 'node:crypto';

function sameSecret(a, b) {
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
  passcode,
  {
    freeTries = 5,
    baseLockMs = 60 * 1000,
    maxLockMs = 60 * 60 * 1000,
    forgetAfterMs = 60 * 60 * 1000,
    now = () => Date.now(),
    log = (msg) => console.warn(msg),
  } = {},
) {
  let failures = 0;
  let lastFailure = 0;
  let lockedUntil = 0;

  // `candidate` is what the caller sent as the passcode. Returns { ok: true }
  // when it's right; otherwise { ok: false }, counted as a wrong guess, or,
  // while locked, { ok: false, retryAfter } in seconds, not counted.
  return function check(candidate) {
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
      log(`Wrong passcode ${failures} times in a row; refusing all requests for ${Math.round(wait / 1000)}s.`);
    }
    return { ok: false };
  };
}

// Headers for every response. API responses hold financial data, so they are
// never cached, and the app may not be framed by another site.
export function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}
