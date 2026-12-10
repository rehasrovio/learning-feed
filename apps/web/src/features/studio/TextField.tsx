import { useId } from 'react';

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Messages shown under the field and linked to it for screen readers. */
  errors?: readonly string[] | undefined;
  multiline?: boolean;
  rows?: number;
  hint?: string;
}

/** A labelled text input or text area with its validation messages next to it. */
export function TextField({
  label,
  value,
  onChange,
  errors = [],
  multiline = false,
  rows = 4,
  hint,
}: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [hint === undefined ? null : hintId, errors.length > 0 ? errorId : null]
    .filter((part) => part !== null)
    .join(' ');
  const shared = {
    id,
    value,
    className: 'studio-field__input',
    'aria-invalid': errors.length > 0,
    ...(describedBy === '' ? {} : { 'aria-describedby': describedBy }),
  };
  return (
    <div className="studio-field">
      <label className="studio-field__label" htmlFor={id}>
        {label}
      </label>
      {hint === undefined ? null : (
        <p className="studio-field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {multiline ? (
        <textarea
          {...shared}
          rows={rows}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <input
          {...shared}
          type="text"
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {errors.length > 0 ? (
        <p className="field-error" id={errorId}>
          {errors.join(' ')}
        </p>
      ) : null}
    </div>
  );
}
