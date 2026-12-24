import type { CSSProperties } from 'react';
import { categoryColor } from '../utils/category-colors.ts';

// Each category's emoji, and the line drawing the Quiet theme shows instead (themes.css picks one),
// drawn like the tab bar's icons on a 24 by 24 grid.
const CATEGORY_ART: Record<string, [emoji: string, line: string]> = {
  income: ['💸', 'M3 6h18v12H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M6.5 12h.01M17.5 12h.01'],
  housing: ['🏠', 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6'],
  utilities: ['💡', 'M9 17v-1.5A6 6 0 1 1 15 15.5V17zM10 20.5h4'],
  groceries: ['🛒', 'M2.5 4H5l2.5 11h10l2-8H5.7M9 19.5h.01M16.5 19.5h.01'],
  'dining out': ['🍜', 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2 1.5-3 4-3 7v3h3'],
  transportation: ['🚗', 'M4 16v-4l2-6h12l2 6v4zM4 12h16M7.5 16v2.5M16.5 16v2.5'],
  shopping: ['🛍️', 'M5 8h14l1 12H4zM9 11V7a3 3 0 0 1 6 0v4'],
  health: ['🩺', 'M12 20C6 16 3 12.5 3 9a4.5 4.5 0 0 1 9-1a4.5 4.5 0 0 1 9 1c0 3.5-3 7-9 11z'],
  entertainment: ['🎬', 'M4 10h16v10H4zM4 10l-.5-3.5L19 3l.7 3.3zM9 5.3l2 3.2M14 4.2l2 3.2'],
  travel: ['✈️', 'M21 3L3 10l6 3 3 6zM21 3L9 13'],
  'bills & services': ['🧾', 'M5 3v18l2.5-1.5L10 21l2-1.5L14 21l2.5-1.5L19 21V3zM9 8h6M9 12h6'],
  uncategorized: ['❔', 'M8.5 9a3.5 3.5 0 1 1 5 3.2c-1 .5-1.5 1.2-1.5 2.3M12 18.5h.01'],
  transfers: ['🔁', 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4'],
  split: ['✂️', 'M12 21v-8L5 6M12 13l7-7M5 11V6h5M14 6h5v5'],
};

// A round icon for a category, tinted per category: its emoji, or the first letter of one you made.
export function CategoryIcon({ name, small }: { name?: string | null; small?: boolean }) {
  const key = (name || 'uncategorized').toLowerCase();
  const [emoji, line] = CATEGORY_ART[key] ?? [];
  const color = categoryColor(name);
  return (
    <span
      className={small ? 'cat-icon sm' : 'cat-icon'}
      style={{ '--tint': `var(--tint-${color})`, '--cat-bar': `var(--bar-${color})` } as CSSProperties}
      aria-hidden="true"
    >
      {line ? (
        <>
          <span className="cat-emoji">{emoji}</span>
          <svg className="cat-line-icon" viewBox="0 0 24 24">
            <path d={line} />
          </svg>
        </>
      ) : (
        (name || '?').trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}
