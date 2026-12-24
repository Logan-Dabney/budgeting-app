// The Activity list (issue #152): search that says what it searched and can search every
// month, messages in a toast with Undo, and a pending pill.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

const calls: { path: string; method?: string; body?: unknown }[] = [];
// More rows for the month's list, set by a test.
let more: Record<string, unknown>[] = [];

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

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: { hidden?: boolean } }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) {
      if (path.includes('q=')) return [txn('t9', 'Target', { date: '2026-10-03' })];
      return [txn('t1', 'Amazon', { pending: 1 }), txn('t2', 'Kroger'), ...more];
    }
    if (path === '/categories') return [{ id: 2, name: 'Shopping', kind: 'expense' }];
    if (path === '/funds')
      return {
        funds: [
          { id: 5, name: 'Car upkeep', emoji: '🚗', groups: [] },
          { id: 6, name: 'House', emoji: '🏠', groups: [] },
        ],
      };
    if (path.startsWith('/rules/preview')) return { matches: 1, by_hand: 0, past: 1, examples: [] };
    if (path.endsWith('/receipts')) return [];
    if (path.endsWith('/details')) return { note: null, display_name: null, hidden: options?.body?.hidden ? 1 : 0 };
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  more = [];
});

const show = (query: string, navigate = vi.fn()) => {
  render(<Activity params={new URLSearchParams(query)} navigate={navigate} />);
  return navigate;
};

test('a search with no match says so, keeps itself across months, and can search them all', async () => {
  const navigate = show('month=2026-12');
  await screen.findByText('Amazon');
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'target' } });
  expect(screen.getByText(/Nothing matches “target” in December 2026/)).toBeTruthy();

  fireEvent.click(screen.getByLabelText('Previous month'));
  expect(navigate).toHaveBeenLastCalledWith('activity', { month: '2026-11', q: 'target' });

  fireEvent.click(screen.getByText('Search all months'));
  expect(navigate).toHaveBeenLastCalledWith('activity', { month: '2026-12', all: '1', q: 'target' });
});

test('searching every month asks the server, with no dates', async () => {
  show('month=2026-12&all=1&q=target');
  expect(await screen.findByText('Target')).toBeTruthy();
  expect(screen.getByText('Sat, Oct 3, 2026')).toBeTruthy();
  const list = calls.find((c) => c.path.startsWith('/transactions?'))!;
  const sent = new URLSearchParams(list.path.split('?')[1]);
  expect(sent.get('q')).toBe('target');
  expect(sent.get('from')).toBeNull();
  expect(screen.getByText('Back to December 2026')).toBeTruthy();
});

test('pending transactions get a pill', async () => {
  show('month=2026-12');
  await screen.findByText('Amazon');
  expect(screen.getAllByText('Pending')).toHaveLength(1);
});

test("a split paid from one fund names it like a fund row; from more, it shows each fund's emoji", async () => {
  const part = { id: 1, category_id: 2, category: 'Shopping', amount: 25, note: null, tax_tag: null };
  more = [
    txn('t3', 'Jiffy Lube', {
      splits: [
        { ...part, fund_id: 5, fund: 'Car upkeep' },
        { ...part, id: 2, fund_id: null, fund: null },
      ],
    }),
    txn('t4', 'Home Depot', {
      splits: [
        { ...part, fund_id: 5, fund: 'Car upkeep' },
        { ...part, id: 2, fund_id: 6, fund: 'House' },
      ],
    }),
  ];
  show('month=2026-12');
  expect(await screen.findByText(/Split · Shopping · 🚗 Car upkeep/)).toBeTruthy();
  expect(screen.getByText(/Split · Shopping · 🚗🏠 funds/)).toBeTruthy();
  expect(screen.queryByText(/🪣/)).toBeNull();
});

test('hiding shows a toast, and Undo shows it again', async () => {
  show('month=2026-12');
  fireEvent.click(await screen.findByText('Kroger'));
  fireEvent.click(screen.getByLabelText('More for this transaction'));
  fireEvent.click(screen.getByText('Hide'));
  expect(await screen.findByText('Hidden. It no longer counts anywhere.')).toBeTruthy();
  fireEvent.click(screen.getByText('Undo'));
  await waitFor(() =>
    expect(calls.filter((c) => c.path === '/transactions/t2/details').map((c) => c.body)).toEqual([
      { hidden: true },
      { hidden: false },
    ]),
  );
  expect(await screen.findByText('Shown again. It counts in your budget once more.')).toBeTruthy();
});

test('all months with nothing typed asks you to type, without loading everything', async () => {
  show('month=2026-12&all=1');
  expect(await screen.findByText('Type what to look for: a name, a category or an amount.')).toBeTruthy();
  expect(calls.some((c) => c.path.startsWith('/transactions?'))).toBe(false);
});

test('a search with matches still offers every month', async () => {
  const navigate = show('month=2026-12');
  await screen.findByText('Amazon');
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'amaz' } });
  fireEvent.click(screen.getByText('Search all months for “amaz”'));
  expect(navigate).toHaveBeenLastCalledWith('activity', { month: '2026-12', all: '1', q: 'amaz' });
});

test('switching to every month shows loading rows, not a false "nothing matches"', async () => {
  const { rerender } = render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  await screen.findByText('Amazon');
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'target' } });
  // The same screen, now searching every month (App keeps it mounted).
  rerender(<Activity params={new URLSearchParams('month=2026-12&all=1&q=target')} navigate={() => {}} />);
  expect(screen.queryByText(/Nothing matches/)).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Loading transactions');
  expect(await screen.findByText('Target')).toBeTruthy();
  expect(screen.queryByText(/Nothing matches/)).toBeNull();
});

const search = (text: string) =>
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: text } });
const total = () => document.querySelector('.list-total')?.textContent;

test('search finds an amount, a category and a split part', async () => {
  const part = { id: 1, category_id: 3, category: 'Groceries', amount: 12.5, note: null, tax_tag: null, counted: 12.5 };
  more = [
    txn('t3', 'Costco', {
      amount: 84.12,
      splits: [part, { ...part, id: 2, category_id: 4, category: 'Gifts', amount: 71.62, counted: 71.62 }],
    }),
  ];
  show('month=2026-12');
  await screen.findByText('Costco');
  for (const text of ['84', '$84.1', '12.50', 'grocer']) {
    search(text);
    expect(screen.getByText('Costco')).toBeTruthy();
    expect(screen.queryByText('Kroger')).toBeNull();
  }
  search('shopping');
  // Its own category isn't used once it's split.
  expect(screen.queryByText('Costco')).toBeNull();
  expect(screen.getByText('Kroger')).toBeTruthy();
});

test('a search or a category shows its total; the plain month does not', async () => {
  more = [txn('t3', 'Kroger', { amount: -5.5 }), txn('t4', 'Kroger', { amount: 100, hidden: 1 })];
  show('month=2026-12');
  await screen.findByText('Amazon');
  expect(total()).toBeUndefined();
  search('amazon');
  expect(total()).toBe('1 transaction$25.00');
  search('kroger');
  expect(total()).toBe('2 transactions, $25.00 out, +$5.50 in, 1 hidden not counted$19.50');
  search('nothing like it');
  expect(total()).toBeUndefined();
  cleanup();
  show('month=2026-12&category_id=2');
  await screen.findByText('Amazon');
  expect(total()).toMatch(/^3 transactions/);
});

test('searching every month shows what the server found, with its total', async () => {
  show('month=2026-12&all=1&q=84');
  // Found by something the app doesn't check again.
  expect(await screen.findByText('Target')).toBeTruthy();
  await waitFor(() => expect(total()).toBe('1 transaction$25.00'));
});

test("a charge someone owes you for adds your share, and the money that paid it back isn't taken off again", async () => {
  const part = { id: 1, category_id: 2, category: 'Shopping', note: null, tax_tag: null };
  more = [
    txn('t3', 'Dinner', {
      amount: 100,
      splits: [
        { ...part, amount: 40, counted: 40, owed_by: null },
        { ...part, id: 2, amount: 60, counted: 0, owed_by: 'Sam', paid_back: 60 },
      ],
    }),
    txn('t4', 'Zelle from Sam', { amount: -60, pays_back: 60, counted: 0 }),
  ];
  show('month=2026-12');
  await screen.findByText('Dinner');
  search('sam');
  expect(total()).toBe('2 transactions, money that pays you back not counted$40.00');
});

test("a total waits for its own category's rows", async () => {
  const at = (categoryId: string) => (
    <Activity params={new URLSearchParams(`month=2026-12&category_id=${categoryId}`)} navigate={vi.fn()} />
  );
  const { rerender } = render(at('2'));
  await waitFor(() => expect(total()).toMatch(/^2 transactions/));
  rerender(at('3'));
  expect(total()).toBeUndefined();
  await waitFor(() => expect(total()).toMatch(/^2 transactions/));
});

test('Select adds up the amounts its rows show', async () => {
  more = [txn('t4', 'Zelle from Sam', { amount: -60, pays_back: 60, counted: 0 })];
  show('month=2026-12&select=1');
  fireEvent.click(await screen.findByRole('checkbox', { name: /Zelle/ }));
  expect(screen.getByText('1 selected').parentElement?.textContent).toBe('1 selected+$60.00');
});
