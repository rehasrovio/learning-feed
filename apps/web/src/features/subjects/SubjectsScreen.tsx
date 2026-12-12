import { AccountSettings } from '../settings/AccountSettings.js';
import { BatchSettings } from '../settings/BatchSettings.js';
import { SubjectSettings } from '../settings/SubjectSettings.js';
import './subjects.css';

/**
 * Explore (was Subjects): what the daily batch is made of (LF-54: the library is the only source). The
 * followed subjects, then the batch's size and time; both apply from the next batch.
 */
export function SubjectsScreen() {
  return (
    <section className="subjects" aria-labelledby="subjects-title">
      <header className="subjects__header">
        <h1 className="screen-title" id="subjects-title">
          Explore
        </h1>
        <p className="subjects__lead">
          Your daily batch is made of cards and lessons on the subjects you follow. Changes apply
          from the next batch.
        </p>
      </header>
      <SubjectSettings />
      <BatchSettings />
      <AccountSettings />
    </section>
  );
}
