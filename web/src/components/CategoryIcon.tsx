import type { CSSProperties } from 'react';

// A round emoji bubble for a category, tinted per category.
const CATEGORY_STYLE: Record<string, [string, string]> = {
  income: ['💸', '#dcf5ea'],
  housing: ['🏠', '#e7e1ff'],
  utilities: ['💡', '#fff3c9'],
  groceries: ['🛒', '#dcf5ea'],
  'dining out': ['🍜', '#ffe6d6'],
  transportation: ['🚗', '#ddeeff'],
  shopping: ['🛍️', '#ffe1ee'],
  health: ['🩺', '#ffe4ea'],
  entertainment: ['🎬', '#efe3ff'],
  travel: ['✈️', '#ddf4ff'],
  'bills & services': ['🧾', '#eeebfb'],
  uncategorized: ['❔', '#eeebfb'],
  transfers: ['🔁', '#eeebfb'],
  split: ['✂️', '#fff3c9'],
};
const FALLBACK_TINTS = ['#e7e1ff', '#ffe6d6', '#dcf5ea', '#ddeeff', '#fff3c9', '#ffe1ee'];

export function CategoryIcon({ name, small }: { name?: string | null; small?: boolean }) {
  const key = (name || 'uncategorized').toLowerCase();
  let [emoji, tint] = CATEGORY_STYLE[key] ?? [];
  if (!emoji) {
    emoji = (name || '?').trim().charAt(0).toUpperCase();
    tint = FALLBACK_TINTS[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % FALLBACK_TINTS.length];
  }
  return (
    <span className={small ? 'cat-icon sm' : 'cat-icon'} style={{ '--tint': tint } as CSSProperties} aria-hidden="true">
      {emoji}
    </span>
  );
}
