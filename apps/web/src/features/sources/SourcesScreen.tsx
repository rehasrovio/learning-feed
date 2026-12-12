import { useSourcesQuery } from '../../data/queries.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { BatchSettings } from '../settings/BatchSettings.js';
import { SubjectSettings } from '../settings/SubjectSettings.js';
import { AddSourceForm } from './AddSourceForm.js';
import { SourceRow } from './SourceRow.js';
import './sources.css';

/** The list part of the screen, in its loading, error, empty and success states. */
function SourcesList() {
  const sources = useSourcesQuery();

  const { data } = sources;
  if (data === undefined) {
    if (!sources.isError) {
      return <StatusPanel tone="loading" title="Loading your sources…" />;
    }
    return (
      <StatusPanel
        tone="error"
        title="Couldn't load your sources"
        actions={
          <button
            className="button"
            type="button"
            onClick={() => {
              void sources.refetch();
            }}
          >
            Try again
          </button>
        }
      >
        Your sources are safe; this device could not reach them just now.
      </StatusPanel>
    );
  }

  const items = data.pages.flatMap((page) => page.items);
  if (items.length === 0) {
    return (
      <StatusPanel tone="empty" title="No sources yet">
        Paste a website, feed or YouTube channel above to choose where your batch comes from.
      </StatusPanel>
    );
  }

  return (
    <>
      <ul className="sources__list" aria-label="Your sources">
        {items.map((source) => (
          <SourceRow key={source.id} source={source} />
        ))}
      </ul>
      {sources.hasNextPage ? (
        <button
          className="button sources__more"
          type="button"
          disabled={sources.isFetchingNextPage}
          onClick={() => {
            void sources.fetchNextPage();
          }}
        >
          {sources.isFetchingNextPage ? 'Loading…' : 'Show more sources'}
        </button>
      ) : null}
      {sources.isFetchNextPageError ? (
        <p className="field-error" role="alert">
          Couldn't load more sources. Try again.
        </p>
      ) : null}
    </>
  );
}

/**
 * Sources: where the daily batch comes from. Add one by pasting a URL, weight it from 1 to
 * 5, or mute it; both take effect from the next batch. The batch's size and time are set
 * at the bottom.
 */
export function SourcesScreen() {
  return (
    <section className="sources" aria-labelledby="sources-title">
      <header className="sources__header">
        <h1 className="sources__title" id="sources-title">
          Sources
        </h1>
        <p className="sources__lead">
          Where your daily batch comes from. Weight and mute apply from the next batch.
        </p>
      </header>
      <SubjectSettings />
      <AddSourceForm />
      <SourcesList />
      <BatchSettings />
    </section>
  );
}
