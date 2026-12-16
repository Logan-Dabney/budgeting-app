// The split editor (issue #152, finding 14): it says what still stops Save split instead of a
// green tick, and a category can't be picked for two parts. Remove the split hands back the
// parts it had, so Activity can offer Undo.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SplitEditor } from '../../src/components/SplitEditor.tsx';

const calls: { path: string; body?: unknown }[] = [];
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { body?: unknown }) => {
    calls.push({ path, body: options?.body });
    return {};
  }),
}));
afterEach(() => {
  cleanup();
  calls.length = 0;
});

const categories = [
  { id: 1, name: 'Groceries', kind: 'expense' },
  { id: 2, name: 'Shopping', kind: 'expense' },
] as never;
const base = { transaction_id: 't1', amount: 50, category_id: 1, fund_id: null };

test('a new split names what is missing, and only shows the tick when it can be saved', () => {
  render(
    <SplitEditor
      txn={base}
      categories={categories}
      funds={null}
      onCancel={() => {}}
      onSaved={() => {}}
      onRemoved={() => {}}
    />,
  );
  expect(screen.getByRole('status').textContent).toBe('Pick a category for part 2');
  expect(screen.getByText('Save split').closest('button')!.disabled).toBe(true);

  fireEvent.change(screen.getByLabelText('Category for part 2'), { target: { value: '2' } });
  expect(screen.getByRole('status').textContent).toBe('Part 2 needs an amount');
  fireEvent.change(screen.getByLabelText('Amount for part 2'), { target: { value: '20' } });
  expect(screen.getByRole('status').textContent).toBe('All assigned ✓');
  expect(screen.getByText('Save split').closest('button')!.disabled).toBe(false);
});

test("a category another part has can't be picked again", () => {
  render(
    <SplitEditor
      txn={base}
      categories={categories}
      funds={null}
      onCancel={() => {}}
      onSaved={() => {}}
      onRemoved={() => {}}
    />,
  );
  const second = screen.getByLabelText('Category for part 2') as HTMLSelectElement;
  const groceries = [...second.options].find((o) => o.textContent === 'Groceries')!;
  expect(groceries.disabled).toBe(true);
});

test('Remove the split hands back the parts it had', async () => {
  const splits = [
    { id: 1, category_id: 1, category: 'Groceries', amount: 30, note: null, tax_tag: null, fund_id: null, fund: null },
    {
      id: 2,
      category_id: 2,
      category: 'Shopping',
      amount: 20,
      note: 'socks',
      tax_tag: null,
      fund_id: null,
      fund: null,
    },
  ];
  const onRemoved = vi.fn();
  const onSaved = vi.fn();
  render(
    <SplitEditor
      txn={{ ...base, splits }}
      categories={categories}
      funds={null}
      onCancel={() => {}}
      onSaved={onSaved}
      onRemoved={onRemoved}
    />,
  );
  fireEvent.click(screen.getByText('Remove the split'));
  await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(splits));
  expect(onSaved).not.toHaveBeenCalled();
  expect(calls).toEqual([{ path: '/transactions/t1/splits', body: { splits: [] } }]);
});

test('an older split with one category on two parts says which part to change', () => {
  const parts = [
    { id: 1, category_id: 1, category: 'Groceries', amount: 30, note: null, tax_tag: null, fund_id: null, fund: null },
    { id: 2, category_id: 1, category: 'Groceries', amount: 20, note: null, tax_tag: null, fund_id: null, fund: null },
  ];
  render(
    <SplitEditor
      txn={{ ...base, splits: parts } as never}
      categories={categories}
      funds={null}
      onCancel={() => {}}
      onSaved={() => {}}
      onRemoved={() => {}}
    />,
  );
  expect(screen.getByRole('status').textContent).toBe('Part 2 has the same category as part 1: pick another');
  fireEvent.change(screen.getByLabelText('Category for part 2'), { target: { value: '2' } });
  expect(screen.getByRole('status').textContent).toBe('All assigned ✓');
});
