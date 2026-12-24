import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

// A card whose body folds away. Tap the title to open or close it; the choice
// is remembered on this phone. `action` (like an Add button) stays tappable in
// the header, and `summary` shows next to the title, handy when it's closed. `forceOpen` opens
// it whatever was remembered (a section that holds something already set); you can still close it.
// `keepMounted` only hides the body when closed, so form fields in it stay part of their form.
// `show` opens it and scrolls to it, for a link that leads to this card.
export function Section({
  id,
  title,
  summary,
  action,
  defaultOpen = true,
  forceOpen = false,
  keepMounted = false,
  show = false,
  className = '',
  children,
}: {
  id: string;
  title: ReactNode;
  summary?: ReactNode;
  action?: ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  keepMounted?: boolean;
  show?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const key = `budget.open.${id}`;
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(() => {
    if (forceOpen || show) return true;
    try {
      const saved = localStorage.getItem(key);
      return saved == null ? defaultOpen : saved === '1';
    } catch {
      return defaultOpen;
    }
  });
  useEffect(() => {
    if (!show) return;
    setOpen(true);
    box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [show]);
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !o;
    });
  };
  const bodyId = `section-${id}`;
  return (
    <section ref={box} className={`card fold${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <div className="fold-head">
        <h2 className="fold-h">
          <button type="button" className="fold-toggle" onClick={toggle} aria-expanded={open} aria-controls={bodyId}>
            <span className="fold-title">{title}</span>
            {summary != null && summary !== '' && <span className="fold-summary">{summary}</span>}
            <svg
              className="fold-chevron"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </h2>
        {action}
      </div>
      {(open || keepMounted) && (
        <div id={bodyId} className="fold-body" hidden={!open}>
          {children}
        </div>
      )}
    </section>
  );
}
