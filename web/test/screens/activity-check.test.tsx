// The categories the app picked, to check: the card on Activity, the list, its ✓ and Undo.
import { useState } from 'react';
import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';
import { monthBounds, shiftMonth, thisMonth } from '../../src/utils/dates.ts';

const NOW = thisMonth();
const LAST = shiftMonth(NOW, -1);
const calls: { path: string; method?: string; body?: unknown }[] = [];
let fails = false;
// The change goes through, but its answer is lost.
let loses = false;
let listFails = false;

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
const three = [txn('t1', 'Amazon'), txn('t2', 'Kroger', { category: 'Groceries', category_id: 3 }), txn('t3', 'REI')];
let all: ReturnType<typeof txn>[] = three;
let lastMonth = 0;
// The ones the server has as checked.
const checked = new Set<string>();

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    // As on the server, a ✓ on one of a shop's settles the shop.
    const settled = new Set(all.filter((t) => checked.has(t.transaction_id)).map((t) => t.name));
    const left = all.filter((t) => !settled.has(t.name));
    if (path === '/transactions/to-check')
      return [
        { month: LAST, count: lastMonth },
        { month: NOW, count: left.length },
      ];
    if (path === '/transactions/checked') {
      if (fails) throw new Error('No connection');
      const { transactions } = options!.body as { transactions: { transaction_id: string; category_id: unknown }[] };
      for (const t of transactions)
        if (t.category_id === null) checked.delete(t.transaction_id);
        else checked.add(t.transaction_id);
      if (loses) throw new Error('No connection');
      return { saved: transactions.length };
    }
    if (path.startsWith('/transactions?')) {
      if (listFails) throw new Error('No list');
      return path.includes('to_check') ? left.slice(0, 200) : all;
    }
    if (path === '/categories') return [{ id: 2, name: 'Shopping', kind: 'expense' }];
    if (path === '/funds') return { funds: [] };
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  checked.clear();
  fails = loses = listFails = false;
  all = three;
  lastMonth = 0;
  vi.restoreAllMocks();
});
// Every tap is a while after the last, so none looks like a slip.
let now = 0;
beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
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

test('the card stays put while you search, and is gone when nothing is left', async () => {
  render(<Screen />);
  await screen.findByRole('button', { name: /3 to check/ });
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'ama' } });
  screen.getByRole('button', { name: /3 to check/ });
  cleanup();
  for (const t of all) checked.add(t.transaction_id);
  render(<Screen />);
  await screen.findByText('Amazon');
  await waitFor(() => expect(screen.queryByRole('button', { name: /to check/ })).toBeNull());
});

test('opened from another month, the list goes back to that month', async () => {
  render(<Screen query={`month=${LAST}`} />);
  fireEvent.click(await screen.findByRole('button', { name: /3 to check/ }));
  const link = await screen.findByRole('link', { name: 'Activity' });
  expect(link.getAttribute('href')).toBe(`#/activity?month=${LAST}`);
});

test('✓ takes a row off with the category it showed, and Undo takes back the last one, then the one before', async () => {
  render(<Screen query="check=1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark Groceries as right for Kroger, $25.00' }));
  expect(screen.queryByText('Kroger')).toBeNull();
  // The keyboard goes on from the next row.
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Mark Shopping as right for REI, $25.00');
  await screen.findByText('Marked 1 as right.');
  fireEvent.click(screen.getByRole('button', { name: 'Mark Shopping as right for Amazon, $25.00' }));
  await waitFor(() => expect(saves()).toHaveLength(2));
  await screen.findByText('Marked 1 as right.');
  fireEvent.click(screen.getByText('Undo'));
  await screen.findByText('It’s back on the list.');
  await screen.findByText('Amazon');
  expect(screen.queryByText('Kroger')).toBeNull();
  fireEvent.click(screen.getByText('Undo one more'));
  await screen.findByText('Kroger');
  expect(screen.queryByText('Undo one more')).toBeNull();
  expect(saves()).toEqual([
    { transactions: [{ transaction_id: 't2', category_id: 3 }] },
    { transactions: [{ transaction_id: 't1', category_id: 2 }] },
    { transactions: [{ transaction_id: 't1', category_id: null }] },
    { transactions: [{ transaction_id: 't2', category_id: null }] },
  ]);
});

test('a second tap right after a ✓ does not mark the row that slid under it', async () => {
  render(<Screen query="check=1" />);
  await screen.findByText('Kroger');
  vi.spyOn(performance, 'now').mockReturnValue(now + 5000);
  fireEvent.click(screen.getByRole('button', { name: /for Amazon/ }));
  fireEvent.click(screen.getByRole('button', { name: /for Kroger/ }));
  await screen.findByText('Marked 1 as right.');
  screen.getByText('Kroger');
  expect(saves()).toHaveLength(1);
});

test('an earlier ✓ keeps its Undo when a later one fails', async () => {
  render(<Screen query="check=1" />);
  fireEvent.click(await screen.findByRole('button', { name: /for Amazon/ }));
  await screen.findByText('Marked 1 as right.');
  fails = true;
  fireEvent.click(screen.getByRole('button', { name: /for Kroger/ }));
  await screen.findByText(/Couldn't save/);
  fails = false;
  fireEvent.click(screen.getByText('Try again'));
  fireEvent.click(await screen.findByText('Undo'));
  fireEvent.click(await screen.findByText('Undo one more'));
  await screen.findByText('Amazon');
  await screen.findByText('Kroger');
});

test('an Undo whose answer is lost still shows the rows it brought back', async () => {
  render(<Screen query="check=1" />);
  fireEvent.click(await screen.findByText('All 3 look right'));
  await screen.findByText('Marked 3 as right.');
  loses = true;
  fireEvent.click(screen.getByText('Undo'));
  await screen.findByText(/Couldn't undo: No connection/);
  await screen.findByText('Kroger');
  expect(screen.queryByText(/^All checked/)).toBeNull();
  loses = false;
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByText('They’re back on the list.');
});

test('one without a category has no ✓, and is not one of those that look right', async () => {
  all = [...three, txn('t4', 'Check 101', { category: 'Uncategorized', category_id: 9 })];
  render(<Screen query="check=1" />);
  await screen.findByText('Needs a category');
  expect(screen.queryByRole('button', { name: /for Check 101/ })).toBeNull();
  fireEvent.click(screen.getByText('The 3 with a ✓ look right'));
  await screen.findByText('Tap a row to give it a category.');
  screen.getByText('Check 101');
  expect(screen.queryByText(/^All checked/)).toBeNull();
});

test('past 200, the next ones follow, and it never says all checked before they do', async () => {
  all = Array.from({ length: 250 }, (_, i) => txn(`m${i}`, `Shop ${i}`));
  render(<Screen query="check=1" />);
  await screen.findByText(/The newest 200 are here/);
  listFails = true;
  fireEvent.click(screen.getByText('All 200 look right'));
  await screen.findByText('Marked 200 as right.');
  await screen.findByText('No list');
  expect(screen.queryByText(/^All checked/)).toBeNull();
  listFails = false;
  fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
  fireEvent.click(await screen.findByText('All 50 look right'));
  await screen.findByText(/^All checked/);
});

test('a month with nothing left leads to the other one', async () => {
  for (const t of all) checked.add(t.transaction_id);
  lastMonth = 7;
  render(<Screen query={`check=1&month=${NOW}`} />);
  await screen.findByText(/^Nothing left to check in/);
  fireEvent.click(await screen.findByText('Check the 7 in the other month'));
  expect(await screen.findByRole('link', { name: 'Activity' })).toBeTruthy();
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
  fireEvent.click(await screen.findByRole('button', { name: 'Mark Groceries as right for Kroger, $25.00' }));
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
  expect(screen.queryByRole('button', { name: /as right for/ })).toBeNull();
  expect(screen.queryByText(/look right/)).toBeNull();
  fireEvent.click(screen.getByText('Cancel'));
  await screen.findByRole('button', { name: 'Mark Groceries as right for Kroger, $25.00' });
});

test("a ✓ that settles its shop says how many of the shop's others went with it, and Undo brings them back", async () => {
  all = [...three, txn('t4', 'Amazon'), txn('t5', 'Amazon')];
  render(<Screen query="check=1" />);
  fireEvent.click((await screen.findAllByRole('button', { name: /for Amazon/ }))[0]);
  await screen.findByText('Marked 1 as right, and 2 more from Amazon.');
  await waitFor(() => expect(screen.queryByText('Amazon')).toBeNull());
  fireEvent.click(screen.getByText('Undo'));
  await waitFor(() => expect(screen.getAllByText('Amazon')).toHaveLength(3));
});

test('a second ✓ for a shop waits for the first, which may take its row along', async () => {
  all = [...three, txn('t4', 'Amazon')];
  render(<Screen query="check=1" />);
  const [first, second] = await screen.findAllByRole('button', { name: /for Amazon/ });
  fireEvent.click(first);
  fireEvent.click(second);
  await screen.findByText('Marked 1 as right, and 1 more from Amazon.');
  expect(saves()).toHaveLength(1);
});
