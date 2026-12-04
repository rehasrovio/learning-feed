import { CARD_REASON_LABEL_MAX_CHARS, type CardReason } from '@learning-feed/shared';
import type { ScoredCandidate } from './score.js';

/** Weights from here up are "weighted high" on the five-step scale (3 is neutral). */
export const HIGH_SOURCE_WEIGHT_MIN = 4;

const ELLIPSIS = '…';

/**
 * Fills `{name}` in a template, shortening the name with an ellipsis when the whole line
 * would not fit the card footer (`CARD_REASON_LABEL_MAX_CHARS`).
 */
function fillLabel(template: string, name: string): string {
  const fixedLength = template.length - '{name}'.length;
  const room = CARD_REASON_LABEL_MAX_CHARS - fixedLength;
  if (name.length <= room) {
    return template.replace('{name}', () => name);
  }
  // Drop a dangling half of a surrogate pair so an emoji is never cut in two.
  const cut = name
    .slice(0, room - ELLIPSIS.length)
    .replace(/[\uD800-\uDBFF]$/u, '')
    .trimEnd();
  const fitted = `${cut}${ELLIPSIS}`;
  // A replacer function, so `$&` and the like in a user's source name stay literal.
  return template.replace('{name}', () => fitted);
}

/**
 * Why a card is in the batch, picking the strongest true statement, in this order:
 * 1. the source is weighted high (`high_source_weight`);
 * 2. the item's own tags name one of the user's topics (`topic_match`, "About …");
 * 3. it is younger than its half-life (`fresh_from_source`, "New from …");
 * 4. its source is filed under one of the user's topics (`topic_match`, "Filed under …");
 * 5. otherwise it is simply from a source the user chose (`fresh_from_source`).
 */
export function reasonFor(scored: ScoredCandidate): CardReason {
  const sourceName = scored.candidate.source.name.trim();
  const topicName = scored.chipTopic?.name.trim();

  if (scored.candidate.source.weight >= HIGH_SOURCE_WEIGHT_MIN) {
    return {
      code: 'high_source_weight',
      label: fillLabel('From {name}, a source you weighted high', sourceName),
    };
  }
  if (scored.topicMatch === 'tag' && topicName !== undefined) {
    return { code: 'topic_match', label: fillLabel('About {name}, one of your topics', topicName) };
  }
  if (scored.ageHours < scored.halfLifeHours) {
    return { code: 'fresh_from_source', label: fillLabel('New from {name}', sourceName) };
  }
  if (topicName !== undefined) {
    return { code: 'topic_match', label: fillLabel('Filed under {name}', topicName) };
  }
  return {
    code: 'fresh_from_source',
    label: fillLabel('From {name}, one of your sources', sourceName),
  };
}
