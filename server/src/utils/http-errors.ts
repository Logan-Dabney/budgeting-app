// One way to signal an error from anywhere on the server: throw an HttpError
// with the status and a message meant for the app. Express 5 hands errors
// from async routes to apiErrorHandler (api/middleware/errors.ts), which sends
// them as JSON.

export class HttpError extends Error {
  status: number;

  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message) => new HttpError(400, message);
export const notFound = (message = 'Not found') => new HttpError(404, message);

export const GENERIC_MESSAGE = 'Something went wrong. The server log has details.';
