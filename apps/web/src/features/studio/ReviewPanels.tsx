import type { CheckName, StudioContentDetail, StudioDraft } from '@learning-feed/shared';
import { highlightQuotes } from './highlight-quotes.js';

const CHECK_LABELS: Record<CheckName, string> = {
  schema: 'Structure and length',
  sources: 'Sources',
  quotes: 'Quotes found in their sources',
  duplicate: 'Not a duplicate',
  readability: 'Readability for the level',
  sensitive_subject: 'Sensitive subject',
};

/** The automated checks' results, next to the draft. */
export function ChecksPanel({ draft }: { draft: StudioDraft }) {
  if (draft.checks === null) {
    return (
      <section className="studio-card" aria-labelledby="studio-checks-title">
        <h2 className="studio-card__title" id="studio-checks-title">
          Checks
        </h2>
        <p>Not checked yet.</p>
      </section>
    );
  }
  return (
    <section className="studio-card" aria-labelledby="studio-checks-title">
      <h2 className="studio-card__title" id="studio-checks-title">
        Checks: {draft.checks.outcome === 'passed' ? 'ready for review' : 'blocking problems'}
      </h2>
      <ul className="studio-checks">
        {draft.checks.results.map((result) => (
          <li
            key={result.name}
            className={`studio-checks__item studio-checks__item--${result.passed ? 'passed' : result.severity}`}
          >
            <span className="studio-checks__name">
              {result.passed
                ? 'Passed'
                : result.severity === 'blocking'
                  ? 'Failed'
                  : result.severity === 'warning'
                    ? 'Warning'
                    : 'Flag'}
              : {CHECK_LABELS[result.name]}
            </span>
            {result.detail === '' ? null : (
              <span className="studio-checks__detail">{result.detail}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The collected sources with each claim's quote highlighted where it appears, so the
 * editor can see what every fact rests on. A quote the check could not find is listed but
 * has nothing to highlight.
 */
export function SourcesPanel({ detail }: { detail: StudioContentDetail }) {
  const claims = detail.draft?.claims ?? [];
  return (
    <section className="studio-card" aria-labelledby="studio-sources-title">
      <h2 className="studio-card__title" id="studio-sources-title">
        Sources and claims
      </h2>
      {claims.length === 0 ? null : (
        <ol className="studio-claims" aria-label="Claims">
          {claims.map((claim, index) => (
            <li key={index}>
              {claim.text} <q className="studio-claims__quote">{claim.quote}</q>
            </li>
          ))}
        </ol>
      )}
      {detail.sources.length === 0 ? <p>No source has been collected yet.</p> : null}
      {detail.sources.map((source) => {
        const quotes = claims.map((claim) => (claim.sourceId === source.id ? claim.quote : ''));
        return (
          <article key={source.id} className="studio-source">
            <h3 className="studio-source__title">
              <a href={source.url} target="_blank" rel="noreferrer noopener">
                {source.title}
              </a>
            </h3>
            <p className="studio-source__text">
              {highlightQuotes(source.extractedText, quotes).map((segment, index) =>
                segment.claim === null ? (
                  <span key={index}>{segment.text}</span>
                ) : (
                  <mark key={index} className="studio-source__quote">
                    {segment.text}
                    <sup>claim {segment.claim + 1}</sup>
                  </mark>
                ),
              )}
            </p>
          </article>
        );
      })}
      {detail.references.some((reference) => reference.status === 'failed') ? (
        <ul className="studio-references" aria-label="References not collected">
          {detail.references
            .filter((reference) => reference.status === 'failed')
            .map((reference) => (
              <li key={reference.url}>
                {reference.url}: not collected ({reference.failureReason ?? 'unknown reason'})
              </li>
            ))}
        </ul>
      ) : null}
    </section>
  );
}

const DECISION_LABELS = {
  approved: 'Approved',
  rejected: 'Rejected',
  regenerate: 'Sent back',
} as const;

/** Published versions and review decisions, newest first. */
export function HistoryPanel({ detail }: { detail: StudioContentDetail }) {
  return (
    <section className="studio-card" aria-labelledby="studio-history-title">
      <h2 className="studio-card__title" id="studio-history-title">
        History
      </h2>
      {detail.versions.length === 0 && detail.reviews.length === 0 ? <p>Nothing yet.</p> : null}
      {detail.versions.length === 0 ? null : (
        <ul aria-label="Published versions">
          {detail.versions.map((version) => (
            <li key={version.version}>
              Version {version.version}: {version.title}
            </li>
          ))}
        </ul>
      )}
      {detail.reviews.length === 0 ? null : (
        <ul aria-label="Review decisions">
          {detail.reviews.map((review, index) => (
            <li key={index}>
              {DECISION_LABELS[review.decision]}
              {review.note === null ? '' : `: ${review.note}`}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
