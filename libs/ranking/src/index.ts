export type { RankingCandidate } from './candidate.js';
export { RankingInputError } from './errors.js';
export {
  freshness,
  scoreCandidate,
  TOPIC_MATCH_FACTORS,
  type FreshnessInput,
  type ScoreContext,
  type ScoredCandidate,
  type TopicMatch,
} from './score.js';
export { HIGH_SOURCE_WEIGHT_MIN, reasonFor } from './reason.js';
export {
  fairShareCap,
  MIN_FAIR_SHARE_FRACTION,
  selectBatch,
  type FairShareInput,
  type RankedCard,
  type SelectBatchInput,
} from './select-batch.js';
export {
  LESSONS_PER_BATCH_MAX,
  selectLibraryCards,
  type LibraryCandidate,
  type SelectLibraryInput,
} from './select-library.js';
