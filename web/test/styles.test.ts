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
