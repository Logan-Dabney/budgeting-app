import type { ReactNode } from 'react';
import { AlertsBell } from './AlertsBell.tsx';

// The gear's outline, from the old Settings tab.
const GEAR =
  'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 00-2.2-1.3L14.4 2h-4l-.4 2.6a7.6 7.6 0 00-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 002.2 1.3l.4 2.6h4l.4-2.6a7.6 7.6 0 002.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z';

// A screen's title, with the alerts bell and the Settings gear on the right.
// `back` puts a link above the title, for a screen you reach from another one.
// `settings` is true on the Settings screen, where the gear shows as the current page.
export function Header({
  title,
  back,
  settings = false,
  children,
}: {
  title: ReactNode;
  back?: { href: string; label: string };
  settings?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      {back && (
        <a className="back-link" href={back.href}>
          <span aria-hidden="true">‹</span> {back.label}
        </a>
      )}
      <header className="header">
        <h1>{title}</h1>
        <div className="header-actions">
          {children}
          <AlertsBell />
          <a
            className={settings ? 'header-btn on' : 'header-btn'}
            href="#/settings"
            aria-label="Settings"
            aria-current={settings ? 'page' : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={GEAR} />
            </svg>
          </a>
        </div>
      </header>
    </>
  );
}
