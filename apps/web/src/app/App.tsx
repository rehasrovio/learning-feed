import { useState } from 'react';
import { loadOnboarding } from '../features/onboarding/onboarding-store.js';
import { OnboardingScreen } from '../features/onboarding/OnboardingScreen.js';
import { TodayScreen } from '../features/today/TodayScreen.js';
import { BottomNav, type Tab } from './BottomNav.js';
import { PlaceholderScreen } from './PlaceholderScreen.js';
import { useServices } from './services.js';
import './app.css';

/**
 * The shell. First run shows onboarding; after that the app always opens on Today, with
 * Library and Sources one tap away.
 */
export function App() {
  const { store } = useServices();
  const [onboarded, setOnboarded] = useState(() => loadOnboarding(store) !== null);
  const [tab, setTab] = useState<Tab>('today');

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
        {tab === 'today' ? (
          <TodayScreen
            onReviewSaved={() => {
              setTab('library');
            }}
          />
        ) : null}
        {tab === 'library' ? (
          <PlaceholderScreen title="Library">
            Your saved items will be here to review and keep. The Library arrives in a later update;
            saves you make now are kept on this device until then.
          </PlaceholderScreen>
        ) : null}
        {tab === 'sources' ? (
          <PlaceholderScreen title="Sources">
            Adding, weighting and muting sources arrives in a later update.
          </PlaceholderScreen>
        ) : null}
      </main>
      <BottomNav current={tab} onSelect={setTab} />
    </div>
  );
}
