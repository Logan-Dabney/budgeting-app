import { THEMES } from '../constants.ts';
import { useTheme } from '../hooks/useTheme.ts';

// The looks to choose from, each with a small sample drawn in its own colors. A tap changes the app at once.
export function ThemePicker() {
  const { theme, pickTheme } = useTheme();
  return (
    <fieldset className="card theme-picker">
      <legend className="sr-only">Theme</legend>
      {THEMES.map((t) => (
        <label key={t.id} className="theme-choice">
          <span className="theme-sample" data-theme={t.id} aria-hidden="true">
            <span className="theme-sample-hero">$42</span>
            <span className="theme-sample-bar" />
          </span>
          <span className="theme-text">
            <strong>{t.label}</strong>
            <span className="muted small">{t.note}</span>
          </span>
          <input type="radio" name="theme" checked={theme === t.id} onChange={() => pickTheme(t.id)} />
        </label>
      ))}
      <p className="muted small">Only on this phone. Light or dark follows the phone's own setting.</p>
    </fieldset>
  );
}
