import { useState } from 'react';
import { AddConceptForm } from './AddConceptForm.js';
import { QueueView } from './QueueView.js';
import { ReviewView } from './ReviewView.js';
import './studio.css';

/**
 * The Content Studio (LF-42): the editor's workspace. Loaded as its own chunk only when
 * an editor opens it, so readers never download it; the server refuses every Studio
 * request from a reader regardless.
 */
export default function StudioScreen() {
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  return (
    <section className="studio" aria-labelledby="studio-title">
      <header className="sources__header">
        <h1 className="sources__title" id="studio-title">
          Studio
        </h1>
        <p className="sources__lead">Review drafts before anything reaches readers.</p>
      </header>
      {openItemId === null ? (
        <>
          <QueueView onOpen={setOpenItemId} />
          <AddConceptForm />
        </>
      ) : (
        <ReviewView
          itemId={openItemId}
          onBack={() => {
            setOpenItemId(null);
          }}
        />
      )}
    </section>
  );
}
