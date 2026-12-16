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
