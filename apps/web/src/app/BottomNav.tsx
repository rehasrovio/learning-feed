import type { ReactElement } from 'react';

export const TABS = ['today', 'library', 'subjects'] as const;
/** The Content Studio's tab, offered to editors only. */
export const EDITOR_TABS = [...TABS, 'studio'] as const;
export type Tab = (typeof EDITOR_TABS)[number];

const TAB_LABELS: Record<Tab, string> = {
  today: 'Today',
  library: 'Library',
  subjects: 'Subjects',
  studio: 'Studio',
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
  subjects: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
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
  /** The tabs to offer: Today, Library and Subjects, plus Studio for editors. */
  tabs?: readonly Tab[];
}

/** Three tabs for readers: Today, Library, Subjects. Editors also get Studio. */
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
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24">
            {TAB_ICONS[tab]}
          </svg>
          {TAB_LABELS[tab]}
        </button>
      ))}
    </nav>
  );
}
