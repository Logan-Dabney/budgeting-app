import type { NextFunction, Request, Response } from 'express';
import { HttpError, GENERIC_MESSAGE, errorMessage } from '../../utils/http-errors.ts';

/** What Express's body parser throws for a body it couldn't read: a `type` and a 4xx `status`. */
type BodyParserError = { type: unknown; status: number };

function isBodyParserError(err: unknown): err is BodyParserError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    Boolean(err.type) &&
    'status' in err &&
    typeof err.status === 'number'
  );
}

// The last middleware for /api. Express knows it's an error handler because it
// takes four arguments, so `next` stays even though it's only used once.
// It reads only these parts of the request and the response (the tests hand in stand-ins).
export function apiErrorHandler(
  err: unknown,
  req: Pick<Request, 'path'>,
  res: Pick<Response, 'headersSent'> & { status(code: number): { json(body: unknown): unknown } },
  next: NextFunction,
) {
  if (res.headersSent) return next(err);
  // Our own errors: the message is written for the app.
  if (err instanceof HttpError) {
    // A failure upstream (a PlaidError, say) still goes in the log.
    if (err.status >= 500) console.error(err.message);
    return res.status(err.status).json({ error: err.message });
  }
  // Request bodies Express couldn't read (too large, broken JSON).
  if (isBodyParserError(err) && err.status >= 400 && err.status < 500) {
    const tooLarge = err.status === 413;
    const what = req.path.includes('/receipts') ? 'That photo is' : 'That request is';
    return res.status(err.status).json({ error: tooLarge ? `${what} too large` : 'Bad request' });
  }
  // Log only the message and stack, never the error object: an outside
  // library's error can carry request headers with secrets. (Plaid's errors
  // arrive as PlaidError, an HttpError, above.)
  console.error((err instanceof Error && err.stack) || errorMessage(err));
  res.status(500).json({ error: GENERIC_MESSAGE });
}
