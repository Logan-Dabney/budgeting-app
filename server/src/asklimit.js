// A cap on how many Ask questions can be sent, since each one can make up to
// nine paid model calls. Counted in memory, so a restart starts afresh.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const DEFAULT_ASK_LIMITS = { perHour: 20, perDay: 100 };

// A whole number of questions, 0 = no limit.
export function askLimit(value, fallback, name) {
  if (value == null || String(value).trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${name} must be a whole number of questions (0 = no limit), got "${value}"`);
  return n;
}

export function createAskLimiter(
  { perHour = DEFAULT_ASK_LIMITS.perHour, perDay = DEFAULT_ASK_LIMITS.perDay } = {},
  now = () => Date.now(),
) {
  let sent = []; // times of questions in the last day
  return {
    // Returns null and counts the question, or says why it can't be sent and when to retry (seconds).
    take() {
      const t = now();
      sent = sent.filter((s) => t - s < DAY);
      const lastHour = sent.filter((s) => t - s < HOUR);
      if (perHour && lastHour.length >= perHour) {
        return {
          message: `That's ${perHour} questions this hour, the most allowed. Try again a bit later.`,
          retryAfter: Math.ceil((lastHour[0] + HOUR - t) / 1000),
        };
      }
      if (perDay && sent.length >= perDay) {
        return {
          message: `That's ${perDay} questions today, the most allowed. Try again tomorrow.`,
          retryAfter: Math.ceil((sent[0] + DAY - t) / 1000),
        };
      }
      sent.push(t);
      return null;
    },
  };
}
