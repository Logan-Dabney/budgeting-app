import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { api } from '../../src/api/client.ts';
import { EditBudget } from '../../src/screens/Budget.tsx';
import { shiftMonth, thisMonth } from '../../src/utils/dates.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async () => ({})),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockClear();
});

const groceries: ComponentProps<typeof EditBudget>['category'] = {
  id: 7,
  name: 'Groceries',
  kind: 'expense',
  budget: 250,
  available: 250,
  spent: 0,
  remaining: 250,
  from_funds: 0,
  rollover_since: null,
};

// The category sheet for `month`, with 300 typed in and saved; what it sent.
async function saveIn(month: string, { untick = false } = {}) {
  const onSaved = vi.fn();
  render(<EditBudget month={month} category={groceries} onClose={() => {}} onSaved={onSaved} onShow={() => {}} />);
  if (untick) fireEvent.click(screen.getByLabelText(/^Use from/));
  fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '300' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  return vi.mocked(api).mock.calls;
}

test('this month: the every-month box is ticked, and saves from this month on', async () => {
  const month = thisMonth();
  expect(await saveIn(month)).toEqual([
    [`/budgets/${month}`, { method: 'PUT', body: { budgets: [{ category_id: 7, amount: 300 }] } }],
  ]);
});

test('this month, with the box unticked: saves this month only', async () => {
  const month = thisMonth();
  expect(await saveIn(month, { untick: true })).toEqual([
    [`/budgets/${month}/7`, { method: 'PUT', body: { amount: 300 } }],
  ]);
});

// PR #154 review: a later month offered the box too, and its every-month budget left months out of
// reach of a later change from this month.
test.each([
  ['an earlier month', -1],
  ['a later month', 2],
])('%s: no every-month box, and saves that month only', async (_, delta) => {
  const month = shiftMonth(thisMonth(), delta);
  render(<EditBudget month={month} category={groceries} onClose={() => {}} onSaved={() => {}} onShow={() => {}} />);
  expect(screen.queryByLabelText(/^Use from/)).toBeNull();
  cleanup();
  expect(await saveIn(month)).toEqual([[`/budgets/${month}/7`, { method: 'PUT', body: { amount: 300 } }]]);
});

test("a mistyped amount ('4.5.0') can't be saved; letters aren't typed at all", () => {
  render(
    <EditBudget month={thisMonth()} category={groceries} onClose={() => {}} onSaved={() => {}} onShow={() => {}} />,
  );
  const amount = screen.getByLabelText('Monthly budget');
  fireEvent.change(amount, { target: { value: '4.5.0' } });
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  expect(screen.getByText('Enter an amount like 450 or 12.50.')).toBeTruthy();
  fireEvent.change(amount, { target: { value: '45O' } });
  expect(amount).toHaveProperty('value', '45');
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
});
