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
  // Optional (LF-61): set, only this account may sign in; unset or empty, any Google
  // account with a verified email may. Empty counts as unset, as Vercel stores it so.
  ALLOWED_EMAIL: z
    .union([z.literal(''), z.email()])
    .optional()
    .transform((email) =>
      email === undefined || email === '' ? null : email.trim().toLowerCase(),
    ),
  // Optional (LF-83): the phone app's id, such as `com.example.app`. Set, the app may sign
  // in; unset or empty, `/session` does not exist.
  NATIVE_APP_ID: z
    .union([
      z.literal(''),
      z.string().regex(/^[A-Za-z][\w-]*(\.[A-Za-z][\w-]*)+$/, 'must be an app id'),
    ])
    .optional()
    .transform((id) => (id === undefined || id === '' ? null : id)),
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
    /**
     * The only email that may sign in, lower-cased, or `null` when sign-in is open to any
     * Google account with a verified email (LF-61).
     */
    readonly allowedEmail: string | null;
    /** The phone app's id (its Apple tokens' audience), or `null` when it may not sign in. */
    readonly nativeAppId: string | null;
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
      nativeAppId: result.data.NATIVE_APP_ID,
    },
    databaseUrl: result.data.DATABASE_URL,
  };
}
