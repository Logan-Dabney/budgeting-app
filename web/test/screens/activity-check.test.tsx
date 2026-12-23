// The categories the app picked, to check: the card on Activity, the list, its ✓ and Undo.
import { useState } from 'react';
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';
import { monthBounds, shiftMonth, thisMonth } from '../../src/utils/dates.ts';

const NOW = thisMonth();
const LAST = shiftMonth(NOW, -1);
const calls: { path: string; method?: string; body?: unknown }[] = [];
let fails = false;

const txn = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  transaction_id: id,
  date: `${NOW}-01`,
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
const all = [txn('t1', 'Amazon'), txn('t2', 'Kroger', { category: 'Groceries', category_id: 3 }), txn('t3', 'REI')];
// The ones the server has as checked.
const checked = new Set<string>();

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    const left = all.filter((t) => !checked.has(t.transaction_id));
    if (path === '/transactions/to-check')
      return [
        { month: LAST, count: 0 },
        { month: NOW, count: left.length },
      ];
    if (path === '/transactions/checked') {
      if (fails) throw new Error('No connection');
      const { transactions } = options!.body as { transactions: { transaction_id: string; category_id: unknown }[] };
      for (const t of transactions)
        if (t.category_id === null) checked.delete(t.transaction_id);
        else checked.add(t.transaction_id);
      return { saved: transactions.length };
    }
    if (path.startsWith('/transactions?')) return path.includes('to_check') ? left : all;
    if (path === '/categories') return [{ id: 2, name: 'Shopping', kind: 'expense' }];
    if (path === '/funds') return { funds: [] };
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  checked.clear();
  fails = false;
});

function Screen({ query = '' }: { query?: string }) {
  const [params, setParams] = useState(new URLSearchParams(query));
  return (
    <Activity
      key={params.get('check')}
      params={params}
      navigate={(_tab, next) => setParams(new URLSearchParams(next as Record<string, string>))}
    />
  );
}
const listQuery = () =>
  new URLSearchParams(
    calls
      .filter((c) => c.path.startsWith('/transactions?'))
      .at(-1)!
      .path.slice(14),
  );
const saves = () => calls.filter((c) => c.path === '/transactions/checked').map((c) => c.body);

test('the card on Activity opens the list, which has this month and last', async () => {
  render(<Screen />);
  fireEvent.click(await screen.findByRole('button', { name: /3 to check/ }));
  await screen.findByRole('heading', { name: 'To check' });
  await screen.findByText('Kroger');
  const query = listQuery();
  expect([query.get('to_check'), query.get('from'), query.get('to'), query.get('limit')]).toEqual([
    'true',
    monthBounds(LAST).from,
    monthBounds(NOW).to,
    '200',
  ]);
  expect(screen.getByRole('link', { name: 'Activity' }).getAttribute('href')).toBe('#/activity');
  expect(screen.queryByLabelText('Search transactions')).toBeNull();
});

test('from Month end it has that month only, and goes back there', async () => {
  render(<Screen query={`check=1&month=${LAST}`} />);
  await screen.findByText('Kroger');
  expect([listQuery().get('from'), listQuery().get('to')]).toEqual([monthBounds(LAST).from, monthBounds(LAST).to]);
  expect(screen.getByRole('link', { name: 'Month end' }).getAttribute('href')).toBe(`#/month-end?month=${LAST}`);
});

test('the card is gone when nothing is left, and while you search', async () => {
  render(<Screen />);
  await screen.findByRole('button', { name: /3 to check/ });
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'ama' } });
  expect(screen.queryByRole('button', { name: /to check/ })).toBeNull();
  cleanup();
  for (const t of all) checked.add(t.transaction_id);
  render(<Screen />);
  await screen.findByText('Amazon');
  expect(screen.queryByRole('button', { name: /to check/ })).toBeNull();
});

test('✓ takes a row off with the category it showed, and one Undo brings back all you just ticked', async () => {
  render(<Screen query="check=1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Groceries is right for Kroger' }));
  expect(screen.queryByText('Kroger')).toBeNull();
  // The keyboard goes on from the next row.
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Shopping is right for REI');
  await screen.findByText('Marked 1 as right.');
  fireEvent.click(screen.getByRole('button', { name: 'Shopping is right for Amazon' }));
  await screen.findByText('Marked 2 as right.');
  fireEvent.click(screen.getByText('Undo'));
  await screen.findByText('They’re back on the list.');
  await screen.findByText('Kroger');
  screen.getByText('Amazon');
  expect(saves()).toEqual([
    { transactions: [{ transaction_id: 't2', category_id: 3 }] },
    { transactions: [{ transaction_id: 't1', category_id: 2 }] },
    {
      transactions: [
        { transaction_id: 't2', category_id: null },
        { transaction_id: 't1', category_id: null },
      ],
    },
  ]);
});

test('all of them at once, and then there is nothing to check', async () => {
  render(<Screen query="check=1" />);
  fireEvent.click(await screen.findByText('All 3 look right'));
  await screen.findByText('Marked 3 as right.');
  await screen.findByText(/^All checked/);
  expect(screen.queryByText(/look right/)).toBeNull();
  expect(saves()).toEqual([
    { transactions: all.map((t) => ({ transaction_id: t.transaction_id, category_id: t.category_id })) },
  ]);
});

test("a ✓ that doesn't save puts the row back and can be tried again", async () => {
  render(<Screen query="check=1" />);
  fails = true;
  fireEvent.click(await screen.findByRole('button', { name: 'Groceries is right for Kroger' }));
  await screen.findByText(/Couldn't save: No connection/);
  screen.getByText('Kroger');
  fails = false;
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByText('Marked 1 as right.');
  await waitFor(() => expect(screen.queryByText('Kroger')).toBeNull());
});

test('Select works on the list, without the ✓ buttons', async () => {
  render(<Screen query="check=1" />);
  await screen.findByText('Kroger');
  fireEvent.click(screen.getByLabelText('More Activity options'));
  expect(screen.queryByText('Show hidden')).toBeNull();
  fireEvent.click(screen.getByText('Select several'));
  fireEvent.click(screen.getByRole('checkbox', { name: /Kroger/ }));
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /is right for/ })).toBeNull();
  expect(screen.queryByText(/look right/)).toBeNull();
  fireEvent.click(screen.getByText('Cancel'));
  await screen.findByRole('button', { name: 'Groceries is right for Kroger' });
});
