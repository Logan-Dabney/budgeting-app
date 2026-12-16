import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import MonthEnd from '../../src/screens/MonthEnd.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async () => ({
    summary: { income: 3000, spent: 2000, rolled_over: 0 },
    leftover: 1000,
    suggestions: [{ type: 'goal', target_id: 1, label: 'Trip', amount: 300, reason: 'On its way' }],
  })),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockClear();
});

test('typing an amount on an unticked suggestion ticks it; clearing it does not', async () => {
  render(<MonthEnd params={new URLSearchParams()} navigate={() => {}} />);
  const amount = await screen.findByLabelText('Amount for Trip');
  const tick = screen.getByRole('checkbox', { name: /Trip/ });
  fireEvent.click(tick);
  expect(tick).toHaveProperty('checked', false);
  fireEvent.change(amount, { target: { value: '' } });
  expect(tick).toHaveProperty('checked', false);
  fireEvent.change(amount, { target: { value: '25O' } });
  expect(tick).toHaveProperty('checked', true);
  expect(amount).toHaveProperty('value', '25');
});

// Issue #150, finding 7: a failed Undo used to show nothing.
test('a failed Undo shows its error on the applied card', async () => {
  vi.mocked(api).mockImplementation(async (_path, options) => {
    if (options?.method === 'DELETE') throw new ApiError(500, 'Could not undo');
    return {
      summary: { income: 3000, spent: 2000, rolled_over: 0 },
      leftover: 1000,
      suggestions: [],
      applied: [{ id: 1, label: 'Trip', amount: 300 }],
    };
  });
  render(<MonthEnd params={new URLSearchParams()} navigate={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not undo');
  expect(vi.mocked(api)).toHaveBeenLastCalledWith(expect.stringMatching(/\/apply$/), { method: 'DELETE' });
});
