# @learning-feed/ranking

Decides what goes into a day's batch. Pure functions over the `@learning-feed/shared` types: no database, no network, no clock. The daily build job (`build-batch` in [apps/jobs](../../apps/jobs/README.md#daily-batch)) loads the candidates, calls `selectLibraryCards` and stores the result.

Since LF-54 every card comes from the library ([decision 0006](../../docs/decisions/0006-library-only.md)); the scoring of cards from followed sources was removed with the sources.

## Using it

```ts
import { selectLibraryCards } from '@learning-feed/ranking';

const picks = selectLibraryCards({ candidates, count: 10 });
// picks: LibraryCandidate[], in the order they should be read
```

A candidate is published content in a subject the user follows and has never been served: its item and version ids, type, subject, difficulty, title, when it was published and its prerequisites.

## Reading order

- Subjects take turns, so one subject never fills the batch while another waits.
- Within a subject, easier content first, then the longest-published, then by id.
- Content waits while one of its prerequisites is still unserved, so prerequisites always come first.
- At most `LESSONS_PER_BATCH_MAX` (1) lesson a day: a lesson takes minutes, a card seconds.

The same input always gives the same picks.

## Tests

```sh
npx nx test @learning-feed/ranking
```

Property-based tests (fast-check) check that picks never exceed the count, never repeat, keep prerequisites first and hold at most one lesson.
