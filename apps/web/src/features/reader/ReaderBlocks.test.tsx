import type { CardBody, LessonBody } from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CardBodyView } from './CardBodyView.js';
import { LessonBodyView } from './LessonBodyView.js';

afterEach(cleanup);

function cardBody(): CardBody {
  const { document } = contentVersionFixtures.science.card;
  if (document.type !== 'card') throw new Error('Expected a card fixture');
  return document.body;
}

function lessonBody(): LessonBody {
  const { document } = contentVersionFixtures.science.lesson;
  if (document.type !== 'lesson') throw new Error('Expected a lesson fixture');
  return document.body;
}

describe('a card with the reader blocks (LF-60)', () => {
  it('shows Key idea, Why it matters, Try it and Remember this with their text', () => {
    const body = cardBody();
    render(<CardBodyView body={body} />);

    for (const [label, text] of [
      ['Key idea', body.keyIdea],
      ['Example', body.example],
      ['Why it matters', body.whyItMatters],
      ['Try it', body.tryIt],
      ['Remember this', body.takeaway],
    ] as const) {
      expect(screen.getByRole('heading', { name: label })).toBeDefined();
      expect(screen.getByText(text ?? 'missing')).toBeDefined();
    }
    expect(screen.queryByRole('heading', { name: 'Explanation' })).toBeNull();
  });

  it('opens with the Key idea and ends with the quick check in its own block (LF-82)', () => {
    render(<CardBodyView body={cardBody()} />);

    const labels = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(labels).toEqual([
      'Key idea',
      'Example',
      'Why it matters',
      'Try it',
      'Remember this',
      'Check yourself',
    ]);
    const check = screen.getByRole('region', { name: 'Check yourself' });
    expect(check.querySelector('button')).not.toBeNull();
    expect(
      screen.getByRole('region', { name: 'Remember this' }).querySelector('button'),
    ).toBeNull();
  });

  it('says whether the quick check answer was right, and which one was', () => {
    const body = cardBody();
    const check = body.quickCheck;
    if (check === undefined) throw new Error('The fixture card has a quick check');
    render(<CardBodyView body={body} />);
    const right = check.options[check.answerIndex] ?? '';
    const wrong = check.options.find((_, index) => index !== check.answerIndex) ?? '';

    fireEvent.click(screen.getByRole('button', { name: wrong }));
    expect(screen.getByText(`Not quite. The answer is: ${right}`)).toBeDefined();
    expect(screen.getByRole('button', { name: wrong }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: right }));
    expect(screen.getByText('Right.')).toBeDefined();
  });
});

describe('a card published before the reader blocks', () => {
  it('reads as before: Explanation, Example and Takeaway', () => {
    const { learningObjective, explanation, example, takeaway } = cardBody();
    render(<CardBodyView body={{ learningObjective, explanation, example, takeaway }} />);

    for (const heading of ['Explanation', 'Example', 'Takeaway']) {
      expect(screen.getByRole('heading', { name: heading })).toBeDefined();
    }
    expect(screen.queryByRole('heading', { name: 'Key idea' })).toBeNull();
    expect(screen.queryByText('Quick check (optional)')).toBeNull();
  });
});

describe('a lesson with the reader blocks (LF-60)', () => {
  it('shows the key idea first, and Remember this and Try it after the last section', () => {
    const body = lessonBody();
    render(<LessonBodyView body={body} onFinish={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'Key idea' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Remember this' })).toBeNull();

    for (let step = 1; step < body.sections.length; step += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }

    expect(screen.queryByRole('heading', { name: 'Key idea' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Remember this' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Try it' })).toBeDefined();
  });

  it('shows none of them for a lesson published before them', () => {
    const { learningObjective, sections, questions } = lessonBody();
    render(
      <LessonBodyView
        body={{ learningObjective, sections, questions }}
        onFinish={() => undefined}
      />,
    );
    expect(screen.queryByRole('heading', { name: 'Key idea' })).toBeNull();
  });
});
