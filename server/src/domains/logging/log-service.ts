// Everything the server logs goes through here (issue #102): to the console, and errors and
// warnings also to a file beside the database, which outlives the container. It is built first at
// startup (index.ts), so a database that can't be opened is logged too.
import { LOG_FILE_MAX_BYTES } from '../../config/constants.ts';
import { errorMessage, HttpError } from '../../utils/http-errors.ts';
import { isObject, plainText } from '../../utils/values.ts';
import { LogFile } from './log-file.ts';
import { maskSecrets } from './mask.ts';
import type { ILogService } from './interfaces/log-service.ts';
import type { LogEntry, LogLevel } from './types/log.ts';
import type { RecentProblem } from '../../../../shared/types/problems.ts';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_STACK_LENGTH = 8000;
// The same message goes in the file this often at most, so a fault that comes back every minute
// doesn't push out the rest.
const REPEAT_MS = 60 * 60 * 1000;
// How many messages are remembered for that.
const MAX_REMEMBERED = 200;
// The most Settings shows.
const MAX_RECENT_PROBLEMS = 50;

// The kind of error and where it came from. Its message, which can have lines of its own, is left out:
// the entry has it.
function readStack(text: string): string {
  const [name, ...lines] = text.split('\n');
  return [name, ...lines.filter((line) => /^ {4}at /.test(line))]
    .map((line, i) => `${i ? '    ' : ''}${plainText(line, 500) ?? ''}`)
    .join('\n')
    .slice(0, MAX_STACK_LENGTH);
}

// Entries with the same one are the same problem.
const problemKey = ({ level, message }: LogEntry): string => `${level} ${message}`;

/** A line of the file, or null for one a crash or a full disk cut short. */
function parseEntry(line: string): LogEntry | null {
  try {
    const entry: unknown = JSON.parse(line);
    const readable = isObject(entry) && typeof entry.time === 'string' && typeof entry.message === 'string';
    return readable ? (entry as LogEntry) : null;
  } catch {
    return null;
  }
}

export class LogService implements ILogService {
  #file: LogFile | null;
  #getSecrets: () => string[];
  #now: () => Date;
  /** When each message last went in the file, and what came since. The oldest is first. */
  #written = new Map<string, { at: number; repeats: number; lastAt: string }>();
  #fileFails = false;

  constructor({
    directory,
    getSecrets,
    maxFileBytes = LOG_FILE_MAX_BYTES,
    now = () => new Date(),
  }: {
    /** Where the file goes; null logs to the console only. */
    directory: string | null;
    /** The secrets to blank, asked for each time: they can change while the server runs. */
    getSecrets: () => string[];
    maxFileBytes?: number;
    now?: () => Date;
  }) {
    this.#file = directory === null ? null : new LogFile(directory, maxFileBytes);
    this.#getSecrets = getSecrets;
    this.#now = now;
  }

  logError(message: string, err?: unknown): void {
    this.#log('error', message, err);
  }

  logWarning(message: string, err?: unknown): void {
    this.#log('warning', message, err);
  }

  logInfo(message: string): void {
    this.#log('info', message);
  }

  getRecentProblems(): RecentProblem[] {
    let lines: string[];
    try {
      lines = this.#file?.readLines() ?? [];
    } catch (err) {
      throw new HttpError(500, "The log file can't be read.", { cause: err });
    }
    const problems = new Map<string, RecentProblem>();
    for (const line of lines) {
      const entry = parseEntry(line);
      if (!entry) continue;
      const { time, level, message, repeats = 0 } = entry;
      const key = problemKey(entry);
      const earlier = problems.get(key);
      problems.delete(key); // put back at the end: the newest is last
      problems.set(key, {
        level,
        message,
        count: (earlier?.count ?? 0) + repeats + 1,
        firstAt: earlier?.firstAt ?? time,
        lastAt: time,
      });
    }
    // What came within the hour is only counted so far, so a problem still going on is newer than its line.
    for (const [key, { repeats, lastAt }] of this.#written) {
      const problem = problems.get(key);
      if (!problem || !repeats) continue;
      problem.count += repeats;
      if (lastAt > problem.lastAt) problem.lastAt = lastAt;
    }
    return [...problems.values()]
      .reverse()
      .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))
      .slice(0, MAX_RECENT_PROBLEMS);
  }

  #log(level: LogLevel, what: string, err?: unknown): void {
    try {
      const secrets = this.#getSecrets();
      // Blanked before anything is cut or put on one line, which could hide a secret from the search.
      // Text from outside must not start a line of its own or send codes to the terminal (plainText).
      const text = err === undefined ? what : `${what}: ${errorMessage(err)}`;
      const message = plainText(maskSecrets(text, secrets), MAX_MESSAGE_LENGTH) ?? '';
      const stack = err instanceof Error ? readStack(maskSecrets(`${err.name}\n${err.stack}`, secrets)) : undefined;
      const time = this.#now();
      const line = `${time.toISOString()} ${level.toUpperCase()} ${message}${stack ? `\n${stack}` : ''}`;
      if (level === 'info') return console.log(line);
      if (level === 'error') console.error(line);
      else console.warn(line);
      this.#writeToFile({ time: time.toISOString(), level, message, ...(stack ? { stack } : {}) }, time.getTime());
    } catch {
      // Logging must not break what it reports on, nor print what may not have been blanked.
      console.error('A message could not be logged.');
    }
  }

  #writeToFile(entry: LogEntry, at: number): void {
    if (!this.#file) return;
    const key = problemKey(entry);
    const last = this.#written.get(key);
    // A clock set back counts as an hour gone by.
    if (last && at >= last.at && at - last.at < REPEAT_MS) {
      last.repeats++;
      last.lastAt = entry.time;
      return;
    }
    try {
      this.#file.appendLine(JSON.stringify(last?.repeats ? { ...entry, repeats: last.repeats } : entry));
    } catch (err) {
      // The console has the message. Said once, and tried again with the next one.
      if (!this.#fileFails) console.error(`The log file can't be written: ${errorMessage(err)}`);
      this.#fileFails = true;
      if (last) {
        last.repeats++;
        last.lastAt = entry.time;
      }
      return;
    }
    this.#fileFails = false;
    this.#written.delete(key);
    this.#written.set(key, { at, repeats: 0, lastAt: entry.time });
    if (this.#written.size > MAX_REMEMBERED) this.#written.delete(this.#written.keys().next().value!);
  }
}
