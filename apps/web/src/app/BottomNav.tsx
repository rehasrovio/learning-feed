import type { ReactElement } from 'react';

export const TABS = ['today', 'library', 'sources'] as const;
export type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, string> = {
  today: 'Today',
  library: 'Library',
  sources: 'Sources',
};

/** Stroke icons, decorative: every tab also has a text label. */
const TAB_ICONS: Record<Tab, ReactElement> = {
  today: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="3" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </>
  ),
  library: <path d="M6 3h12v18l-6-4-6 4z" />,
  sources: (
    <>
      <path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14" />
      <circle cx="6" cy="18" r="1.5" />
    </>
  ),
};

interface BottomNavProps {
  current: Tab;
  onSelect: (tab: Tab) => void;
}

/** Three tabs only: Today, Library, Sources. */
export function BottomNav({ current, onSelect }: BottomNavProps) {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          className="bottom-nav__tab"
          aria-current={tab === current ? 'page' : undefined}
          onClick={() => {
            onSelect(tab);
          }}
        >
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24">
            {TAB_ICONS[tab]}
          </svg>
          {TAB_LABELS[tab]}
        </button>
      ))}
    </nav>
  );
}
