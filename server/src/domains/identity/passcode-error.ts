import { waitText } from '../../utils/dates.ts';
import { HttpError } from '../../utils/http-errors.ts';

/**
 * A passcode that wasn't accepted: wrong, or not even checked because of earlier wrong ones, for
 * `retryAfter` more seconds. The answer marks a wrong one, so the app doesn't take it for an
 * ended session (api/middleware/errors.ts).
 */
export class PasscodeError extends HttpError {
  retryAfter: number | undefined;

  constructor({ retryAfter }: { retryAfter?: number } = {}) {
    if (retryAfter === undefined) super(401, 'Unauthorized');
    else
      super(
        429,
        `Too many wrong passcodes. Try again in ${waitText(retryAfter)}. Until then, even the right passcode won't work.`,
      );
    this.retryAfter = retryAfter;
  }
}
