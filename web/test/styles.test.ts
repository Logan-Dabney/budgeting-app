// Color pairs in styles.css that must pass WCAG AA.
import { expect, test } from 'vitest';
import css from '../src/styles.css?raw';
import themesCss from '../src/themes.css?raw';
import { THEMES } from '../src/constants.ts';

// Each rule's selector and body, e.g. ['.chip', 'border: 0; background: ...'].
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const);

test('purple text on --accent-soft uses --accent-on-soft (--accent is 4.3:1 there)', () => {
  const onSoft = rules.filter(([, body]) => /background(-color)?:\s*var\(--accent-soft\)/.test(body));
  expect(onSoft.length).toBeGreaterThan(0);
  const failing = onSoft.filter(([, body]) => /(^|[\s;])color:\s*var\(--accent\)/.test(body)).map(([sel]) => sel);
  expect(failing).toEqual([]);
});

// WCAG relative luminance and contrast of two #rrggbb colors.
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// A custom property's value in the light-mode :root block.
const light = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1] ?? '';

test('light --fund-amber passes as text on white (4.5) and as a calendar dot (3)', () => {
  const amber = light('--fund-amber');
  expect(amber).not.toBe('');
  expect(contrast(amber, light('--surface'))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(amber, light('--surface-2'))).toBeGreaterThanOrEqual(3);
  expect(contrast(amber, light('--neg-soft'))).toBeGreaterThanOrEqual(3);
});

// Issue #149, finding 24: one scale each for text sizes and corners.
test('text sizes and corners come from the tokens, not px values', () => {
  const raw = rules.flatMap(([selector, body]) =>
    [...body.matchAll(/(?:^|[\s;])((?:font-size|border-radius|font):[^;]*\dpx[^;]*)/g)].map(
      (m) => `${selector}: ${m[1]}`,
    ),
  );
  // Two shapes too small for the scale: a chart bar's top and a legend swatch.
  expect(raw).toHaveLength(2);
  expect(raw.join('\n')).toMatch(/mini-bar.*10px 10px 4px 4px/);
  expect(raw.join('\n')).toMatch(/border-radius: 2px/);
});

test('every --fs- and --r- token used is defined', () => {
  const used = new Set([...css.matchAll(/var\((--(?:fs|r)-[a-z-]+)\)/g)].map((m) => m[1]));
  expect([...used].filter((name) => !css.includes(`${name}: `))).toEqual([]);
});

// ---- Themes ----
// A theme's tokens as the page gets them: its light block, with its dark block on top for dark.
type Tokens = Record<string, string>;
const tokensIn = (body = ''): Tokens =>
  Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
function blocks(source: string, selector: string) {
  const found = [...source.matchAll(/([^{}]+)\{([^{}]*--bg:[^{}]*)\}/g)].filter((m) => m[1].includes(selector));
  return { light: tokensIn(found[0]?.[2]), dark: tokensIn(found[1]?.[2]) };
}
const original = blocks(css, "[data-theme='original']");
const themes = THEMES.map((t) => {
  const { light, dark } = t.id === 'original' ? original : blocks(themesCss, `[data-theme='${t.id}']`);
  return { ...t, light, dark, modes: { light, dark: { ...light, ...dark } } };
});
const isColor = (value: string) => /#[0-9a-f]{3,8}\b|rgb|gradient|%23|var\(--|^none$/i.test(value);

test('every theme sets every color and weight token Original has, for light and dark', () => {
  const needed = Object.keys(original.light).filter((k) => isColor(original.light[k]) || k.startsWith('--fw-'));
  expect(needed.length).toBeGreaterThan(50);
  for (const t of themes) {
    expect({ [t.id]: needed.filter((k) => !(k in t.light)) }).toEqual({ [t.id]: [] });
    // One that Original changes for dark must change here too, or point at a token that does.
    const same = Object.keys(original.dark).filter((k) => !(k in t.dark) && !/var\(--|^none$/.test(t.light[k] ?? ''));
    expect({ [t.id]: same }).toEqual({ [t.id]: [] });
  }
});

const PAIRS: [text: string, on: string, least: number][] = [
  ['--text', '--bg', 4.5],
  ['--text', '--surface', 4.5],
  ['--text', '--surface-2', 4.5],
  ['--text', '--warn-bg', 4.5],
  ['--text', '--note-bg', 4.5],
  ['--muted', '--bg', 4.5],
  ['--muted', '--surface', 4.5],
  ['--muted', '--surface-2', 4.5],
  ['--accent', '--surface', 4.5],
  ['--accent-on-soft', '--accent-soft', 4.5],
  ['--accent-text', '--accent-fill', 4.5],
  ['--pos', '--surface', 4.5],
  ['--pos', '--pos-soft', 4.5],
  ['--neg', '--surface', 4.5],
  ['--neg', '--neg-soft', 4.5],
  ['--fund-amber', '--surface', 4.5],
  ['--bar', '--surface', 3],
];
test.each(themes.flatMap((t) => (['light', 'dark'] as const).map((mode) => [t.id, mode, t.modes[mode]] as const)))(
  '%s, %s: text and bars stand out from what is behind them',
  (_id, _mode, tokens) => {
    const value = (name: string): string => {
      const v = tokens[name] ?? '';
      const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v)?.[1];
      return ref ? value(ref) : v;
    };
    const failing = PAIRS.filter(([a, b, least]) => !(contrast(value(a), value(b)) >= least));
    expect(failing.map(([a, b]) => `${a} ${value(a)} on ${b} ${value(b)}`)).toEqual([]);
  },
);

test("each theme's status bar color is its page background", () => {
  for (const t of themes) expect(t.bar).toEqual({ light: t.modes.light['--bg'], dark: t.modes.dark['--bg'] });
});

test("each category's bar stands out from its track", () => {
  for (const { id, modes } of themes)
    for (const tokens of [modes.light, modes.dark]) {
      const bars = Object.keys(tokens).filter((k) => k.startsWith('--bar-'));
      const faint = bars.filter((k) => contrast(tokens[k], tokens['--surface-2']) < 3);
      expect({ [id]: faint }).toEqual({ [id]: [] });
    }
});

test('font weights come from the tokens', () => {
  expect([...(css + themesCss).matchAll(/font-weight:\s*\d+/g)].map((m) => m[0])).toEqual([]);
});
