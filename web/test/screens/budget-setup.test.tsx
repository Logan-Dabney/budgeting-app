import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { thisMonth } from '../../src/utils/dates.ts';
import Budget from '../../src/screens/Budget.tsx';
import { Routed } from '../Routed.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

// What the server has, as a new install starts.
const fresh = {
  hidden: false,
  editable: true,
  keys: false,
  env: 'sandbox',
  redirect: false,
  items: [] as object[],
  own: [] as object[],
  budgeted: 0,
  otherMonths: 0,
  suggested: { months: 0, categories: [] as object[], loading: false },
};
let now: typeof fresh;
const navigate = vi.fn();
const puts = () => vi.mocked(api).mock.calls.filter(([, o]) => (o as { method?: string })?.method === 'PUT');

beforeEach(() => {
  now = { ...fresh };
  navigate.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (path === '/settings') {
      if (options?.method === 'PUT') now.hidden = (options.body as { setupCardHidden: boolean }).setupCardHidden;
      return { setupCardHidden: now.hidden };
    }
    if (path === '/config') {
      const source = now.keys ? 'app' : 'default';
      const settings = [
        { key: 'PLAID_CLIENT_ID', source },
        { key: 'PLAID_SECRET', source },
        { key: 'PLAID_ENV', source, value: now.env },
        { key: 'PLAID_REDIRECT_URI', source: now.redirect ? 'app' : 'default' },
      ];
      return { editable: now.editable, settings };
    }
    if (path === '/items') return now.items;
    if (path === '/manual-accounts') return { accounts: now.own };
    if (path.startsWith('/budgets/suggested')) return now.suggested;
    if (path === '/funds') return { month: '2026-12', funds: [], totals: {} };
    if (path.startsWith('/summary'))
      return {
        month: path.split('month=')[1],
        income: 0,
        spent: 0,
        budgeted: path.endsWith(thisMonth()) ? now.budgeted : now.otherMonths,
        leftover: 0,
        from_funds: 0,
        carried: 0,
        categories: [{ id: 1, name: 'Groceries', kind: 'expense', budget: 0, available: 0, spent: 0, remaining: 0 }],
      };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

const show = (query = '') => render(<Budget navigate={navigate} params={new URLSearchParams(query)} />);
const card = async () => within((await screen.findByText('Set up your budget')).closest('section')!);
const step = (c: Awaited<ReturnType<typeof card>>, title: string) => c.getByText(title).closest('li')!;
// Budget is up and everything it asked for has arrived.
const settled = async () => {
  await screen.findByText('Spending by category');
  await new Promise((r) => setTimeout(r, 20));
};
const bank = { item_id: 'b', kind: 'bank', institution_name: 'Bank' };

test('a new install: three open steps, each leading to its screen', async () => {
  show();
  const c = await card();
  fireEvent.click(await c.findByRole('button', { name: 'Add keys' }));
  expect(navigate).toHaveBeenLastCalledWith('settings/services', { card: 'plaid', from: 'budget' });
  fireEvent.click(c.getByRole('button', { name: 'Add accounts' }));
  expect(navigate).toHaveBeenLastCalledWith('settings/accounts', { from: 'budget' });
  expect(c.queryAllByText('(done)')).toEqual([]);
  c.getByText(/No bank linked/);
  expect(c.queryByText(/^Chase/)).toBeNull(); // only once there are keys
  fireEvent.click(c.getByRole('button', { name: 'Set them by hand' }));
  expect(screen.getByText('Groceries').closest('details')?.open).toBe(true);
  expect(document.activeElement?.tagName).toBe('SUMMARY');
});

test('Hide saves it and takes the card away', async () => {
  show();
  fireEvent.click((await card()).getByRole('button', { name: 'Hide' }));
  await waitFor(() => expect(screen.queryByText('Set up your budget')).toBeNull());
  expect(puts()).toEqual([['/settings', { method: 'PUT', body: { setupCardHidden: true } }]]);
});

test('accounts and budgets there: no card, and it is put away for good, once', async () => {
  Object.assign(now, { items: [bank], budgeted: 500 });
  show();
  await waitFor(() => expect(puts().length).toBe(1));
  await settled();
  expect(screen.queryByText('Set up your budget')).toBeNull();
  expect(vi.mocked(api).mock.calls.some(([path]) => path === '/config')).toBe(false);
  cleanup();
  show();
  await settled();
  expect(puts().length).toBe(1);
});

test('hidden: it stays away until asked for from Settings', async () => {
  now.hidden = true;
  show();
  await settled();
  expect(screen.queryByText('Set up your budget')).toBeNull();
  cleanup();
  show('setup=1');
  await card();
  // Brought back with steps left, it is there again after each of them, until hidden.
  await waitFor(() => expect(now.hidden).toBe(false));
  cleanup();
  show();
  fireEvent.click((await card()).getByRole('button', { name: 'Hide' }));
  await waitFor(() => expect(now.hidden).toBe(true));
  cleanup();
  show('setup=1');
  fireEvent.click((await card()).getByRole('button', { name: 'Hide' }));
  await waitFor(() => expect(navigate).toHaveBeenLastCalledWith('budget'));
  await settled();
  expect(now.hidden).toBe(true);
  cleanup();
  Object.assign(now, { items: [bank], budgeted: 500 });
  show('setup=1');
  await screen.findByText('You’re set up');
});

test('made-up banks finish nothing, even with budgets and Production keys', async () => {
  Object.assign(now, { items: [{ ...bank, sandbox: true }], budgeted: 500, keys: true, env: 'production' });
  show();
  const c = await card();
  c.getByText('These are made-up banks.');
  await waitFor(() => expect(step(c, 'Add your Plaid keys').className).toContain('done'));
  expect(step(c, 'Add your accounts').className).not.toContain('done');
  expect(step(c, 'Set your budgets').className).not.toContain('done');
  expect(c.queryByRole('button', { name: 'Set them by hand' })).toBeNull();
  expect(puts()).toEqual([]);
});

test.each([
  ['loading', { months: 0, categories: [], loading: true }, /Still fetching/, false],
  ['no full month', { months: 0, categories: [], loading: false }, /Not a full month/, false],
  [
    'ready',
    {
      months: 3,
      categories: [{ category_id: 1, name: 'Groceries', budget: 0, average: 9, suggested: 10 }],
      loading: false,
    },
    /Start from what you usually spend/,
    true,
  ],
])('budgets from spending, %s', async (_, suggested, text, offered) => {
  Object.assign(now, { items: [bank], suggested });
  show();
  const c = await card();
  await c.findByText(text);
  // Said and offered once, on the card.
  expect(screen.queryAllByText('Set budgets from spending').length).toBe(offered ? 1 : 0);
  expect(screen.queryAllByText(/Still fetching|one full month/).length).toBe(suggested.loading ? 1 : 0);
});

test("a bank's own sign-in page: the order to set up the return address, until it is saved", async () => {
  now.keys = true;
  show();
  const c = await card();
  await c.findByText(/^Chase/);
  c.getByText(/only links made-up banks/);
  c.getByText(/Open the app at its HTTPS address first/); // this test runs at http://localhost
  cleanup();
  now.redirect = true;
  show();
  await (await card()).findByRole('button', { name: 'Change keys' });
  expect(screen.queryByText(/^Chase/)).toBeNull();
});

test('demo mode, and a settings answer that never comes: no card', async () => {
  now.editable = false;
  show();
  await settled();
  expect(screen.queryByText('Set up your budget')).toBeNull();
  cleanup();
  now.editable = true;
  const answer = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path: string, options) => {
    if (path === '/settings') throw new Error('offline');
    return answer(path, options);
  });
  show();
  await settled();
  expect(screen.queryByText('Set up your budget')).toBeNull();
});

test("another month's budgets never finish setup", async () => {
  Object.assign(now, { items: [bank], otherMonths: 500 });
  render(
    <Routed tab="budget">{(params, routedNavigate) => <Budget params={params} navigate={routedNavigate} />}</Routed>,
  );
  await card();
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  await screen.findByText('Budgeted');
  screen.getByText(/^As of today, whichever month/);
  expect(screen.queryByText('Set up your budget')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  await card();
  await settled();
  expect(puts()).toEqual([]);
});

test('what failed to load is said, and can be tried again', async () => {
  const answer = vi.mocked(api).getMockImplementation()!;
  const failing = (failed: string) =>
    vi.mocked(api).mockImplementation(async (path: string, options) => {
      if (path === failed) throw new Error('offline');
      return answer(path, options);
    });
  for (const [path, query] of [
    ['/config', ''],
    ['/items', 'setup=1'],
    ['/settings', 'setup=1'],
  ]) {
    failing(path);
    show(query);
    await screen.findByText('offline');
    vi.mocked(api).mockImplementation(answer);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await (await card()).findByRole('button', { name: 'Add keys' });
    expect(screen.queryByText('offline')).toBeNull();
    cleanup();
  }
});

test('an account added by hand is not told to wait for spending', async () => {
  now.own = [{ account_id: 'm', type: 'depository' }];
  show();
  await (await card()).findByText(/No bank linked/);
  expect(screen.queryByText(/come back next month/)).toBeNull();
});

test('Hide wins over a settings answer that was still on its way', async () => {
  now.hidden = true;
  const answer = vi.mocked(api).getMockImplementation()!;
  let arrive = () => {};
  const late = new Promise<void>((r) => (arrive = r));
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (path === '/settings') await (options?.method === 'PUT' ? new Promise((r) => setTimeout(r, 30)) : late);
    return answer(path, options);
  });
  show('setup=1');
  fireEvent.click((await card()).getByRole('button', { name: 'Hide' }));
  arrive();
  await waitFor(() => expect(navigate).toHaveBeenLastCalledWith('budget'));
  expect(puts().map(([, o]) => (o as { body: unknown }).body)).toEqual([{ setupCardHidden: true }]);
});
