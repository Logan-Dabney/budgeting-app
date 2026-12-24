import { useState } from 'react';
import { THEMES } from '../constants.ts';
import type { ThemeId } from '../constants.ts';
import { store } from '../utils/storage.ts';

const THEME_KEY = 'budget.theme';

/** The theme picked on this phone. Original when none was, or when this version doesn't have it. */
const savedTheme = () => THEMES.find((t) => t.id === store.get(THEME_KEY)) ?? THEMES[0];

function applyTheme(theme: (typeof THEMES)[number]) {
  document.documentElement.dataset.theme = theme.id;
  for (const mode of ['light', 'dark'] as const)
    document.querySelector(`meta[name="theme-color"][media*="${mode}"]`)?.setAttribute('content', theme.bar[mode]);
}

/** Puts the saved theme on the page. main.tsx calls it before the first draw. */
export const applySavedTheme = () => applyTheme(savedTheme());

/** The theme on this phone, and a function that changes it right away. */
export function useTheme() {
  const [theme, setTheme] = useState<ThemeId>(() => savedTheme().id);
  const pickTheme = (id: ThemeId) => {
    store.set(THEME_KEY, id);
    // Straight from the tap, so it still works until the app closes when the phone can't save it.
    applyTheme(THEMES.find((t) => t.id === id) ?? THEMES[0]);
    setTheme(id);
  };
  return { theme, pickTheme };
}
