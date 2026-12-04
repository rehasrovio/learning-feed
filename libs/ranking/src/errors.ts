/**
 * The candidates handed to ranking contradict each other: the same item twice, an item
 * paired with a source it does not come from, records of more than one user, or a
 * per-source cap that is not a positive whole number. This is a defect in the caller,
 * never something to show a user, so it is thrown rather than returned.
 */
export class RankingInputError extends Error {
  override readonly name = 'RankingInputError';
}
