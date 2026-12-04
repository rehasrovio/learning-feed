import type { TodayCard } from '@learning-feed/shared';
import { todayResponseFixtures, topicFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { focusTopic } from './focus-topic.js';

const cards = todayResponseFixtures.ready.cards;

function withTopic(card: TodayCard, topic: TodayCard['topic']): TodayCard {
  return { ...card, topic };
}

describe('focusTopic', () => {
  it('picks the topic most cards are filed under', () => {
    expect(focusTopic(cards)).toBe(topicFixtures.systemsDesign.name);
  });

  it('picks the earliest topic on a tie', () => {
    const [first, second] = cards;
    if (first === undefined || second === undefined) {
      throw new Error('The Today fixture has at least two cards');
    }
    const ai = { id: topicFixtures.aiResearch.id, name: topicFixtures.aiResearch.name };

    expect(focusTopic([withTopic(first, ai), second])).toBe(topicFixtures.aiResearch.name);
  });

  it('returns null when no card has a topic', () => {
    expect(focusTopic(cards.map((card) => withTopic(card, null)))).toBeNull();
    expect(focusTopic([])).toBeNull();
  });
});
