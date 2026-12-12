import type { ReactElement } from 'react';

export const TABS = ['today', 'library', 'explore'] as const;
/** The Content Studio's tab, offered to editors only. */
export const EDITOR_TABS = [...TABS, 'studio'] as const;
export type Tab = (typeof EDITOR_TABS)[number];

const TAB_LABELS: Record<Tab, string> = {
  today: 'Today',
  library: 'Library',
  explore: 'Explore',
  studio: 'Studio',
};

/** Stroke icons, decorative: every tab also has a text label. */
const TAB_ICONS: Record<Tab, ReactElement> = {
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  library: <path d="M5 4h4v16H5zM10 4h4v16h-4zM15.5 4.5l3.8 1-3.8 14.5-3.3-.9" />,
  explore: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </>
  ),
  studio: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="M13 7l4 4" />
    </>
  ),
};

interface BottomNavProps {
  current: Tab;
  onSelect: (tab: Tab) => void;
  /** The tabs to offer: Today, Library and Explore, plus Studio for editors. */
  tabs?: readonly Tab[];
}

/** Three tabs for readers: Today, Library, Explore. Editors also get Studio. */
export function BottomNav({ current, onSelect, tabs = TABS }: BottomNavProps) {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          className="bottom-nav__tab"
          aria-current={tab === current ? 'page' : undefined}
          onClick={() => {
            onSelect(tab);
          }}
        >
          <span className="bottom-nav__icon">
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24">
              {TAB_ICONS[tab]}
            </svg>
          </span>
          {TAB_LABELS[tab]}
        </button>
      ))}
    </nav>
  );
}
