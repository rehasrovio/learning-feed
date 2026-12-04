import { z } from 'zod';

/**
 * Auth.js derives its encryption key from AUTH_SECRET; 32 characters is the
 * length `npx auth secret` and `openssl rand -base64 32` produce at minimum.
 */
const MIN_AUTH_SECRET_LENGTH = 32;

const configSchema = z.object({
  AUTH_SECRET: z
    .string()
    .min(MIN_AUTH_SECRET_LENGTH, `must be at least ${String(MIN_AUTH_SECRET_LENGTH)} characters`),
  AUTH_GOOGLE_ID: z.string().min(1),
  AUTH_GOOGLE_SECRET: z.string().min(1),
  ALLOWED_EMAIL: z.email().transform((email) => email.trim().toLowerCase()),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgres:// or postgresql:// connection string'),
});

/** API configuration, validated once at startup. */
export interface ApiConfig {
  readonly auth: {
    readonly secret: string;
    readonly googleClientId: string;
    readonly googleClientSecret: string;
    /** The only email that may sign in, lower-cased. */
    readonly allowedEmail: string;
  };
  /** Postgres connection string (Neon). Never logged. */
  readonly databaseUrl: string;
}

/** Raised when the environment does not hold a usable configuration. */
export class ConfigError extends Error {
  constructor(public readonly issues: readonly string[]) {
    super(`Invalid API configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Reads and validates the API configuration. Throws `ConfigError` naming every
 * missing or malformed variable (never their values), so the API refuses to
 * start rather than run half-configured.
 */
export function loadConfig(environment: Readonly<Record<string, string | undefined>>): ApiConfig {
  const result = configSchema.safeParse(environment);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }

  return {
    auth: {
      secret: result.data.AUTH_SECRET,
      googleClientId: result.data.AUTH_GOOGLE_ID,
      googleClientSecret: result.data.AUTH_GOOGLE_SECRET,
      allowedEmail: result.data.ALLOWED_EMAIL,
    },
    databaseUrl: result.data.DATABASE_URL,
  };
}
