import type { ReactNode } from 'react';

/** A tab whose screen is not built yet, said plainly; it never shows made-up data. */
export function PlaceholderScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="placeholder" aria-labelledby="placeholder-title">
      <h1 className="placeholder__title" id="placeholder-title">
        {title}
      </h1>
      <p className="placeholder__badge">Coming later</p>
      <p className="placeholder__body">{children}</p>
    </section>
  );
}
