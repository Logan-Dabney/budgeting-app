// Small security pieces kept apart from the routes: passcode checks with a
// lockout, response headers, and which push services the server will call.
import { timingSafeEqual, createHash } from 'node:crypto';

export const MIN_PASSCODE_LENGTH = 12;

function sameSecret(a, b) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * What the caller sent in the Authorization header, as { scheme, value }.
 * The app sends `Session <token>`; scripts may send `Passcode <passcode>`.
 * `Bearer <either>` is what app versions before 1.1 sent; it still works for now.
 */
export function readCredentials(req) {
  const header = req.get('authorization') || '';
  const space = header.indexOf(' ');
  if (space < 1) return { scheme: '', value: '' };
  return { scheme: header.slice(0, space).toLowerCase(), value: header.slice(space + 1) };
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
export function createPasscodeGuard(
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

  // `candidate` is what the caller sent as the passcode. Calls next() when it's
  // right; otherwise answers 401 (counted) or 429 (locked).
  return function passcodeGuard(candidate, res, next) {
    const t = now();
    if (t < lockedUntil) {
      res.set('Retry-After', String(Math.ceil((lockedUntil - t) / 1000)));
      return res.status(429).json({ error: 'Too many wrong passcodes. Try again later.' });
    }
    if (candidate && sameSecret(candidate, passcode)) {
      failures = 0;
      return next();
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
    return res.status(401).json({ error: 'Unauthorized' });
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

// The server posts notifications to whatever endpoint a subscription names,
// so only accept the real browser push services (Apple for iPhone).
const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(String(endpoint));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return PUSH_HOSTS.some((re) => re.test(url.hostname));
}
