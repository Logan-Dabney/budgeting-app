// Who is signed in, as the whole app keeps it: loading it again after a failure, and not mixing up
// two people on one phone.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../src/App.tsx';
import { api } from '../src/api/client.ts';
import { monthLabel, shiftMonth, thisMonth } from '../src/utils/dates.ts';

vi.mock('../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client.ts')>()),
  api: vi.fn(),
  getToken: () => 's_token',
}));

const ALEX = { person: { name: 'Alex', role: 'owner' } };
const SAM = { person: { name: 'Sam', role: 'member' } };
let info: () => unknown;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '#/settings';
  window.scrollTo = vi.fn() as typeof window.scrollTo;
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ ok: true }) }));
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/info') return info();
    if (path === '/passkey/status') return { enabled: false, askName: false };
    if (path === '/login') return { token: 's_new' };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const people = () => screen.queryByRole('link', { name: /People/ });

test("when who is signed in can't be loaded, Settings says so and tries again", async () => {
  let online = false;
  info = () => {
    if (!online) throw new Error('offline');
    return ALEX;
  };
  render(<App />);
  await screen.findByText(/Couldn't load who is signed in/);
  expect(people()).toBeNull();
  online = true;
  act(() => void window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(people()).toBeTruthy());
  expect(screen.queryByText(/Couldn't load who is signed in/)).toBeNull();
});

test('a late answer about the person before is ignored', async () => {
  let answerAlex = (_: unknown) => {};
  info = () => new Promise((resolve) => (answerAlex = resolve));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Lock the app' }));
  fireEvent.change(await screen.findByLabelText('Passcode'), { target: { value: 'sams-passcode' } });
  info = () => SAM;
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByRole('button', { name: 'Your passcode' });
  await act(async () => answerAlex(ALEX));
  expect(people()).toBeNull();
  expect(screen.getByRole('button', { name: 'Your passcode' })).toBeTruthy();
});

/** Every screen's own data stays on its way: these are about which screen shows. */
const keepLoading = () =>
  vi
    .mocked(api)
    .mockImplementation(async (path) => (path === '/info' ? info() : path === '/items' ? [] : new Promise(() => {})));

test('a link from when Bills was a view of Insights opens the Bills tab', async () => {
  info = () => ALEX;
  keepLoading();
  window.location.hash = '#/insights?view=bills&by=paycheck';
  render(<App />);
  await screen.findByRole('heading', { name: 'Bills', level: 1 });
  expect(screen.getByRole('button', { name: 'Bills' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('button', { name: 'By paycheck' }).getAttribute('aria-pressed')).toBe('true');
});

test('an old link to a month of the bill calendar keeps its month', async () => {
  info = () => ALEX;
  keepLoading();
  window.location.hash = '#/insights?view=bills&month=2027-01';
  render(<App />);
  await screen.findByText('January 2027');
  expect(screen.getByRole('button', { name: 'Bills' }).getAttribute('aria-current')).toBe('page');
});

test('Month end is reached from Budget: that tab stays lit, and Back leads there', async () => {
  info = () => ALEX;
  keepLoading();
  window.location.hash = '#/month-end';
  render(<App />);
  await screen.findByRole('heading', { name: 'Month end', level: 1 });
  expect(screen.getByRole('button', { name: 'Budget' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: 'Budget' }).getAttribute('href')).toBe('#/budget');
  expect(screen.queryByRole('button', { name: 'Month end' })).toBeNull();
});

test('the month Budget was on survives the report on the way back', async () => {
  info = () => ALEX;
  keepLoading();
  window.location.hash = '#/report?month=2026-08&from=2026-08';
  render(<App />);
  const back = await screen.findByRole('link', { name: 'Month end' });
  expect(back.getAttribute('href')).toBe('#/month-end?month=2026-08&from=2026-08');
  cleanup();
  window.location.hash = back.getAttribute('href')!;
  render(<App />);
  expect((await screen.findByRole('link', { name: 'Budget' })).getAttribute('href')).toBe('#/budget?month=2026-08');
});

test('Back from a category finds Budget on the month you were on', async () => {
  info = () => ALEX;
  const summary = (month: string) => ({
    month,
    income: 0,
    spent: 5,
    budgeted: 10,
    leftover: -5,
    from_funds: 0,
    uncategorized_in: 0,
    carried: 0,
    categories: [{ id: 1, name: 'Dining Out', kind: 'expense', budget: 10, available: 10, spent: 5, remaining: 5 }],
  });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/info') return info();
    if (path.startsWith('/summary')) return summary(path.slice(-7));
    if (path === '/settings') return { setupCardHidden: true };
    if (path === '/first-month') return { month: '2020-01' };
    if (path === '/manual-accounts') return { accounts: [] };
    if (path.startsWith('/budgets/suggested')) return { months: 0, categories: [], loading: false };
    if (path === '/funds') return { funds: [], totals: { balance: 0, monthly: 0, still_this_month: 0 } };
    return [];
  });
  window.location.hash = '#/budget';
  render(<App />);
  const previous = shiftMonth(thisMonth(), -1);
  fireEvent.click(await screen.findByRole('button', { name: 'Previous month' }));
  await screen.findByText(monthLabel(previous));
  expect(window.location.hash).toBe(`#/budget?month=${previous}`);
  fireEvent.click(await screen.findByRole('button', { name: /Dining Out/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'See Dining Out transactions' }));
  await screen.findByRole('heading', { name: 'Activity' });
  act(() => window.history.back());
  await screen.findByRole('heading', { name: 'Budget' });
  await screen.findByText(monthLabel(previous));
});
