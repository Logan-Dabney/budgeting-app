import type { NextFunction, Request, Response } from 'express';
import { HttpError, GENERIC_MESSAGE } from '../../utils/http-errors.ts';
import type { ILogService } from '../../domains/logging/interfaces/log-service.ts';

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

// It reads only these parts of the request and the response (the tests hand in stand-ins).
type ErrorRequest = Pick<Request, 'method' | 'path'>;
type ErrorResponse = Pick<Response, 'headersSent' | 'destroy'> & {
  status(code: number): { json(body: unknown): unknown };
};

/**
 * The last middleware: answers every error, and logs the ones that are the server's fault. Nothing
 * goes on to Express's own handler, which would print the error past the log.
 */
export function createErrorHandler(logService: ILogService) {
  // Express knows it's an error handler because it takes four arguments, so `_next` stays.
  return (err: unknown, req: ErrorRequest, res: ErrorResponse, _next: NextFunction) => {
    const what = `${req.method} ${req.path} failed`;
    // Too late for an answer: end it, so the app doesn't take half of one for the whole.
    if (res.headersSent) {
      logService.logError(what, err);
      return res.destroy();
    }
    // Our own errors: the message is written for the app.
    if (err instanceof HttpError) {
      // A failure upstream (a PlaidError, say) still goes in the log.
      if (err.status >= 500) logService.logError(`${what}: ${err.message}`);
      return res.status(err.status).json({ error: err.message });
    }
    // Request bodies Express couldn't read (too large, broken JSON).
    if (isBodyParserError(err) && err.status >= 400 && err.status < 500) {
      const tooLarge = err.status === 413;
      const sent = req.path.includes('/receipts') ? 'That photo is' : 'That request is';
      return res.status(err.status).json({ error: tooLarge ? `${sent} too large` : 'Bad request' });
    }
    // A malformed address, such as /%zz.
    if (err instanceof URIError) return res.status(400).json({ error: 'Bad request' });
    logService.logError(what, err);
    res.status(500).json({ error: GENERIC_MESSAGE });
  };
}
