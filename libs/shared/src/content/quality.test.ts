import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contentVersionFixtures } from '../fixtures/content.js';
import {
  checkDraft,
  DUPLICATE_SIMILARITY_MIN,
  fleschKincaidGrade,
  normaliseForQuote,
  quoteAppearsIn,
  syllables,
  textSimilarity,
  type CheckName,
  type DraftUnderCheck,
} from './quality.js';

const SOURCE_ID = 'f0000000-0000-4000-8000-000000000001';
const SOURCE_TEXT =
  "Earth's axis is tilted about 23.5 degrees relative to its orbit, which is why the seasons change. " +
  'When a hemisphere tilts towards the Sun, sunlight hits it more directly.';
const QUOTE = "Earth's axis is tilted about 23.5 degrees relative to its orbit";

function draft(overrides: Partial<DraftUnderCheck> = {}): DraftUnderCheck {
  return {
    document: contentVersionFixtures.science.card.document,
    claims: [{ text: 'The axis is tilted.', sourceId: SOURCE_ID, quote: QUOTE }],
    concept: 'Seasons',
    difficulty: 'advanced',
    sources: [{ id: SOURCE_ID, text: SOURCE_TEXT }],
    existing: [],
    ...overrides,
  };
}

function check(report: ReturnType<typeof checkDraft>, name: CheckName) {
  return report.results.find((result) => result.name === name);
}

describe('quote matching', () => {
  it('finds a quote whatever its case, spacing, quotes and dashes', () => {
    const source = 'The “tilt” of the axis — about 23.5°  — causes\nthe seasons.';

    expect(quoteAppearsIn('the "TILT" of the axis - about 23.5°', source)).toBe(true);
    expect(quoteAppearsIn('the tilt of the axis causes the seasons', source)).toBe(false);
  });

  it('finds every slice of a text after case and whitespace changes (property)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 200 }),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        (text, a, b, upper) => {
          const start = a % text.length;
          const end = start + 1 + (b % (text.length - start));
          const slice = text.slice(start, end);
          fc.pre(normaliseForQuote(slice) !== '');
          // Only spaces inside the slice change; a cut in the middle of a whitespace run
          // stays a prefix of the normalised run.
          const varied = (upper ? slice.toUpperCase() : slice.toLowerCase()).replace(/ /g, '  ');
          fc.pre(normaliseForQuote(varied) === normaliseForQuote(slice));
          return quoteAppearsIn(varied, text);
        },
      ),
    );
  });

  it('never finds an empty or whitespace-only quote', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.stringMatching(/^\s*$/),
        (text, blank) => !quoteAppearsIn(blank, text),
      ),
    );
  });
});

describe('text similarity', () => {
  it('is 1 for the same words, ignoring case, order and stop words', () => {
    expect(
      textSimilarity('How vaccines train the immune system', 'immune system: VACCINES train'),
    ).toBe(1);
    expect(textSimilarity('Seasons and axial tilt', 'Why the Moon has phases')).toBe(0);
  });

  it('is symmetric and between 0 and 1 (property)', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        const forward = textSimilarity(a, b);
        return forward === textSimilarity(b, a) && forward >= 0 && forward <= 1;
      }),
    );
  });

  it('is 1 for a text against itself when it has content words (property)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{3,10}( [a-z]{3,10}){0,6}$/), (text) => {
        fc.pre(textSimilarity(text, text) > 0);
        return textSimilarity(text, text) === 1;
      }),
    );
  });
});

describe('readability', () => {
  it('counts syllables roughly', () => {
    expect(syllables('cat')).toBe(1);
    expect(syllables('table')).toBe(2);
    expect(syllables('readability')).toBe(5);
  });

  it('grades plain prose lower than dense prose', () => {
    const plain = 'The cat sat on the mat. It was warm. The sun was out.';
    const dense =
      'Heterogeneous macroeconomic considerations necessitate comprehensive institutional reorganisation, notwithstanding considerable organisational resistance.';

    expect(fleschKincaidGrade(plain)).toBeLessThan(3);
    expect(fleschKincaidGrade(dense)).toBeGreaterThan(20);
  });
});

describe('checkDraft', () => {
  it('passes a grounded, original draft', () => {
    const report = checkDraft(draft());

    expect(report.outcome).toBe('passed');
    expect(
      report.results.filter((result) => result.severity === 'blocking').every((r) => r.passed),
    ).toBe(true);
  });

  it('gives the same report when run again', () => {
    expect(checkDraft(draft())).toEqual(checkDraft(draft()));
  });

  it('blocks a document that breaks the schema', () => {
    const report = checkDraft(draft({ document: { type: 'card', title: 'T', body: {} } }));

    expect(report.outcome).toBe('blocked');
    expect(check(report, 'schema')?.passed).toBe(false);
  });

  it('blocks a draft with no source, or a source without text', () => {
    expect(check(checkDraft(draft({ sources: [] })), 'sources')?.passed).toBe(false);
    expect(
      check(checkDraft(draft({ sources: [{ id: SOURCE_ID, text: '  ' }] })), 'sources')?.passed,
    ).toBe(false);
  });

  it('blocks a quote its source does not contain, naming the claim', () => {
    const report = checkDraft(
      draft({
        claims: [
          { text: 'Fine.', sourceId: SOURCE_ID, quote: QUOTE },
          {
            text: 'Made up.',
            sourceId: SOURCE_ID,
            quote: 'The Moon is made of green cheese entirely',
          },
        ],
      }),
    );

    expect(report.outcome).toBe('blocked');
    expect(check(report, 'quotes')?.detail).toBe('Claim 2: quote not found in its source');
  });

  it('blocks a claim citing a source that is not listed', () => {
    const report = checkDraft(
      draft({
        claims: [
          { text: 'Elsewhere.', sourceId: 'f0000000-0000-4000-8000-000000000009', quote: QUOTE },
        ],
      }),
    );

    expect(check(report, 'quotes')?.detail).toMatch(/not listed/);
  });

  it(`blocks a near-duplicate of existing content (similarity ≥ ${String(DUPLICATE_SIMILARITY_MIN)})`, () => {
    const { title } = contentVersionFixtures.science.card.document;

    const duplicate = checkDraft(draft({ existing: [{ title, concept: 'Seasons' }] }));
    const different = checkDraft(
      draft({ existing: [{ title: 'Why the Moon has phases', concept: 'Lunar phases' }] }),
    );

    expect(check(duplicate, 'duplicate')?.passed).toBe(false);
    expect(check(different, 'duplicate')?.passed).toBe(true);
  });

  it('warns, without blocking, when prose is too hard for beginners', () => {
    const report = checkDraft(draft({ difficulty: 'beginner' }));
    const grade = check(report, 'readability');

    expect(grade?.severity).toBe('warning');
    expect(report.outcome).toBe('passed');
  });

  it('flags medical, legal or personal-finance advice without blocking', () => {
    const { document } = contentVersionFixtures.science.card;
    const report = checkDraft(
      draft({ document: { ...document, title: 'What dose of medication to take' } }),
    );

    expect(check(report, 'sensitive_subject')).toMatchObject({ severity: 'flag', passed: false });
    expect(check(report, 'sensitive_subject')?.detail).toMatch(/medical/);
    expect(report.outcome).toBe('passed');
  });

  it('reads the reader blocks too: advice in a Try it is flagged', () => {
    const { document } = contentVersionFixtures.science.card;
    if (document.type !== 'card') throw new Error('Expected a card fixture');
    const tryIt = 'Ask a lawyer before you sign anything this week.';
    const report = checkDraft(
      draft({ document: { ...document, body: { ...document.body, tryIt } } }),
    );

    expect(check(report, 'sensitive_subject')?.detail).toMatch(/legal/);
  });

  it('blocks a quick check whose answer is not one of its options', () => {
    const { document } = contentVersionFixtures.science.card;
    if (document.type !== 'card') throw new Error('Expected a card fixture');
    const quickCheck = { question: 'Which?', options: ['This', 'That'], answerIndex: 5 };
    const report = checkDraft(
      draft({ document: { ...document, body: { ...document.body, quickCheck } } }),
    );

    expect(check(report, 'schema')?.passed).toBe(false);
    expect(report.outcome).toBe('blocked');
  });
});
