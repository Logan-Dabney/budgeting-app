// The log file: lines added at the end, in two files so it can't grow without limit. When
// budget.log is full it takes the place of budget.previous.log and a new one starts.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FILE_NAME = 'budget.log';
const PREVIOUS_FILE_NAME = 'budget.previous.log';

export class LogFile {
  #directory: string;
  #maxBytes: number;
  // A crash or a full disk can leave half a line at the end, so the first line after a start or a
  // failure begins on a new one.
  #mayBeHalfWritten = true;

  constructor(directory: string, maxBytes: number) {
    this.#directory = directory;
    this.#maxBytes = maxBytes;
  }

  /** Adds one line, written before this returns, so a crash right after doesn't lose it. Throws when it can't. */
  appendLine(line: string): void {
    const path = join(this.#directory, FILE_NAME);
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    let size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    if (size && size + Buffer.byteLength(line) + 2 > this.#maxBytes) {
      renameSync(path, join(this.#directory, PREVIOUS_FILE_NAME));
      size = 0;
    }
    const start = this.#mayBeHalfWritten && size ? '\n' : '';
    this.#mayBeHalfWritten = true;
    appendFileSync(path, `${start}${line}\n`, { mode: 0o600 });
    this.#mayBeHalfWritten = false;
  }

  /** Every line in both files, the oldest first. Throws when one can't be read. */
  readLines(): string[] {
    return [PREVIOUS_FILE_NAME, FILE_NAME]
      .map((name) => join(this.#directory, name))
      .filter((path) => existsSync(path))
      .flatMap((path) => readFileSync(path, 'utf8').split('\n'))
      .filter(Boolean);
  }
}
