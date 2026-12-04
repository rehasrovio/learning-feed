import type { CardKind, LocalDate, UtcTimestamp } from '@learning-feed/shared';

/**
 * The one place the web app turns numbers, dates and units into text (AGENTS.md §11).
 * English only for now; every function takes plain values so a locale can be added later.
 */

const LOCALE = 'en-GB';

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const SECONDS_PER_WEEK = 7 * SECONDS_PER_DAY;
const MILLISECONDS_PER_SECOND = 1000;

const batchDateFormat = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/**
 * A batch's local day as a header, for example "Friday, 4 December". The day is read at
 * UTC midnight and formatted in UTC so the device's time zone cannot shift it.
 */
export function formatBatchDate(batchDate: LocalDate): string {
  return batchDateFormat.format(new Date(`${batchDate}T00:00:00Z`));
}

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/**
 * How long ago something was published, for example "5 hours ago". Times in the future
 * (clock skew between source and device) read as "just now". `null` when the source gave
 * no date.
 */
export function formatAge(publishedAt: UtcTimestamp | null, now: Date): string | null {
  if (publishedAt === null) {
    return null;
  }
  const elapsedSeconds = Math.floor(
    (now.getTime() - new Date(publishedAt).getTime()) / MILLISECONDS_PER_SECOND,
  );
  if (elapsedSeconds < SECONDS_PER_MINUTE) {
    return 'just now';
  }
  if (elapsedSeconds < SECONDS_PER_HOUR) {
    return relativeTime.format(-Math.floor(elapsedSeconds / SECONDS_PER_MINUTE), 'minute');
  }
  if (elapsedSeconds < SECONDS_PER_DAY) {
    return relativeTime.format(-Math.floor(elapsedSeconds / SECONDS_PER_HOUR), 'hour');
  }
  if (elapsedSeconds < SECONDS_PER_WEEK) {
    return relativeTime.format(-Math.floor(elapsedSeconds / SECONDS_PER_DAY), 'day');
  }
  return relativeTime.format(-Math.floor(elapsedSeconds / SECONDS_PER_WEEK), 'week');
}

/** A video's length as a clock, for example "21:00" or "1:02:03". */
export function formatDuration(durationSeconds: number): string {
  const hours = Math.floor(durationSeconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((durationSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const seconds = durationSeconds % SECONDS_PER_MINUTE;
  const paddedSeconds = String(seconds).padStart(2, '0');
  if (hours === 0) {
    return `${String(minutes)}:${paddedSeconds}`;
  }
  return `${String(hours)}:${String(minutes).padStart(2, '0')}:${paddedSeconds}`;
}

/** A video's length in words, for screen readers, for example "21 minutes". */
export function formatDurationInWords(durationSeconds: number): string {
  const minutes = Math.max(1, Math.round(durationSeconds / SECONDS_PER_MINUTE));
  return minutes === 1 ? '1 minute' : `${String(minutes)} minutes`;
}

const CARD_KIND_LABELS: Record<CardKind, string> = {
  article: 'Article',
  video: 'Video',
  paper: 'Paper',
  discussion: 'Discussion',
  concept: 'Key idea',
  resurfaced: 'From your library',
};

export function formatCardKind(kind: CardKind): string {
  return CARD_KIND_LABELS[kind];
}

/** "3 of 20": where the reader is in the batch. */
export function formatProgress(position: number, total: number): string {
  return `${String(position)} of ${String(total)}`;
}
