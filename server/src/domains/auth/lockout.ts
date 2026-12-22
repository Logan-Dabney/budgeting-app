// Slows down guessing a passcode: counts wrong ones per person and says who has to wait. Checking
// the passcode itself is IdentityService's (domains/identity/). (The response headers are in
// api/middleware/headers.ts.)

/** Whose count: a person's id, or one count for every name that isn't anyone's. */
export type LockoutKey = number | 'unknown';

export type PasscodeLock = {
  /** Seconds until this person's passcode is checked again; undefined when it isn't locked. */
  getRetryAfter(key: LockoutKey): number | undefined;
  countMiss(key: LockoutKey): void;
  /** After a right passcode. Only this person's: someone else's sign-in never clears it. */
  clearMisses(key: LockoutKey): void;
};

export type PasscodeLockOptions = {
  freeTries?: number;
  baseLockMs?: number;
  maxLockMs?: number;
  forgetAfterMs?: number;
  now?: () => number;
  /** Told when someone's sign-in locks. */
  log: (msg: string) => void;
};

/**
 * After `freeTries` wrong passcodes for a person, theirs isn't checked for a while,
 * even when it's right, so guesses can't continue in the background.
 * The wait doubles with each further miss, up to `maxLockMs`. The count is
 * per person rather than per address: behind `tailscale serve` every request
 * comes from 127.0.0.1. Restarting the server clears them all.
 */
export function createPasscodeLock({
  freeTries = 5,
  baseLockMs = 60 * 1000,
  maxLockMs = 60 * 60 * 1000,
  forgetAfterMs = 60 * 60 * 1000,
  now = () => Date.now(),
  log,
}: PasscodeLockOptions): PasscodeLock {
  // Stays small: only people who exist (or did) and the one count for unknown names.
  const counts = new Map<LockoutKey, { failures: number; lastFailure: number; lockedUntil: number }>();

  return {
    getRetryAfter(key) {
      const t = now();
      const lockedUntil = counts.get(key)?.lockedUntil ?? 0;
      return t < lockedUntil ? Math.ceil((lockedUntil - t) / 1000) : undefined;
    },

    countMiss(key) {
      const t = now();
      const before = counts.get(key);
      const failures = (before && t - before.lastFailure <= forgetAfterMs ? before.failures : 0) + 1;
      let lockedUntil = 0;
      if (failures >= freeTries) {
        lockedUntil = t + Math.min(baseLockMs * 2 ** (failures - freeTries), maxLockMs);
        // Never log the passcode or the name that was tried.
        // Always the same words, so the log can tell it's a repeat.
        log('Wrong passcode several times in a row; refusing that sign-in for a while.');
      }
      counts.set(key, { failures, lastFailure: t, lockedUntil });
    },

    clearMisses(key) {
      counts.delete(key);
    },
  };
}
