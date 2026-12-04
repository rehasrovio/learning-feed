/**
 * Failures the application layer reports without knowing about HTTP. The central error
 * handler (`http/errors.ts`) is the one place that turns them into responses.
 */

/** Field path (such as `name` or `topicIds.0`) to the reasons it was refused. */
export type FieldErrors = Readonly<Record<string, readonly string[]>>;

/**
 * The record does not exist for this user. Another user's record is reported the same
 * way, so callers cannot learn which ids exist.
 */
export class NotFoundError extends Error {
  constructor(readonly resource: string) {
    super(`No such ${resource}.`);
    this.name = 'NotFoundError';
  }
}

/** The change would break a uniqueness rule, such as two topics with one name. */
export class ConflictError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Input that passed the schema but still cannot be used, such as a forged cursor. */
export class InvalidInputError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = 'InvalidInputError';
  }
}
