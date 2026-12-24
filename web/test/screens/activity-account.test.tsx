// Activity showing one account's transactions, which the Accounts tab opens.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

let paths: string[] = [];
let found: unknown[] | Promise<unknown> = [];
const coffee = { transaction_id: 't1', date: '2026-03-02', name: 'Coffee', merchant_name: 'Coffee', amount: 4 };

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    paths.push(path);
    if (path === '/transactions/to-check') return [{ month: '2026-12', count: 3 }];
    if (path.startsWith('/transactions?')) return found;
    if (path === '/accounts') return [{ account_id: 'chk', name: 'Everyday Checking' }];
    if (path === '/funds') return { funds: [] };
    return [];
  }),
}));
beforeEach(() => {
  paths = [];
  found = [coffee];
});
afterEach(cleanup);

const show = (params: Record<string, string>) => {
  const navigate = vi.fn();
  render(<Activity params={new URLSearchParams(params)} navigate={navigate} />);
  return navigate;
};
const asked = () =>
  new URLSearchParams(
    paths
      .filter((p) => p.startsWith('/transactions?'))
      .at(-1)
      ?.split('?')[1],
  );

test("lists the account's transactions from every month, without typing anything", async () => {
  show({ account_id: 'chk', all: '1' });
  await screen.findByText('Coffee');
  await screen.findByText('Everyday Checking');
  expect(asked().get('account_id')).toBe('chk');
  expect(asked().has('from')).toBe(false);
  expect(screen.queryByText('Type what to look for.')).toBeNull();
  expect(screen.getByRole('link', { name: /Accounts/ }).getAttribute('href')).toBe('#/accounts');
});

test('the account stays when you go to one month, and "All accounts" drops it', async () => {
  const navigate = show({ account_id: 'chk', all: '1', month: '2026-03' });
  await screen.findByText('Coffee');
  fireEvent.click(screen.getByRole('button', { name: 'Show only March 2026' }));
  expect(navigate).toHaveBeenLastCalledWith('activity', { account_id: 'chk', month: '2026-03' });
  fireEvent.click(screen.getByRole('button', { name: 'All accounts' }));
  expect(navigate).toHaveBeenLastCalledWith('activity', { month: '2026-03' });
});

test('one month of an account asks for that month, leaves out the card to check, and leads back to every month', async () => {
  const navigate = show({ account_id: 'chk', month: '2026-03' });
  await screen.findByText('Coffee');
  expect(asked().get('from')).toBe('2026-03-01');
  expect(asked().get('account_id')).toBe('chk');
  expect(screen.queryByText(/to check/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show all months' }));
  expect(navigate).toHaveBeenLastCalledWith('activity', { account_id: 'chk', month: '2026-03', all: '1' });
});

test('an account with nothing says so by name', async () => {
  found = [];
  show({ account_id: 'chk', all: '1' });
  await waitFor(() => screen.getByText(/No transactions from Everyday Checking yet\./));
});

test('without an account, all months still waits for something to look for', async () => {
  show({ all: '1' });
  await screen.findByText('Type what to look for.');
  expect(paths.some((p) => p.startsWith('/transactions?') || p === '/accounts')).toBe(false);
});

test('emptying the search box loads the account again, not "no transactions"', async () => {
  show({ account_id: 'chk', all: '1' });
  await screen.findByText('Coffee');
  found = [];
  const box = screen.getByRole('searchbox');
  fireEvent.change(box, { target: { value: 'zzzz' } });
  await screen.findByText(/Nothing matches/);
  await waitFor(() => expect(asked().get('q')).toBe('zzzz'));
  let answer = (_: unknown) => {};
  found = new Promise((resolve) => (answer = resolve));
  fireEvent.change(box, { target: { value: '' } });
  expect(screen.queryByText(/No transactions/)).toBeNull();
  await waitFor(() => expect(asked().has('q')).toBe(false));
  expect(screen.queryByText(/No transactions/)).toBeNull();
  answer([coffee]);
  await screen.findByText('Coffee');
});
