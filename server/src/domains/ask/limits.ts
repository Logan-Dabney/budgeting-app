// A cap on how many Ask questions can be sent, since each one can make up to
// nine paid model calls. Counted in memory, so a restart starts afresh.
import { DEFAULT_ASK_LIMITS } from '../../config/constants.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export function createAskLimiter(
  /** The limits in effect now. They can change while the server runs; the count carries on. */
  getLimits: () => { perHour?: number; perDay?: number } | undefined,
  now = () => Date.now(),
): { take(): { message: string; retryAfter: number } | null } {
  let sent: number[] = []; // times of questions in the last day
  return {
    // Returns null and counts the question, or says why it can't be sent and when to retry (seconds).
    take() {
      const { perHour = DEFAULT_ASK_LIMITS.perHour, perDay = DEFAULT_ASK_LIMITS.perDay } = getLimits() ?? {};
      const t = now();
      sent = sent.filter((s) => t - s < DAY);
      const lastHour = sent.filter((s) => t - s < HOUR);
      // Room comes when enough questions are old enough. That's more than one when the limit was lowered.
      if (perHour && lastHour.length >= perHour) {
        return {
          message: `That's ${perHour} questions this hour, the most allowed. Try again a bit later.`,
          retryAfter: Math.ceil((lastHour[lastHour.length - perHour] + HOUR - t) / 1000),
        };
      }
      if (perDay && sent.length >= perDay) {
        return {
          message: `That's ${perDay} questions today, the most allowed. Try again tomorrow.`,
          retryAfter: Math.ceil((sent[sent.length - perDay] + DAY - t) / 1000),
        };
      }
      sent.push(t);
      return null;
    },
  };
}
