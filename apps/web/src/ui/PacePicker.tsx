import { IDEAS_PER_PACE, PACE_MINUTES, type PaceMinutes } from '@learning-feed/shared';

interface PacePickerProps {
  /** Names the radio group, so each picker on a page has its own. */
  readonly name: string;
  readonly legend: string;
  readonly value: PaceMinutes;
  readonly onChange: (pace: PaceMinutes) => void;
  /** Shows the legend, or keeps it for screen readers only. */
  readonly showLegend?: boolean;
}

/** The daily pace (LF-59): 5, 10 or 15 minutes, each with the ideas it brings. */
export function PacePicker({ name, legend, value, onChange, showLegend = true }: PacePickerProps) {
  return (
    <fieldset className="tile-grid pace-grid">
      <legend className={showLegend ? 'pace-grid__legend' : 'visually-hidden'}>{legend}</legend>
      {PACE_MINUTES.map((pace) => (
        <label key={pace} className="tile pace-tile">
          <input
            type="radio"
            name={name}
            value={pace}
            checked={value === pace}
            onChange={() => {
              onChange(pace);
            }}
          />
          <span>{pace} min</span>
          <span className="tile__sub">{IDEAS_PER_PACE[pace]} ideas</span>
        </label>
      ))}
    </fieldset>
  );
}
