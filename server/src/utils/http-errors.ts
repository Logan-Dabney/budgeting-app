// One way to signal an error from anywhere on the server: throw an HttpError
// with the status and a message meant for the app. Express 5 hands errors
// from async routes to createErrorHandler (api/middleware/errors.ts), which sends
// them as JSON.
import { isObject } from './values.ts';

export class HttpError extends Error {
  status: number;

  /** `cause` is what went wrong underneath, for the log only. */
  constructor(status: number, message: string, { cause }: { cause?: unknown } = {}) {
    super(message, { cause });
    this.status = status;
  }
}

export const badRequest = (message: string): HttpError => new HttpError(400, message);
export const notFound = (message = 'Not found'): HttpError => new HttpError(404, message);

export const GENERIC_MESSAGE = 'Something went wrong. Settings > Recent problems has details.';
/** Members don't see recent problems. */
export const MEMBER_GENERIC_MESSAGE =
  'Something went wrong. The person who runs this app can look it up in Settings > Recent problems.';
/** Demo mode shows no recent problems. */
export const DEMO_GENERIC_MESSAGE = 'Something went wrong. The server log has details.';

/** What a caught value says went wrong: its `message` when it has one, else the value in words. */
export function errorMessage(err: unknown): string {
  if (isObject(err) && err.message) return String(err.message);
  return String(err);
}

/** The HTTP status a caught value carries (an outside client's error), if it has a numeric one. */
export const errorStatus = (err: unknown): number | undefined =>
  isObject(err) && typeof err.status === 'number' ? err.status : undefined;
