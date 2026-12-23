// Naming who owes you for a charge: a part with their name comes out of yours.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { OwedEditor, partsWithShares } from '../../src/components/OwedEditor.tsx';
import type { SplitPart } from '../../src/types/splits.ts';

let failing = '';
const calls: { path: string; method?: string; body?: unknown }[] = [];
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (failing && path.endsWith(failing)) throw new Error('No connection');
    return { splits: [] };
  }),
}));
afterEach(() => {
  cleanup();
  calls.length = 0;
  failing = '';
});

const categories = [
  { id: 1, name: 'Dining Out', kind: 'expense' },
  { id: 2, name: 'Groceries', kind: 'expense' },
  { id: 3, name: 'Transfers', kind: 'transfer' },
] as never;
const own = { category_id: 1, note: null, tax_tag: null, fund_id: null };
const part = (fields: Partial<SplitPart>): SplitPart => ({
  id: 1,
  category: 'Dining Out',
  amount: 0,
  fund: null,
  owed_by: null,
  owed_closed_on: null,
  paid_back: 0,
  counted: 0,
  ...own,
  ...fields,
});

const show = (fields: object, onSaved = vi.fn(), picks: object = {}) => {
  const txn = {
    transaction_id: 't1',
    amount: 120,
    category_id: 1 as number | null,
    fund_id: null as number | null,
    ...fields,
  };
  render(
    <OwedEditor
      txn={txn}
      picked={{ category_id: txn.category_id, fund_id: txn.fund_id, ...picks }}
      categories={categories}
      onCancel={() => {}}
      onSaved={onSaved}
    />,
  );
  return onSaved;
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = async (onSaved: ReturnType<typeof vi.fn>) => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
};

test('a name and an amount: your share is the rest, and the fund goes on both parts', async () => {
  const onSaved = show({ fund_id: 5 });
  expect(screen.getByRole('status').textContent).toBe('Enter who owes you');
  type('Name of person 1', 'Sam ');
  type('What person 1 owes you', '90');
  expect(screen.getByRole('status').textContent).toBe('Your share: $30.00');
  await save(onSaved);
  expect(calls).toEqual([
    {
      path: '/transactions/t1/splits',
      method: 'PUT',
      body: {
        splits: [
          { ...own, amount: 30, fund_id: 5 },
          { ...own, amount: 90, fund_id: 5, owed_by: 'Sam' },
        ],
      },
    },
  ]);
  expect(onSaved.mock.calls[0][0]).toEqual({ message: 'Sam owes you $90.00.', now: [] });
});

test('Half, All of it, and the rest for a second person', () => {
  show({ amount: 45.01 });
  type('Name of person 1', 'Sam');
  fireEvent.click(screen.getByRole('button', { name: 'All of it' }));
  expect(screen.getByRole('status').textContent).toBe('Your share: $0.00');
  fireEvent.click(screen.getByRole('button', { name: 'Half' }));
  expect(screen.getByLabelText('What person 1 owes you')).toHaveProperty('value', '22.51');
  fireEvent.click(screen.getByRole('button', { name: 'Add another person' }));
  type('Name of person 2', 'Lee');
  fireEvent.click(screen.getAllByRole('button', { name: 'The rest' })[1]);
  expect(screen.getByLabelText('What person 2 owes you')).toHaveProperty('value', '22.50');
  type('What person 2 owes you', '30');
  expect(screen.getByRole('status').textContent).toBe("That's more than the $45.01 charge");
});

test('a charge that is not spending gets a category first', async () => {
  const onSaved = show({ category_id: 3 });
  expect(screen.getByRole('status').textContent).toBe('Pick a category');
  type('What was the charge for?', '2');
  type('Name of person 1', 'Sam');
  fireEvent.click(screen.getByRole('button', { name: 'All of it' }));
  await save(onSaved);
  expect(calls.map((c) => [c.method, c.body])).toEqual([
    ['PUT', { splits: [{ ...own, category_id: 2, amount: 120, owed_by: 'Sam' }] }],
    ['PATCH', { category_id: 2 }],
  ]);
  expect(onSaved.mock.calls[0][0].category_id).toBe(2);
});

test('taking the only person off makes it an ordinary charge again, and names the part that goes', async () => {
  const onSaved = show({ splits: [part({ amount: 30 }), part({ id: 2, amount: 90, owed_by: 'Sam' })] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove person 1' }));
  await save(onSaved);
  expect(calls.map((c) => c.body)).toEqual([{ splits: [], removed_owed: [2] }]);
});

test("someone who paid some of it can't be taken off, or owe less than that", () => {
  show({ splits: [part({ amount: 30 }), part({ id: 2, amount: 90, owed_by: 'Sam', paid_back: 40 })] });
  expect(screen.queryByRole('button', { name: 'Remove person 1' })).toBeNull();
  type('What person 1 owes you', '39');
  expect(screen.getByRole('status').textContent).toBe('Sam already paid back $40.00');
});

test('each share comes out of your part in the same category', () => {
  const groceries = { ...own, category_id: 2, id: 1, amount: 60, note: 'food', fund_id: 7 };
  const dining = { ...own, id: 2, amount: 40, note: 'wine' };
  const sam = { name: 'Sam', cents: 6000, category_id: 2 };
  expect(partsWithShares([groceries, dining], [sam])).toEqual([
    { ...own, category_id: 2, fund_id: 7, amount: 60, owed_by: 'Sam' },
    dining,
  ]);
  // Sam owes less: your part comes back, and Sam's keeps its id.
  const owed = { ...groceries, id: 9, note: null, owed_by: 'Sam' };
  expect(partsWithShares([owed, dining], [{ ...sam, id: 9, cents: 2050 }])).toEqual([
    { ...own, category_id: 2, fund_id: 7, amount: 39.5, owed_by: null },
    { ...owed, amount: 20.5 },
    dining,
  ]);
  // Two parts of yours in one category: the amounts still add up.
  const twice = partsWithShares([{ ...dining, id: 3, amount: 10 }, dining], [{ ...sam, category_id: 1, cents: 4500 }]);
  expect(twice.map((p) => p.amount)).toEqual([5, 45]);
});

test('nothing left for a second person: no $0.00, and it says why', () => {
  show({});
  type('Name of person 1', 'Sam');
  fireEvent.click(screen.getByRole('button', { name: 'All of it' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add another person' }));
  type('Name of person 2', 'Jo');
  expect(screen.getByRole('status').textContent).toBe('Nothing is left for Jo: lower another amount');
  for (const half of screen.getAllByRole('button', { name: 'Half' }).slice(1))
    expect(half).toHaveProperty('disabled', true);
});

test('a category and fund picked in the sheet but not saved go with it; a failure after that is said', async () => {
  failing = '/fund';
  const onSaved = show({ category_id: 3 }, undefined, { category_id: 2, fund_id: 5 });
  type('Name of person 1', 'Sam');
  fireEvent.click(screen.getByRole('button', { name: 'All of it' }));
  await save(onSaved);
  expect(calls[0].body).toEqual({ splits: [{ ...own, category_id: 2, fund_id: 5, amount: 120, owed_by: 'Sam' }] });
  expect(onSaved.mock.calls[0][0]).toEqual({
    message: "Sam owes you $120.00. The rest didn't save: No connection",
    now: [],
    category_id: 2,
  });
});

test("moving a person's part to another category keeps its id, note and fund", () => {
  const groceries = { ...own, category_id: 2, id: 1, amount: 60 };
  const dining = { ...own, id: 2, amount: 20 };
  const sam = { ...own, id: 3, amount: 20, note: 'cake', fund_id: 7, owed_by: 'Sam' };
  expect(partsWithShares([groceries, dining, sam], [{ id: 3, name: 'Sam', cents: 2000, category_id: 2 }])).toEqual([
    { ...groceries, amount: 40 },
    { ...sam, category_id: 2 },
    { ...dining, amount: 40 },
  ]);
});
