// The alerts list draws each kind's icon as an SVG; the budget alert's "◔" glyph was nearly invisible.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlertsBell } from '../../src/components/AlertsBell.tsx';
import { AlertIcon } from '../../src/components/AlertIcon.tsx';

const KINDS = [
  'budget',
  'large',
  'price',
  'lowbalance',
  'subscription',
  'refund',
  'paycheck',
  'digest',
  'report',
  'backup',
];

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string) =>
    path === '/alerts'
      ? {
          unread: 0,
          alerts: KINDS.map((kind, i) => ({
            id: i + 1,
            kind,
            title: `A ${kind} alert`,
            body: 'Made up.',
            url: null,
            read: 1,
            created_at: '2026-01-01 00:00:00',
          })),
        }
      : {},
  ),
}));

afterEach(cleanup);

test('every alert kind shows an SVG icon, not a text glyph', async () => {
  render(<AlertsBell />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open alerts' }));
  await screen.findByText('A budget alert');
  const icons = document.querySelectorAll('.alert-icon');
  expect(icons).toHaveLength(KINDS.length);
  for (const icon of icons) {
    expect(icon.querySelector('svg path')?.getAttribute('d')).toBeTruthy();
    expect(icon.textContent).toBe('');
  }
});

test('no alert kind falls back to the near-invisible dot', async () => {
  const dot = render(<AlertIcon shape="dot" />)
    .container.querySelector('path')
    ?.getAttribute('d');
  cleanup();
  render(<AlertsBell />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open alerts' }));
  await screen.findByText('A budget alert');
  expect(dot).toBeTruthy();
  const bad = [...document.querySelectorAll('.alert-icon')]
    .filter((icon) => icon.querySelector('svg path')?.getAttribute('d') === dot)
    .map((icon) => icon.className);
  expect(bad).toEqual([]);
});
