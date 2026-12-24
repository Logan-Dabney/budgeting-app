// Settings › Accounts: the way from an account you added to its transactions.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AccountSetup from '../../src/screens/AccountSetup.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    if (path === '/manual-accounts')
      return {
        kinds: [{ id: 'cash', label: 'Cash', debt: false }],
        accounts: [
          {
            account_id: 'cash',
            name: 'Wallet',
            type: 'depository',
            manual_kind: 'cash',
            balance_current: 140,
            updated_at: '2026-12-05 03:00:00',
          },
          {
            account_id: 'car',
            name: 'Civic',
            type: 'other',
            manual_kind: 'cash',
            balance_current: 9000,
            updated_at: '2026-12-05 03:00:00',
          },
        ],
        property_types: [],
      };
    return path === '/items' || path === '/accounts' ? [] : {};
  }),
}));
afterEach(cleanup);

const open = async (id: string) => {
  render(<AccountSetup params={new URLSearchParams({ edit: id })} navigate={() => {}} />);
  return screen.findByLabelText("What it's worth");
};
const link = () => screen.queryByRole('link', { name: 'See its transactions' });

test('it is there until you change something, which leaving would drop', async () => {
  const worth = await open('cash');
  expect(link()!.getAttribute('href')).toBe('#/activity?account_id=cash&all=1');
  fireEvent.change(worth, { target: { value: '999' } });
  expect(link()).toBeNull();
});

test('a car has no transactions to see', async () => {
  await open('car');
  expect(link()).toBeNull();
});
