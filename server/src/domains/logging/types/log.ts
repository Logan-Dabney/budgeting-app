export type LogLevel = 'error' | 'warning' | 'info';

/** One line of the log file, as JSON. */
export type LogEntry = {
  /** UTC, as an ISO date and time. */
  time: string;
  level: Exclude<LogLevel, 'info'>;
  message: string;
  stack?: string;
  /**
   * How often the same message came since its last line, when it did. When it stops within the hour, or the server
   * restarts, no later line says how often it came.
   */
  repeats?: number;
};
