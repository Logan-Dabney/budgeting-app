import type { NextFunction, Request, Response } from 'express';
import {
  HttpError,
  DEMO_GENERIC_MESSAGE,
  GENERIC_MESSAGE,
  MEMBER_GENERIC_MESSAGE,
  errorStatus,
} from '../../utils/http-errors.ts';
import { PasscodeError } from '../../domains/identity/passcode-error.ts';
import { isObject } from '../../utils/values.ts';
import type { ILogService } from '../../domains/logging/interfaces/log-service.ts';

/**
 * What Express itself throws for a request it can't take: a body it can't read, a range past the
 * end of a file. It marks these `expose`; an outside service's error with a 4xx status is not one.
 */
function isBadRequest(err: unknown): err is { status: number } {
  const status = errorStatus(err);
  return isObject(err) && err.expose === true && status !== undefined && status >= 400 && status < 500;
}

// It reads only these parts of the request and the response (the tests hand in stand-ins).
type ErrorRequest = Pick<Request, 'method' | 'path'>;
type ErrorResponse = Pick<Response, 'headersSent' | 'destroy'> & {
  /** The signed-in person, once requireSignIn has run. */
  locals?: { person?: { role: string } };
  set(header: string, value: string): unknown;
  status(code: number): { json(body: unknown): unknown };
};

/**
 * The last middleware: answers every error, and logs the ones that are the server's fault. Nothing
 * goes on to Express's own handler, which would print the error past the log.
 */
export function createErrorHandler(logService: ILogService, { demo = false }: { demo?: boolean } = {}) {
  // Express knows it's an error handler because it takes four arguments, so `_next` stays.
  return (err: unknown, req: ErrorRequest, res: ErrorResponse, _next: NextFunction) => {
    const what = `${req.method} ${req.path} failed`;
    // Too late for an answer: end it, so the app doesn't take half of one for the whole.
    if (res.headersSent) {
      logService.logError(what, err);
      return res.destroy();
    }
    if (err instanceof PasscodeError) {
      if (err.retryAfter === undefined) return res.status(err.status).json({ error: err.message, passcode: true });
      res.set('Retry-After', String(err.retryAfter));
    }
    // Our own errors: the message is written for the app.
    if (err instanceof HttpError) {
      // A failure upstream (a PlaidError, say) still goes in the log, with what caused it if it says.
      if (err.status >= 500) logService.logError(`${what}: ${err.message}`, err.cause);
      return res.status(err.status).json({ error: err.message });
    }
    // The caller's fault, and possible without signing in, so it stays out of the log: a flood of them
    // would push out the rest.
    if (isBadRequest(err)) {
      const tooLarge = err.status === 413;
      const sent = req.path.includes('/receipts') ? 'That photo is' : 'That request is';
      return res.status(err.status).json({ error: tooLarge ? `${sent} too large` : 'Bad request' });
    }
    // A malformed address, such as /api/passkeys/%zz.
    if (err instanceof URIError) return res.status(400).json({ error: 'Bad request' });
    logService.logError(what, err);
    const isMember = res.locals?.person?.role === 'member';
    res.status(500).json({ error: demo ? DEMO_GENERIC_MESSAGE : isMember ? MEMBER_GENERIC_MESSAGE : GENERIC_MESSAGE });
  };
}
