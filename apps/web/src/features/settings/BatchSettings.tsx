import {
  BATCH_SIZES,
  formatClockTime,
  parseClockTime,
  type BatchSize,
  type UpdateSettingsRequest,
  type UserSettings,
} from '@learning-feed/shared';
import { useId, useState } from 'react';
import { useSettingsQuery, useUpdateSettingsMutation } from '../../data/queries.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { deviceTimeZoneSetting } from '../../platform/clock.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import './settings.css';

type FieldErrors = Readonly<Record<string, readonly string[]>>;

function fieldErrorsOf(error: Error | null): FieldErrors {
  return error instanceof RejectedRequestError ? error.fieldErrors : {};
}

/** Only the fields that differ from what the server has, so a save changes nothing else. */
function changesBetween(saved: UserSettings, draft: UserSettings): UpdateSettingsRequest | null {
  const change: { -readonly [K in keyof UpdateSettingsRequest]: UpdateSettingsRequest[K] } = {};
  if (draft.batchSize !== saved.batchSize) change.batchSize = draft.batchSize;
  if (draft.refreshMinuteOfDay !== saved.refreshMinuteOfDay) {
    change.refreshMinuteOfDay = draft.refreshMinuteOfDay;
  }
  if (draft.timeZone !== saved.timeZone) change.timeZone = draft.timeZone;
  return Object.keys(change).length === 0 ? null : change;
}

interface FormProps {
  readonly saved: UserSettings;
  /** Held by the parent, so its saved/error state outlives the form's reset after a save. */
  readonly update: ReturnType<typeof useUpdateSettingsMutation>;
}

function BatchSettingsForm({ saved, update }: FormProps) {
  const ids = useId();
  const [draft, setDraft] = useState<UserSettings>(saved);
  const [clockText, setClockText] = useState(formatClockTime(saved.refreshMinuteOfDay));
  const deviceZone = deviceTimeZoneSetting().timeZone;
  const serverErrors = fieldErrorsOf(update.error);
  const clockInvalid = parseClockTime(clockText) === null;
  const timeError = clockInvalid
    ? 'Enter a time such as 07:00.'
    : serverErrors['refreshMinuteOfDay']?.[0];
  const change = changesBetween(saved, draft);
  const generalError =
    update.error !== null && !(update.error instanceof RejectedRequestError)
      ? 'Could not save just now. Check your connection and try again.'
      : (serverErrors['body']?.[0] ?? null);

  function save() {
    if (clockInvalid || change === null) return;
    update.mutate(change);
  }

  return (
    <form
      className="batch-settings"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      noValidate
      aria-labelledby={`${ids}-title`}
    >
      <h2 className="batch-settings__title" id={`${ids}-title`}>
        Your daily batch
      </h2>

      <fieldset className="batch-settings__field">
        <legend className="batch-settings__label">Cards per batch</legend>
        <div className="segmented">
          {BATCH_SIZES.map((size: BatchSize) => (
            <label key={size} className="segmented__option">
              <input
                type="radio"
                name={`${ids}-size`}
                value={size}
                checked={draft.batchSize === size}
                onChange={() => {
                  setDraft({ ...draft, batchSize: size });
                }}
              />
              {size}
            </label>
          ))}
        </div>
        {serverErrors['batchSize'] ? (
          <p className="field-error" role="alert">
            {serverErrors['batchSize'][0]}
          </p>
        ) : null}
      </fieldset>

      <div className="batch-settings__field">
        <label className="batch-settings__label" htmlFor={`${ids}-time`}>
          New batch ready at
        </label>
        <input
          className="input"
          id={`${ids}-time`}
          type="time"
          value={clockText}
          aria-invalid={timeError !== undefined}
          aria-describedby={timeError === undefined ? undefined : `${ids}-time-error`}
          onChange={(event) => {
            setClockText(event.target.value);
            const minute = parseClockTime(event.target.value);
            if (minute !== null) setDraft({ ...draft, refreshMinuteOfDay: minute });
          }}
        />
        {timeError === undefined ? null : (
          <p className="field-error" id={`${ids}-time-error`} role="alert">
            {timeError}
          </p>
        )}
      </div>

      <div className="batch-settings__field">
        <span className="batch-settings__label">Time zone</span>
        <p className="batch-settings__zone">{draft.timeZone}</p>
        {deviceZone !== undefined && deviceZone !== draft.timeZone ? (
          <button
            className="button"
            type="button"
            onClick={() => {
              setDraft({ ...draft, timeZone: deviceZone });
            }}
          >
            Use this device's time zone ({deviceZone})
          </button>
        ) : null}
        {serverErrors['timeZone'] ? (
          <p className="field-error" role="alert">
            {serverErrors['timeZone'][0]}
          </p>
        ) : null}
      </div>

      <button
        className="button button--primary"
        type="submit"
        disabled={update.isPending || change === null || clockInvalid}
      >
        {update.isPending ? 'Saving…' : 'Save'}
      </button>
      {generalError === null ? null : (
        <p className="field-error" role="alert">
          {generalError}
        </p>
      )}
      {update.isSuccess && change === null ? (
        <p className="batch-settings__done" role="status">
          Saved. The next batch uses these settings.
        </p>
      ) : null}
    </form>
  );
}

/**
 * Batch size, refresh time and time zone, saved on the server (`/v1/settings`) so the daily
 * build makes the right batch at the right local time. Shown in its loading and error states.
 */
export function BatchSettings() {
  const settings = useSettingsQuery();
  const update = useUpdateSettingsMutation();
  if (settings.data === undefined) {
    return settings.isError ? (
      <StatusPanel
        tone="error"
        title="Couldn't load your batch settings"
        actions={
          <button
            className="button"
            type="button"
            onClick={() => {
              void settings.refetch();
            }}
          >
            Try again
          </button>
        }
      >
        This device could not reach them just now.
      </StatusPanel>
    ) : (
      <StatusPanel tone="loading" title="Loading your batch settings…" />
    );
  }
  // Keyed on the saved values so the form starts again from the server's copy after a save.
  return (
    <BatchSettingsForm key={JSON.stringify(settings.data)} saved={settings.data} update={update} />
  );
}
