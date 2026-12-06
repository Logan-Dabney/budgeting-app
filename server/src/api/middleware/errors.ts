import { HttpError, GENERIC_MESSAGE } from '../../utils/http-errors.ts';

// The last middleware for /api. Express knows it's an error handler because it
// takes four arguments, so `next` stays even though it's only used once.
export function apiErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  // Our own errors: the message is written for the app.
  if (err instanceof HttpError) {
    // A failure upstream (a PlaidError, say) still goes in the log.
    if (err.status >= 500) console.error(err.message);
    return res.status(err.status).json({ error: err.message });
  }
  // Request bodies Express couldn't read (too large, broken JSON).
  if (err.type && err.status >= 400 && err.status < 500) {
    const tooLarge = err.status === 413;
    const what = req.path.includes('/receipts') ? 'That photo is' : 'That request is';
    return res.status(err.status).json({ error: tooLarge ? `${what} too large` : 'Bad request' });
  }
  // Log only the message and stack, never the error object: an outside
  // library's error can carry request headers with secrets. (Plaid's errors
  // arrive as PlaidError, an HttpError, above.)
  console.error(err?.stack || err?.message || String(err));
  res.status(500).json({ error: GENERIC_MESSAGE });
}
