import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contentReport, type ItemEvent } from './content-report.js';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 12, minute));
const event = (action: string, minute: number): ItemEvent => ({ action, occurredAt: at(minute) });

describe('contentReport', () => {
  it('counts approvals, corrections, rejections and duplicates', () => {
    const report = contentReport({
      items: [
        [event('content.created', 0), event('content.approved', 5)],
        [event('content.created', 0), event('content.edited', 3), event('content.approved', 5)],
        [event('content.created', 0), event('content.rejected', 4)],
        [event('content.created', 0), event('content.regeneration_requested', 4)],
        [event('content.created', 0)],
        // Edited only after it was approved: not a correction.
        [event('content.approved', 2), event('content.edited', 9)],
      ],
      runs: [
        { status: 'succeeded', failureReason: null },
        { status: 'succeeded', failureReason: null },
        { status: 'quarantined', failureReason: 'Checks: duplicate (Too similar to "Seasons")' },
        { status: 'quarantined', failureReason: 'The answer is not JSON' },
        { status: 'failed', failureReason: 'unavailable: timeout' },
      ],
    });

    expect(report).toEqual({
      reviewed: 5,
      approved: 3,
      corrected: 1,
      rejected: 1,
      sentBack: 1,
      answeredRuns: 4,
      duplicateRuns: 1,
      approvalRate: 3 / 5,
      correctionRate: 1 / 3,
      duplicateRate: 1 / 4,
    });
  });

  it('gives no rates before there is anything to divide by', () => {
    expect(contentReport({ items: [], runs: [] })).toMatchObject({
      approvalRate: null,
      correctionRate: null,
      duplicateRate: null,
    });
  });

  it('keeps every rate between 0 and 1 (property)', () => {
    const actions = fc.constantFrom(
      'content.created',
      'content.edited',
      'content.approved',
      'content.rejected',
      'content.regeneration_requested',
    );
    const item = fc.array(
      fc.record({ action: actions, occurredAt: fc.date({ noInvalidDate: true }) }),
      { maxLength: 6 },
    );
    const run = fc.record({
      status: fc.constantFrom('running', 'succeeded', 'failed', 'quarantined'),
      failureReason: fc.option(fc.constantFrom('Checks: duplicate (x)', 'not JSON')),
    });
    fc.assert(
      fc.property(fc.array(item), fc.array(run), (items, runs) => {
        const report = contentReport({ items, runs });
        return [report.approvalRate, report.correctionRate, report.duplicateRate].every(
          (value) => value === null || (value >= 0 && value <= 1),
        );
      }),
    );
  });
});
