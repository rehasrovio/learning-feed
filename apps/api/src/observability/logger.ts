/** Log levels used deliberately (AGENTS.md §14). */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Readonly<Record<string, string | number | boolean | undefined>>;

/** Structured logger. Injected so tests can capture what the API records. */
export interface Logger {
  log(level: LogLevel, event: string, fields?: LogFields): void;
}

/** Writes one JSON object per line to standard output (AGENTS.md §6). */
export const stdoutLogger: Logger = {
  log(level, event, fields = {}) {
    process.stdout.write(
      `${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`,
    );
  },
};

/** A logger that adds `fields`, such as the request id, to every entry it writes. */
export function withFields(logger: Logger, fields: LogFields): Logger {
  return {
    log(level, event, entryFields = {}) {
      logger.log(level, event, { ...fields, ...entryFields });
    },
  };
}

/**
 * Masks an email address for logs: keeps the first character of the local part
 * and the domain, so refusals can be told apart without logging the address.
 */
export function maskEmail(email: string): string {
  const atIndex = email.lastIndexOf('@');
  if (atIndex <= 0) return '***';
  return `${email.slice(0, 1)}***${email.slice(atIndex)}`;
}
