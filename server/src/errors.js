// One way to signal an error from anywhere on the server: throw an HttpError
// with the status and a message meant for the app. Express 5 hands errors
// from async routes to apiErrorHandler, which sends them as JSON.
import { describePlaidError } from './plaid.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message) => new HttpError(400, message);
export const notFound = (message = 'Not found') => new HttpError(404, message);

export const GENERIC_MESSAGE = 'Something went wrong. The server log has details.';

// The last middleware for /api. Express knows it's an error handler because it
// takes four arguments, so `next` stays even though it's only used once.
export function apiErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  // Our own errors: the message is written for the app.
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  // Request bodies Express couldn't read (too large, broken JSON).
  if (err.type && err.status >= 400 && err.status < 500) {
    const tooLarge = err.status === 413;
    const what = req.path.includes('/receipts') ? 'That photo is' : 'That request is';
    return res.status(err.status).json({ error: tooLarge ? `${what} too large` : 'Bad request' });
  }
  // Never log the raw error: Plaid's axios errors include the API secret header.
  console.error(describePlaidError(err));
  // Plaid's own messages are meant to be shown; anything else stays in the log.
  if (err.response) return res.status(502).json({ error: describePlaidError(err) });
  res.status(500).json({ error: GENERIC_MESSAGE });
}
