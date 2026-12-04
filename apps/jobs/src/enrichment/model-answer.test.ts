import { SUMMARY_MAX_CHARS, TAGS_MAX } from '@learning-feed/shared';
import { describe, expect, it } from 'vitest';
import { parseModelAnswer } from './model-answer.js';

const context = {
  itemId: '0190f0a0-0000-7000-8000-000000000001',
  model: 'gemini-3.8-flash',
  createdAt: new Date('2026-12-04T08:00:00Z'),
};

describe('parseModelAnswer', () => {
  it('accepts a valid answer and normalises its tags', () => {
    const answer = JSON.stringify({
      summary: 'Bounding the queue beat making it bigger.',
      tags: [' Queues ', 'Backpressure'],
    });

    expect(parseModelAnswer(answer, context)).toEqual({
      ok: true,
      enrichment: {
        itemId: context.itemId,
        summary: 'Bounding the queue beat making it bigger.',
        tags: ['queues', 'backpressure'],
        method: 'ai',
        model: 'gemini-3.8-flash',
        createdAt: '2026-12-04T08:00:00.000Z',
      },
    });
  });

  it('ignores fields it did not ask for', () => {
    const answer = JSON.stringify({ summary: 'Short.', tags: [], confidence: 0.9 });

    expect(parseModelAnswer(answer, context)).toMatchObject({ ok: true });
  });

  it.each([
    ['an empty answer', '', 'empty_answer'],
    ['a blank answer', '  \n', 'empty_answer'],
    ['prose instead of JSON', 'Here is your summary: queues.', 'not_json'],
    ['a cut-off JSON answer', '{"summary": "Bounding the', 'not_json'],
    ['JSON without tags', '{"summary": "Short."}', 'schema_mismatch'],
    ['a JSON list', '["queues"]', 'schema_mismatch'],
    ['an empty summary', '{"summary": "  ", "tags": []}', 'schema_mismatch'],
    [
      'a summary over the shared limit',
      JSON.stringify({ summary: 'a'.repeat(SUMMARY_MAX_CHARS + 1), tags: [] }),
      'schema_mismatch',
    ],
    [
      'too many tags',
      JSON.stringify({
        summary: 'Short.',
        tags: Array.from({ length: TAGS_MAX + 1 }, (_, index) => `t${String(index)}`),
      }),
      'schema_mismatch',
    ],
    [
      'a tag with markup in it',
      JSON.stringify({ summary: 'Short.', tags: ['<script>'] }),
      'schema_mismatch',
    ],
    [
      'the same tag twice once normalised',
      JSON.stringify({ summary: 'Short.', tags: ['Rust', 'rust '] }),
      'schema_mismatch',
    ],
  ])('quarantines %s with a reason', (_case, answer, reason) => {
    const parsed = parseModelAnswer(answer, context);

    expect(parsed).toMatchObject({ ok: false, reason });
    expect(parsed.ok ? '' : parsed.detail).not.toBe('');
  });
});
