// Colour pairs in styles.css that must pass WCAG AA.
import { expect, test } from 'vitest';
import css from '../src/styles.css?raw';

// Each rule's selector and body, e.g. ['.chip', 'border: 0; background: ...'].
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const);

test('purple text on --accent-soft uses --accent-on-soft (--accent is 4.3:1 there)', () => {
  const onSoft = rules.filter(([, body]) => /background(-color)?:\s*var\(--accent-soft\)/.test(body));
  expect(onSoft.length).toBeGreaterThan(0);
  const failing = onSoft.filter(([, body]) => /(^|[\s;])color:\s*var\(--accent\)/.test(body)).map(([sel]) => sel);
  expect(failing).toEqual([]);
});

// WCAG relative luminance and contrast of two #rrggbb colours.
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
