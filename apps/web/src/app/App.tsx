import { lazy, Suspense, useEffect, useState } from 'react';
import { useRoleQuery } from '../data/queries.js';
import { loadOnboarding } from '../features/onboarding/onboarding-store.js';
import { OnboardingScreen } from '../features/onboarding/OnboardingScreen.js';
import { SignedOutScreen } from '../features/session/SignedOutScreen.js';
import { useSession } from '../features/session/use-session.js';
import { saveLibraryFilter } from '../features/library/library-filter-store.js';
import { LibraryScreen } from '../features/library/LibraryScreen.js';
import type { ReaderTarget } from '../features/reader/reader-target.js';
import { SubjectsScreen } from '../features/subjects/SubjectsScreen.js';
import { TodayScreen } from '../features/today/TodayScreen.js';
import { BottomNav, EDITOR_TABS, TABS, type Tab } from './BottomNav.js';
import { useServices } from './services.js';
import { StatusPanel } from '../ui/StatusPanel.js';

/** Its own chunk: fetched only when an editor opens the Studio, never by readers. */
const StudioScreen = lazy(() => import('../features/studio/StudioScreen.js'));
const ContentReader = lazy(() => import('../features/reader/ContentReader.js'));
import './app.css';

/** Where sign-in returns to: the app's start page, which always opens on Today. */
const START_PATH = '/';

/**
 * The shell. First run shows onboarding; after that the app always opens on Today, with
 * Library and Subjects one tap away. While it is open, queued actions are sent whenever
 * there is a connection; if the server says the session is gone, the sign-in screen
 * replaces everything.
 */
export function App() {
  const { store, outboxSync } = useServices();
  const session = useSession();
  const [onboarded, setOnboarded] = useState(() => loadOnboarding(store) !== null);
  const [tab, setTab] = useState<Tab>('today');
  // Library content being read (LF-46); it covers the tab's screen until closed.
  const [reading, setReading] = useState<ReaderTarget | null>(null);
  // Only a hint for which tabs to show; the server checks the role on every Studio call.
  const role = useRoleQuery();
  const isEditor = role.data === 'editor';

  useEffect(() => outboxSync.start(), [outboxSync]);

  if (session === 'signed_out' || session === 'not_allowed' || session === 'deleted') {
    return (
      <SignedOutScreen reason={session} returnTo={new URL(START_PATH, window.location.href).href} />
    );
  }

  if (!onboarded) {
    return (
      <OnboardingScreen
        onComplete={() => {
          setOnboarded(true);
        }}
      />
    );
  }

  return (
    <div className="shell">
      <main className="shell__main">
        {reading !== null ? (
          <Suspense fallback={<StatusPanel tone="loading" title="Opening…" />}>
            <ContentReader
              target={reading}
              onClose={() => {
                setReading(null);
              }}
            />
          </Suspense>
        ) : null}
        {reading === null && tab === 'today' ? (
          <TodayScreen
            onReviewSaved={() => {
              // "Review a saved item" opens the Library on Saved, whatever was chosen last.
              saveLibraryFilter(store, 'saved');
              setTab('library');
            }}
            onOpenContent={setReading}
          />
        ) : null}
        {reading === null && tab === 'library' ? (
          <LibraryScreen onOpenContent={setReading} />
        ) : null}
        {reading === null && tab === 'explore' ? <SubjectsScreen /> : null}
        {reading === null && tab === 'studio' && isEditor ? (
          <Suspense fallback={<StatusPanel tone="loading" title="Opening the Studio…" />}>
            <StudioScreen />
          </Suspense>
        ) : null}
      </main>
      <BottomNav
        current={tab}
        onSelect={(next) => {
          setReading(null);
          setTab(next);
        }}
        tabs={isEditor ? EDITOR_TABS : TABS}
      />
    </div>
  );
}
