import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from './map-with-concurrency.js';

/** A task whose completion the test controls, to observe how many run at once. */
function controllableTasks() {
  let running = 0;
  let peak = 0;
  const pending: (() => void)[] = [];
  const task = async (value: number): Promise<number> => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise<void>((resolve) => pending.push(resolve));
    running -= 1;
    return value * 10;
  };
  const releaseAll = async () => {
    while (pending.length > 0 || running > 0) {
      pending.splice(0).forEach((resolve) => {
        resolve();
      });
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { task, releaseAll, peak: () => peak };
}

describe('mapWithConcurrency', () => {
  it('returns results in input order while never running more than the limit', async () => {
    const { task, releaseAll, peak } = controllableTasks();

    const resultPromise = mapWithConcurrency([1, 2, 3, 4, 5], 2, task);
    await releaseAll();

    await expect(resultPromise).resolves.toEqual([10, 20, 30, 40, 50]);
    expect(peak()).toBe(2);
  });

  it('handles an empty list', async () => {
    await expect(mapWithConcurrency([], 3, () => Promise.resolve(1))).resolves.toEqual([]);
  });

  it('stops starting new tasks after one fails and throws that error', async () => {
    const started: number[] = [];

    const result = mapWithConcurrency([1, 2, 3, 4], 1, (value) => {
      started.push(value);
      return value === 2 ? Promise.reject(new Error('boom')) : Promise.resolve(value);
    });

    await expect(result).rejects.toThrow('boom');
    expect(started).toEqual([1, 2]);
  });

  it('refuses a limit below one', async () => {
    await expect(mapWithConcurrency([1], 0, () => Promise.resolve(1))).rejects.toThrow(RangeError);
  });
});
