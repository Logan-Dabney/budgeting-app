// Selecting several transactions in Activity and changing them together, with Undo.
import { useState } from 'react';
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let fails = false;
let undoFails = false;
let rows: Record<string, unknown>[] = [];

const txn = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  transaction_id: id,
  date: '2026-12-01',
  name,
  merchant_name: name,
  account_name: 'Card',
  amount: 25,
  pending: 0,
  category: 'Shopping',
  category_id: 2,
  category_source: 'plaid',
  fund: null,
  fund_id: null,
  fund_source: null,
  tax_tag: null,
  tax_tag_set: null,
  tax_tag_source: null,
  receipt_count: 0,
  splits: [],
  note: null,
  display_name: null,
  hidden: 0,
  ...extra,
});
const part = { category_id: 2, category: 'Shopping', note: null, tax_tag: null, fund_id: null, fund: null };
let before: Record<string, unknown>[] = [
  { transaction_id: 't1', category_id: null, fund_id: 'auto' },
  { transaction_id: 't2', category_id: 3, fund_id: 5 },
];

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) return rows;
    if (path === '/transactions') {
      if (fails) throw new Error('No connection');
      return { changed: 2, kept: 1, missing: 0, before };
    }
    if (path === '/transactions/restore' && undoFails) throw new Error('No connection');
    if (path === '/categories')
      return [
        { id: 2, name: 'Shopping', kind: 'expense' },
        { id: 3, name: 'Groceries', kind: 'expense' },
      ];
    if (path === '/funds') return { funds: [{ id: 5, name: 'Car upkeep', emoji: '🚗', groups: [] }] };
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  fails = false;
  undoFails = false;
});

// Activity with an address that really changes, as in the app.
function Screen({ query }: { query: string }) {
  const [params, setParams] = useState(new URLSearchParams(query));
  return (
    <Activity
      params={params}
      navigate={(_tab, next) => setParams(new URLSearchParams(next as Record<string, string>))}
    />
  );
}

async function startSelecting() {
  rows = [
    txn('t1', 'Amazon'),
    txn('t2', 'Kroger', {
      amount: 10.5,
      category_id: 3,
      category_source: 'user',
      fund_id: 5,
      fund_source: 'user',
    }),
    txn('t3', 'Target', {
      splits: [
        { ...part, id: 1, amount: 15, counted: 15 },
        { ...part, id: 2, amount: 10, counted: 10 },
      ],
    }),
  ];
  render(<Screen query="month=2026-12" />);
  await screen.findByText('Amazon');
  fireEvent.click(screen.getByLabelText('More Activity options'));
  fireEvent.click(screen.getByText('Select several'));
}
const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) });
const bulkCalls = () => calls.filter((c) => c.path === '/transactions');

test('picks rows, changes them with one Save, and Undo sends back how they were', async () => {
  await startSelecting();
  expect((screen.getByText('Change') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(row('Amazon'));
  fireEvent.click(row('Kroger'));
  expect(row('Amazon').getAttribute('aria-checked')).toBe('true');
  expect(screen.getByText('2 selected')).toBeTruthy();
  expect(screen.getByText('$35.50')).toBeTruthy();

  fireEvent.click(screen.getByText('Change'));
  const sheet = within(screen.getByRole('dialog'));
  expect((sheet.getByText('Change 2') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(sheet.getByLabelText('Category'), { target: { value: '3' } });
  fireEvent.change(sheet.getByLabelText('Paid from a sinking fund'), { target: { value: '' } });
  fireEvent.click(sheet.getByText('Change 2'));
  await screen.findByText('Changed 2 transactions. 1 split or owed one kept its category and fund.');
  expect(bulkCalls()).toEqual([
    { path: '/transactions', method: 'PATCH', body: { ids: ['t1', 't2'], category_id: 3, fund_id: null } },
  ]);
  // Back to the plain list.
  expect(screen.queryByRole('checkbox')).toBeNull();

  fireEvent.click(screen.getByText('Undo'));
  await screen.findByText('Put back as they were.');
  expect(calls.find((c) => c.path === '/transactions/restore')?.body).toEqual({ transactions: before });
});

test('select all, select none, and Cancel', async () => {
  await startSelecting();
  fireEvent.click(screen.getByText('Select all 3'));
  expect(screen.getByText('3 selected')).toBeTruthy();
  fireEvent.click(screen.getByText('Select none'));
  expect(screen.getByText('0 selected')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  expect(screen.queryByText('0 selected')).toBeNull();
  fireEvent.click(screen.getByText('Amazon'));
  expect(screen.getByRole('dialog', { name: 'Amazon' })).toBeTruthy();
});

test('searching for something else clears what was picked', async () => {
  await startSelecting();
  fireEvent.click(row('Amazon'));
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'kro' } });
  expect(screen.getByText('0 selected')).toBeTruthy();
  expect(screen.getByText('Select all 1')).toBeTruthy();
  // And it stays cleared when the search does.
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: '' } });
  expect(screen.getByText('0 selected')).toBeTruthy();
});

const changeTwo = async () => {
  fireEvent.click(row('Amazon'));
  fireEvent.click(row('Kroger'));
  fireEvent.click(screen.getByText('Change'));
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '' } });
  fireEvent.click(screen.getByText('Change 2'));
};

test('Undo puts back what the list showed, even when a Save went through twice', async () => {
  await startSelecting();
  const first = before;
  // The first answer got lost, so the server's own "before" is already the change.
  before = first.map((b) => ({ ...b, category_id: 3, fund_id: null }));
  try {
    await changeTwo();
    fireEvent.click(await screen.findByText('Undo'));
    await screen.findByText('Put back as they were.');
    expect(calls.find((c) => c.path === '/transactions/restore')?.body).toEqual({ transactions: first });
  } finally {
    before = first;
  }
});

test('an Undo that fails can be tried again', async () => {
  await startSelecting();
  await changeTwo();
  undoFails = true;
  fireEvent.click(await screen.findByText('Undo'));
  await screen.findByText(/Couldn't undo: No connection/);
  undoFails = false;
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByText('Put back as they were.');
});

test('the total reads like the rows: money in with a plus, and only the part in the category', async () => {
  rows = [
    txn('t1', 'Refund', { amount: -600 }),
    txn('t2', 'Target', {
      amount: 330,
      category_amount: 100,
      splits: [
        { ...part, id: 1, amount: 100, counted: 100 },
        { ...part, id: 2, category_id: 3, category: 'Groceries', amount: 230, counted: 230 },
      ],
    }),
  ];
  render(<Screen query="month=2026-12&category_id=2&select=1" />);
  fireEvent.click(await screen.findByRole('checkbox', { name: /Target/ }));
  const bar = within(screen.getByRole('group', { name: 'Selected transactions' }));
  expect(bar.getByText('$100.00')).toBeTruthy();
  fireEvent.click(row('Refund'));
  expect(bar.getByText('+$500.00')).toBeTruthy();
});

test('leaving Select with the sheet open closes it for next time', async () => {
  rows = [txn('t1', 'Amazon')];
  const address = (query: string) => <Activity params={new URLSearchParams(query)} navigate={vi.fn()} />;
  const { rerender } = render(address('month=2026-12&select=1'));
  fireEvent.click(await screen.findByRole('checkbox', { name: /Amazon/ }));
  fireEvent.click(screen.getByText('Change'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  rerender(address('month=2026-12'));
  rerender(address('month=2026-12&select=1'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('only split ones picked: the category and fund are not offered', async () => {
  await startSelecting();
  fireEvent.click(row('Target'));
  fireEvent.click(screen.getByText('Change'));
  const sheet = within(screen.getByRole('dialog'));
  expect(sheet.getByText(/keep their category and fund/)).toBeTruthy();
  expect(sheet.queryByLabelText('Category')).toBeNull();
  expect(sheet.getByLabelText('Tax tag')).toBeTruthy();
});

test('a Save that fails keeps the sheet, the picks and says why', async () => {
  await startSelecting();
  fails = true;
  fireEvent.click(row('Amazon'));
  fireEvent.click(screen.getByText('Change'));
  fireEvent.change(screen.getByLabelText('Hide'), { target: { value: 'hide' } });
  fireEvent.click(screen.getByText('Change 1'));
  expect(await screen.findByText(/No connection/)).toBeTruthy();
  await waitFor(() => expect((screen.getByText('Change 1') as HTMLButtonElement).disabled).toBe(false));
  expect(bulkCalls()[0].body).toEqual({ ids: ['t1'], hidden: true });
  expect(screen.getByText('1 selected')).toBeTruthy();
});
