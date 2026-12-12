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

/** Shortest plausible API key. Google's keys are 39 characters; this only stops blanks. */
const GEMINI_API_KEY_MIN_CHARS = 20;

/**
 * Default model for drafting cards and lessons (LF-39). A lesson is 1,200 to 2,400 words
 * with quoted claims, which needs a strong model. Override with `GEMINI_CONTENT_MODEL`.
 */
export const DEFAULT_GEMINI_CONTENT_MODEL = 'gemini-3.8-flash';

const generationConfigSchema = z.object({
  GEMINI_API_KEY: z
    .string()
    .regex(
      new RegExp(`^\\S{${String(GEMINI_API_KEY_MIN_CHARS)},}$`),
      `must be an API key of at least ${String(GEMINI_API_KEY_MIN_CHARS)} characters without spaces`,
    ),
  GEMINI_CONTENT_MODEL: z
    .string()
    .regex(
      /^gemini-[a-z0-9][a-z0-9.-]{0,90}$/,
      'must be a Gemini model code, such as gemini-3.8-flash',
    ),
});

/** Configuration the `generate-content` command needs on top of `JobsConfig`. */
export interface GenerationConfig {
  /** Gemini API key from Google AI Studio. Never logged. */
  readonly geminiApiKey: string;
  readonly geminiContentModel: string;
}

/**
 * Reads and validates the generation configuration: `GEMINI_API_KEY` and the optional
 * `GEMINI_CONTENT_MODEL`. Throws `ConfigError` naming every missing or malformed variable,
 * never their values. An empty model counts as unset, since GitHub Actions passes an unset
 * repository variable as an empty string.
 */
export function loadGenerationConfig(
  environment: Readonly<Record<string, string | undefined>>,
): GenerationConfig {
  const model = environment['GEMINI_CONTENT_MODEL'];
  const result = generationConfigSchema.safeParse({
    GEMINI_API_KEY: environment['GEMINI_API_KEY'],
    GEMINI_CONTENT_MODEL:
      model === '' || model === undefined ? DEFAULT_GEMINI_CONTENT_MODEL : model,
  });
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }
  return {
    geminiApiKey: result.data.GEMINI_API_KEY,
    geminiContentModel: result.data.GEMINI_CONTENT_MODEL,
  };
}
