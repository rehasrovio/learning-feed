/**
 * Runs `task` on every value with at most `limit` running at once (AGENTS.md §8), and
 * returns the results in the order of `values`. If a task throws, no new tasks start and
 * the first error is thrown once the running ones have settled.
 */
export async function mapWithConcurrency<T, R>(
  values: readonly T[],
  limit: number,
  task: (value: T) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`limit must be a positive whole number, got ${String(limit)}`);
  }

  const results = new Array<R>(values.length);
  let nextIndex = 0;
  let firstError: { error: unknown } | undefined;

  async function worker(): Promise<void> {
    while (firstError === undefined && nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = await task(values[index] as T);
      } catch (error) {
        firstError ??= { error };
      }
    }
  }

  const workerCount = Math.min(limit, values.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  if (firstError !== undefined) throw firstError.error;
  return results;
}
