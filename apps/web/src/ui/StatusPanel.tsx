import type { ReactNode } from 'react';

export type StatusTone = 'loading' | 'empty' | 'error';

interface StatusPanelProps {
  tone: StatusTone;
  title: string;
  children?: ReactNode;
  /** Buttons or links offered from this state. */
  actions?: ReactNode;
}

/**
 * The loading, empty and error states every data view shows (AGENTS.md §11). Loading is
 * announced politely; errors are announced at once.
 */
export function StatusPanel({ tone, title, children, actions }: StatusPanelProps) {
  return (
    <section
      className={`status-panel status-panel--${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-busy={tone === 'loading'}
    >
      <h2 className="status-panel__title">{title}</h2>
      {children === undefined ? null : <div className="status-panel__body">{children}</div>}
      {actions}
    </section>
  );
}
