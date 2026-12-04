import type { TodayCard } from '@learning-feed/shared';

/**
 * The topic shown on the header chip ("Focus · Systems design"): the topic most cards in
 * today's batch are filed under, the earliest one on a tie. `null` when no card has a topic.
 */
export function focusTopic(cards: readonly TodayCard[]): string | null {
  const counts = new Map<string, number>();
  for (const card of cards) {
    if (card.topic !== null) {
      counts.set(card.topic.name, (counts.get(card.topic.name) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  // Map iteration follows insertion order, so the first topic seen wins a tie.
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}
