// The server's log: the console, and a file for errors and warnings. LogService
// (../log-service.ts) fills these.
import type { RecentProblem } from '../../../../../shared/types/problems.ts';

export interface IReadonlyLogService {
  /**
   * The newest errors and warnings in the file, each once with how often it came, those counted since its
   * last line too. Empty when there is no file; an HttpError when it can't be read.
   */
  getRecentProblems(): RecentProblem[];
}

/**
 * None of the methods that log ever throws. Secrets are blanked, but don't count on it: put no key, passcode,
 * balance or transaction in a message.
 */
export interface ILogService extends IReadonlyLogService {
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
