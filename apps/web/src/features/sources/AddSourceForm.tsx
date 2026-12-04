import { httpUrlSchema } from '@learning-feed/shared';
import { useId, useState } from 'react';
import { RejectedRequestError } from '../../data/request-errors.js';
import { useAddSourceMutation } from '../../data/queries.js';
import { TopicPicker } from './TopicPicker.js';

const INVALID_URL_MESSAGE = 'Enter a full web address, starting with https://';
const UNREACHABLE_MESSAGE = 'Could not reach the server. Check your connection and try again.';

/** The message to show under the URL field for a failed add, from the server's answer. */
function errorMessageOf(error: Error): string {
  if (error instanceof RejectedRequestError) {
    return error.fieldErrors['url']?.[0] ?? error.message;
  }
  return UNREACHABLE_MESSAGE;
}

/**
 * Add a source by pasting a URL, optionally filed under some of the user's topics. The
 * address is checked with the shared URL schema first; the server then finds the feed and,
 * when there is none, says why next to the field.
 */
export function AddSourceForm() {
  const ids = useId();
  const inputId = `${ids}-url`;
  const hintId = `${ids}-hint`;
  const errorId = `${ids}-error`;
  const [url, setUrl] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [addedName, setAddedName] = useState<string | null>(null);
  const [topicIds, setTopicIds] = useState<readonly string[]>([]);
  const addSource = useAddSourceMutation();

  const error = invalid
    ? INVALID_URL_MESSAGE
    : addSource.error === null
      ? null
      : errorMessageOf(addSource.error);

  function submit() {
    const parsed = httpUrlSchema.safeParse(url.trim());
    setAddedName(null);
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    addSource.mutate(
      { url: parsed.data, topicIds: [...topicIds] },
      {
        onSuccess: (source) => {
          setUrl('');
          setTopicIds([]);
          setAddedName(source.name);
        },
      },
    );
  }

  return (
    <form
      className="add-source"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="add-source__label" htmlFor={inputId}>
        Add a source
      </label>
      <p className="add-source__hint" id={hintId}>
        Paste a website, an RSS or Atom feed, or a YouTube channel.
      </p>
      <div className="add-source__row">
        <input
          id={inputId}
          className="add-source__input"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          value={url}
          aria-invalid={error !== null}
          aria-describedby={error === null ? hintId : `${hintId} ${errorId}`}
          onChange={(event) => {
            setUrl(event.target.value);
            setInvalid(false);
            setAddedName(null);
            addSource.reset();
          }}
        />
        <button className="button button--primary" type="submit" disabled={addSource.isPending}>
          {addSource.isPending ? 'Finding feed…' : 'Add'}
        </button>
      </div>
      {error === null ? null : (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
      <TopicPicker selected={topicIds} onChange={setTopicIds} />
      <p className="add-source__done" role="status">
        {addedName === null ? '' : `Added ${addedName}.`}
      </p>
    </form>
  );
}
