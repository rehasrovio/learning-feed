import { z } from 'zod';

const configSchema = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgres:// or postgresql:// connection string'),
});

/** Jobs configuration, validated once at startup. */
export interface JobsConfig {
  /** Postgres connection string (Neon). Never logged. */
  readonly databaseUrl: string;
}

/** Raised when the environment does not hold a usable configuration. */
export class ConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Invalid jobs configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Reads and validates the jobs configuration. Throws `ConfigError` naming every missing
 * or malformed variable, never their values, so a job refuses to start half-configured.
 */
export function loadConfig(environment: Readonly<Record<string, string | undefined>>): JobsConfig {
  const result = configSchema.safeParse(environment);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }
  return { databaseUrl: result.data.DATABASE_URL };
}
