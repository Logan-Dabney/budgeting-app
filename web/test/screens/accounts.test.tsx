// The Accounts tab: where tapping each account leads.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Accounts from '../../src/screens/Accounts.tsx';

const account = (id: string, name: string, type: string, extra = {}) => ({
  account_id: id,
  item_id: 'bank',
  name,
  type,
  subtype: null,
  mask: null,
  balance_current: 10,
  interest_rate: null,
  provider: 'plaid',
  ...extra,
});

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    if (path === '/items')
      return [{ item_id: 'bank', institution_name: 'Bank', kind: 'bank', provider: 'plaid', last_synced_at: null }];
    if (path === '/accounts')
      return [
        account('chk 1', 'Checking', 'depository'),
        account('card', 'Card', 'credit'),
        account('sf', 'Credit union', 'depository', { provider: 'simplefin' }),
        account('loan', 'Student loan', 'loan'),
        account('inv', 'Brokerage', 'investment'),
        account('odd', 'Something else', 'other'),
      ];
    if (path === '/manual-accounts')
      return {
        kinds: [{ id: 'home', label: 'Home', debt: false }],
        accounts: [
          {
            account_id: 'house',
            name: 'House',
            type: 'other',
            manual_kind: 'home',
            balance_current: 5,
            updated_at: '',
          },
        ],
      };
    return {};
  }),
}));
afterEach(cleanup);

const hrefOf = (name: string) => screen.getByText(name).closest('a')?.getAttribute('href');

test('a bank account or card opens its transactions, whoever it is linked through', async () => {
  render(<Accounts navigate={() => {}} />);
  await screen.findByText('Checking');
  expect(hrefOf('Checking')).toBe('#/activity?account_id=chk+1&all=1');
  expect(hrefOf('Card')).toBe('#/activity?account_id=card&all=1');
  expect(hrefOf('Credit union')).toBe('#/activity?account_id=sf&all=1');
});

test('an account without everyday transactions opens what it has instead', async () => {
  render(<Accounts navigate={() => {}} />);
  await screen.findByText('House');
  expect(hrefOf('Brokerage')).toBe('#/insights?view=invest');
  expect(hrefOf('Student loan')).toBe('#/settings/accounts?from=accounts&edit=loan');
  expect(hrefOf('House')).toBe('#/settings/accounts?from=accounts&edit=house');
  expect(hrefOf('Something else')).toBeUndefined();
});
