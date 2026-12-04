/** Log levels used deliberately (AGENTS.md §14). */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;

/**
 * Structured logger, injected so tests can capture what the jobs record. Same shape as
 * the API's logger; the two can move into a shared library once a third user appears.
 */
export interface Logger {
  log(level: LogLevel, event: string, fields?: LogFields): void;
}

/** Writes one JSON object per line to standard output, which GitHub Actions keeps. */
export const stdoutLogger: Logger = {
  log(level, event, fields = {}) {
    process.stdout.write(
      `${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`,
    );
  },
};
