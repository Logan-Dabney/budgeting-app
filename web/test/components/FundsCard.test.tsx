import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { FundsCard } from '../../src/components/FundsCard.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

const nextYear = new Date().getFullYear() + 1;
const totals = { balance: 100, target: 0, monthly: 0, still_this_month: 0, spent_this_month: 0 };
// A fund whose groups have the due dates, so it shows "Next due".
const car = {
  id: 5,
  parent_id: null,
  name: 'Car',
  emoji: null,
  target_amount: null,
  due_date: null,
  repeat_months: 0,
  monthly_amount: null,
  starting_balance: 0,
  next_due: null,
  past_due: false,
  months_left: null,
  balance: 100,
  contributed: 100,
  spent: 0,
  spent_this_month: 0,
  transactions: 0,
  need: 0,
  funded: false,
  short: 0,
  monthly: 0,
  contributed_this_month: 0,
  still_this_month: 0,
  groups: [],
  total: { ...totals, next_due: `${nextYear}-04-15` },
};
const added = { kind: 'manual', id: 9, fund_id: 5, fund: 'Car', date: '2024-11-03', amount: 50, note: null };

// The Car fund's sheet, opened from the card.
async function openCar() {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/funds') return { month: '2026-12', funds: [car], totals };
    if (path === '/funds/5/activity') return [added];
    return {};
  });
  render(<FundsCard />);
  fireEvent.click(await screen.findByText('Car'));
}

// Issue #150, finding 8: one tap on × deleted the entry.
test('× asks first; only "Remove it" deletes the entry', async () => {
  await openCar();
  fireEvent.click(await screen.findByRole('button', { name: 'Remove this entry' }));
  expect(vi.mocked(api).mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false);
  expect(screen.getByText('Remove the +$50.00 entry from Nov 3, 2024?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove it' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/fund-contributions/9', { method: 'DELETE' }));
});

// Issue #150, finding 18.
test('"Next due" in another year shows the year', async () => {
  await openCar();
  expect((await screen.findByText('Next due')).nextElementSibling?.textContent).toBe(`Apr 15, ${nextYear}`);
});

test("Budget on another month says the funds are today's", async () => {
  vi.mocked(api).mockImplementation(async () => ({ month: '2026-12', funds: [car], totals }));
  const { rerender } = render(<FundsCard />);
  await screen.findByText('Car');
  expect(screen.queryByText(/^As of today/)).toBeNull();
  rerender(<FundsCard asOfToday />);
  screen.getByText(/^As of today/);
});
