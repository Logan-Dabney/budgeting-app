// The server's log: the console, and a file for errors and warnings. LogService
// (../log-service.ts) fills this.

/**
 * None of these ever throws. Secrets are blanked, but don't count on it: put no key, passcode,
 * balance or transaction in a message.
 */
export interface ILogService {
  /**
   * Something broke. Pass `err` when the cause isn't known yet: its message and stack are logged,
   * never the object itself, which can hold request headers. For a failure the code expects (a
   * bank wants you to sign in again), say it in `message` alone.
   */
  logError(message: string, err?: unknown): void;
  /** Something needs attention or may pass by itself. `err` as in logError. */
  logWarning(message: string, err?: unknown): void;
  /** What the server is doing. On the console only. */
  logInfo(message: string): void;
}
