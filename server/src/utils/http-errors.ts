// One way to signal an error from anywhere on the server: throw an HttpError
// with the status and a message meant for the app. Express 5 hands errors
// from async routes to apiErrorHandler (api/middleware/errors.ts), which sends
// them as JSON.

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message: string): HttpError => new HttpError(400, message);
export const notFound = (message = 'Not found'): HttpError => new HttpError(404, message);

export const GENERIC_MESSAGE = 'Something went wrong. The server log has details.';

/** What a caught value says went wrong: its `message` when it has one, else the value in words. */
export function errorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err && err.message) return String(err.message);
  return String(err);
}
