import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SpendingBudgetsSheet } from '../../src/components/SpendingBudgetsSheet.tsx';

afterEach(cleanup);

const suggested = {
  loading: false,
  months: 3,
  categories: [
    { category_id: 1, name: 'Groceries', budget: 250, average: 180, suggested: 180 },
    { category_id: 2, name: 'Dining', budget: 0, average: 88, suggested: 90 },
  ],
};

test('typing an amount on an unticked row ticks it, so it is saved', async () => {
  const onSave = vi.fn(async () => {});
  render(<SpendingBudgetsSheet suggested={suggested} onClose={() => {}} onSave={onSave} />);
  const groceries = screen.getByRole('checkbox', { name: 'Groceries' });
  expect(groceries).toHaveProperty('checked', false); // it has a budget already
  fireEvent.change(screen.getByLabelText('Budget for Groceries'), { target: { value: '2OO' } });
  expect(groceries).toHaveProperty('checked', true);
  expect(screen.getByLabelText('Budget for Groceries')).toHaveProperty('value', '2');
  fireEvent.change(screen.getByLabelText('Budget for Groceries'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set 2 budgets' }));
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith([
      { category_id: 1, amount: 200 },
      { category_id: 2, amount: 90 },
    ]),
  );
});

test('clearing an unticked row leaves it unticked', () => {
  render(<SpendingBudgetsSheet suggested={suggested} onClose={() => {}} onSave={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Budget for Groceries'), { target: { value: '' } });
  expect(screen.getByRole('checkbox', { name: 'Groceries' })).toHaveProperty('checked', false);
});
