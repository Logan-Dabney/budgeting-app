import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import { monthLabel, shiftMonth, thisMonth } from '../../src/utils/dates.ts';
import MonthEnd from '../../src/screens/MonthEnd.tsx';
import { Routed } from '../Routed.tsx';

// What each month still has to check.
let toCheck: { month: string; count: number }[] = [];

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) =>
    path === '/transactions/to-check'
      ? toCheck
      : {
          summary: { income: 3000, spent: 2000, rolled_over: 0 },
          leftover: 1000,
          owed: { held_back: 0, paid_back: 0, still_owed: 0 },
          kept_in_rollover: 0,
          suggestions: [{ type: 'goal', target_id: 1, label: 'Trip', amount: 300, reason: 'On its way' }],
        },
  ),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockClear();
  toCheck = [];
  localStorage.clear();
});

test('typing an amount on an unticked suggestion ticks it; clearing it does not', async () => {
  render(<MonthEnd params={new URLSearchParams()} navigate={() => {}} />);
  const amount = await screen.findByLabelText('Amount for Trip');
  const tick = screen.getByRole('checkbox', { name: /Trip/ });
  fireEvent.click(tick);
  expect(tick).toHaveProperty('checked', false);
  fireEvent.change(amount, { target: { value: '' } });
  expect(tick).toHaveProperty('checked', false);
  fireEvent.change(amount, { target: { value: '25O' } });
  expect(tick).toHaveProperty('checked', true);
  expect(amount).toHaveProperty('value', '25');
});

// Issue #150, finding 7: a failed Undo used to show nothing.
test('a failed Undo shows its error on the applied card', async () => {
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path === '/transactions/to-check') return toCheck;
    if (options?.method === 'DELETE') throw new ApiError(500, 'Could not undo');
    return {
      summary: { income: 3000, spent: 2000, rolled_over: 0 },
      leftover: 1000,
      owed: { held_back: 0, paid_back: 0, still_owed: 0 },
      kept_in_rollover: 0,
      suggestions: [],
      applied: [{ id: 1, label: 'Trip', amount: 300 }],
    };
  });
  render(<MonthEnd params={new URLSearchParams()} navigate={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not undo');
  expect(vi.mocked(api)).toHaveBeenLastCalledWith(expect.stringMatching(/\/apply$/), { method: 'DELETE' });
});

const planFor = (rolledOver: number, owed = { held_back: 0, paid_back: 0, still_owed: 0 }, shortfall?: object) => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === '/transactions/to-check'
      ? toCheck
      : {
          summary: { income: 3000, spent: 2000, rolled_over: rolledOver },
          leftover: 1000 - Math.max(0, rolledOver) - owed.held_back + owed.paid_back,
          owed,
          kept_in_rollover: Math.max(0, rolledOver),
          shortfall,
          suggestions: [{ type: 'goal', target_id: 1, label: 'Trip', amount: 300, reason: 'On its way' }],
        },
  );
};

test('the plan can be used only once the month is over', async () => {
  planFor(0);
  const month = thisMonth();
  render(<MonthEnd params={new URLSearchParams({ month })} navigate={() => {}} />);
  await screen.findByText(/You can change and use this plan once/);
  expect(screen.queryByRole('button', { name: 'Use this plan' })).toBeNull();
  expect(screen.getByLabelText('Amount for Trip')).toHaveProperty('disabled', true);
  cleanup();
  render(<MonthEnd params={new URLSearchParams()} navigate={() => {}} />);
  expect(await screen.findByRole('button', { name: 'Use this plan' })).toHaveProperty('disabled', false);
});

test('what rollover categories leave is "left to plan"', async () => {
  planFor(200);
  render(<MonthEnd params={new URLSearchParams({ month: '2026-11' })} navigate={() => {}} />);
  await screen.findByText('Left to plan in November 2026');
  cleanup();
  planFor(1200); // more than was left over
  render(<MonthEnd params={new URLSearchParams({ month: '2026-11' })} navigate={() => {}} />);
  await screen.findByText('Left over in November 2026');
  cleanup();
  planFor(-50);
  render(<MonthEnd params={new URLSearchParams({ month: '2026-11' })} navigate={() => {}} />);
  await screen.findByText('Left over in November 2026');
});

test('a leftover that leaves out what others owe you says so', async () => {
  const show = () => render(<MonthEnd params={new URLSearchParams({ month: '2026-11' })} navigate={() => {}} />);
  planFor(0, { held_back: 90, paid_back: 0, still_owed: 90 });
  show();
  await screen.findByText('Left to plan in November 2026');
  screen.getByText('This leaves out $90.00 you paid for other people. $90.00 is still owed to you.');
  cleanup();
  planFor(0, { held_back: 0, paid_back: 90, still_owed: 0 });
  show();
  await screen.findByText('Left over in November 2026');
  screen.getByText('This includes $90.00 people paid you back.');
  cleanup();
  // The month's own message already says what is still owed.
  planFor(0, { held_back: 1000, paid_back: 0, still_owed: 1000 }, { amount: 0, message: 'Still owed.' });
  show();
  await screen.findByText('Still owed.');
  screen.getByText('This leaves out $1,000.00 you paid for other people.');
});

test("a month with categories you haven't checked says how many, and leads to them", async () => {
  planFor(0);
  toCheck = [
    { month: '2026-10', count: 0 },
    { month: '2026-11', count: 6 },
  ];
  const navigate = vi.fn();
  render(<MonthEnd params={new URLSearchParams({ month: '2026-11' })} navigate={navigate} />);
  await screen.findByText(/6 transactions are still to check, so these numbers may change/);
  fireEvent.click(screen.getByRole('button', { name: 'Check them' }));
  expect(navigate).toHaveBeenCalledWith('activity', { check: '1', month: '2026-11' });
  // Nothing about a month with none, or an older one the list never asks about.
  cleanup();
  render(<MonthEnd params={new URLSearchParams({ month: '2026-09' })} navigate={navigate} />);
  await screen.findByText(/in September 2026/);
  await waitFor(() => expect(screen.queryByText(/still to check/)).toBeNull());
});

// Two finished months with the same suggestions, and a raised budget among them.
const planForEach = () =>
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/transactions/to-check') return toCheck;
    return {
      summary: { month: path.slice(8, 15), income: 3000, spent: 2000, rolled_over: 0 },
      leftover: 1000,
      owed: { held_back: 0, paid_back: 0, still_owed: 0 },
      kept_in_rollover: 0,
      suggestions: [
        { type: 'goal', target_id: 1, label: 'Trip', amount: 300, reason: 'On its way' },
        { type: 'raise_budget', target_id: 1, label: 'Groceries budget', amount: 37, reason: 'Over', budget_now: 400 },
      ],
    };
  });
const showMonth = (month: string) =>
  render(
    <Routed tab="month-end" params={{ month }}>
      {(params, navigate) => <MonthEnd params={params} navigate={navigate} />}
    </Routed>,
  );
const trip = () => screen.findByLabelText('Amount for Trip');

test('your changes to a plan are there when you come back, for that month only', async () => {
  planForEach();
  showMonth('2026-11');
  fireEvent.change(await trip(), { target: { value: '100' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Groceries/ }));
  cleanup();
  showMonth('2026-11');
  expect(await trip()).toHaveProperty('value', '100');
  expect(screen.getByRole('checkbox', { name: /Groceries/ })).toHaveProperty('checked', false);
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  await screen.findByText('Left over in October 2026');
  await waitFor(async () => expect(await trip()).toHaveProperty('value', '300'));
  expect(screen.queryByRole('button', { name: 'Undo my changes' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  await waitFor(async () => expect(await trip()).toHaveProperty('value', '100'));
  fireEvent.click(screen.getByRole('button', { name: 'Undo my changes' }));
  expect(await trip()).toHaveProperty('value', '300');
  cleanup();
  showMonth('2026-11');
  expect(await trip()).toHaveProperty('value', '300');
});

test('a raised budget says what it becomes, as you change the amount', async () => {
  planForEach();
  const from = monthLabel(thisMonth());
  showMonth('2026-09'); // planned late: it starts this month
  await screen.findByText(`New budget: $437 a month from ${from} on, up from $400.`);
  fireEvent.change(screen.getByLabelText('Amount for Groceries budget'), { target: { value: '50' } });
  screen.getByText(`New budget: $450 a month from ${from} on, up from $400.`);
});

test('a month with a budget of its own is said to keep it when the usual one is raised', async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/transactions/to-check') return toCheck;
    return {
      summary: { month: '2026-09', income: 3000, spent: 2000, rolled_over: 0 },
      leftover: 1000,
      owed: { held_back: 0, paid_back: 0, still_owed: 0 },
      kept_in_rollover: 0,
      suggestions: [
        {
          type: 'raise_budget',
          target_id: 1,
          label: 'Groceries budget',
          amount: 50,
          reason: 'Over',
          budget_now: 400,
          start_month_budget: 300,
        },
      ],
    };
  });
  showMonth('2026-09');
  await screen.findByText(
    `New budget: $450 a month from ${monthLabel(shiftMonth(thisMonth(), 1))} on, up from $400. ` +
      `${monthLabel(thisMonth())} keeps the $300 it has.`,
  );
});
