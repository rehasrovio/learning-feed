import { describe, expect, it } from 'vitest';
import { parseDraftAnswer } from './draft-answer.js';
import { answerJsonSchema } from './draft-prompt.js';
import { validDraft } from './testing/backlog-item.js';

const SOURCE_ID = 'f0000000-0000-4000-8000-000000000001';

function parse(type: 'card' | 'lesson', draft: unknown) {
  return parseDraftAnswer(type, { finish: 'completed', text: JSON.stringify(draft) }, [SOURCE_ID]);
}

/** `draft` with `field` left out of its body. */
function withoutBlock(draft: ReturnType<typeof validDraft>, field: string) {
  const body = Object.fromEntries(Object.entries(draft.body).filter(([key]) => key !== field));
  return { ...draft, body };
}

describe('parseDraftAnswer and the reader blocks (LF-60)', () => {
  it('accepts a card and a lesson with every reader block', () => {
    expect(parse('card', validDraft('card')).ok).toBe(true);
    expect(parse('lesson', validDraft('lesson')).ok).toBe(true);
  });

  it.each(['keyIdea', 'whyItMatters', 'tryIt', 'quickCheck'])(
    'refuses a new card without %s, naming it',
    (field) => {
      const result = parse('card', withoutBlock(validDraft('card'), field));
      expect(result).toMatchObject({ ok: false });
      expect(result.ok ? '' : result.reason).toContain(field);
    },
  );

  it.each(['keyIdea', 'tryIt', 'takeaway'])('refuses a new lesson without %s', (field) => {
    expect(parse('lesson', withoutBlock(validDraft('lesson'), field)).ok).toBe(false);
  });
});

describe('answerJsonSchema', () => {
  it('gives the writer every reader block as a required field', () => {
    const required = ['keyIdea', 'whyItMatters', 'tryIt', 'takeaway', 'quickCheck'];
    expect(answerJsonSchema('card')).toMatchObject({
      properties: { body: { required: expect.arrayContaining(required) as unknown } },
    });
  });
});
