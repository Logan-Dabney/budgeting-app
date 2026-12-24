// Private accounts (issue #131): who sees an account, in its sheet and when linking, and what tells it apart.
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { AccountPeopleFields } from '../../src/components/AccountPeopleFields.tsx';
import { LeavesOutPrivate } from '../../src/screens/Insights.tsx';
import { ShareFields } from '../../src/components/ShareFields.tsx';
import { WentPrivate } from '../../src/components/WentPrivate.tsx';
import { PeopleContext, PersonContext } from '../../src/hooks/usePerson.ts';
import Accounts from '../../src/screens/Accounts.tsx';
import AccountSetup from '../../src/screens/AccountSetup.tsx';
import Activity from '../../src/screens/Activity.tsx';

let linkOptions: { onSuccess: (token: string, metadata: { institution: null }) => void };
vi.mock('react-plaid-link', () => ({
  usePlaidLink: (options: typeof linkOptions) => {
    linkOptions = options;
    return { open: () => {}, ready: true };
  },
}));
vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const ALEX = { id: 1, name: 'Alex', role: 'owner' as const };
const SAM = { id: 2, name: 'Sam', role: 'member' as const };
const account = (id: string, over = {}) => ({
  account_id: id,
  item_id: 'bank',
  name: id,
  type: 'depository',
  subtype: 'checking',
  balance_current: 100,
  person_id: null,
  added_by: 1,
  private_from: null,
  ...over,
});
const txn = (id: string, over = {}) => ({
  transaction_id: id,
  date: '2026-12-01',
  name: id,
  merchant_name: id,
  account_name: 'Card',
  account_person_id: 1,
  account_private: 0,
  only_you: 0,
  amount: 25,
  category: 'Shopping',
  category_id: 2,
  splits: [],
  hidden: 0,
  ...over,
});

let calls: { method: string; path: string; body: unknown }[];
let answers: Record<string, unknown>;

beforeEach(() => {
  calls = [];
  answers = {
    '/items': [
      { item_id: 'bank', institution_name: 'First Bank', kind: 'bank', linked_by: 1 },
      {
        item_id: 'sams',
        institution_name: 'Sam Bank',
        kind: 'bank',
        linked_by: 2,
        last_error: 'ITEM_LOGIN_REQUIRED: x',
      },
    ],
    '/accounts': [
      account('Joint'),
      account('Gifts', { person_id: 1, private_from: '2026-12-01', balance_current: 40 }),
      account('Visa', { item_id: 'sams', added_by: 2 }),
    ],
    '/manual-accounts': {
      accounts: [],
      kinds: [{ id: 'cash', label: 'Cash', debt: false }],
      property_types: [],
    },
    '/simplefin': { kinds: [], held_accounts: [] },
    '/link/token': { link_token: 'link-1' },
    '/link/exchange': { sync: {} },
    '/funds': { funds: [] },
    '/categories': [
      { id: 2, name: 'Shopping', kind: 'expense' },
      { id: 3, name: 'Food', kind: 'expense' },
    ],
  };
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ method, path, body: options?.body });
    if (method === 'POST' && path === '/manual-accounts') return { account_id: 'new' };
    if (path.startsWith('/transactions?')) return answers.transactions;
    return answers[path] ?? [];
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const show = (screenElement: ReactElement, me: typeof ALEX | typeof SAM = ALEX, people = [ALEX, SAM] as object[]) =>
  render(
    <PersonContext value={me}>
      <PeopleContext value={people as (typeof ALEX)[]}>{screenElement}</PeopleContext>
    </PersonContext>,
  );
const setup = (query = '') => <AccountSetup params={new URLSearchParams(query)} navigate={() => {}} />;
const sent = () => calls.filter((c) => c.method !== 'GET');
const sees = (sheet: HTMLElement, name: string | RegExp = 'Who sees it?') =>
  within(within(sheet).getByRole('radiogroup', { name }));

test('an account you added can be made private, and says what that does', async () => {
  show(setup('edit=Joint'));
  const sheet = await screen.findByRole('dialog', { name: 'Joint' });
  fireEvent.click(sees(sheet).getByRole('radio', { name: 'Only me' }));
  expect(
    within(sheet).getByText(
      /From today, only you see this account.*Sam still sees the earlier ones.*Sam gets an alert/,
    ),
  ).toBeTruthy();
  expect(within(sheet).queryByText('Whose is it?')).toBeNull();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent()).toEqual([{ method: 'PUT', path: '/accounts/Joint/private', body: { private: true } }]);
});

test('shared again, it says its whole history is, and can be everyone’s in the same save', async () => {
  show(setup('edit=Gifts'));
  const sheet = await screen.findByRole('dialog', { name: 'Gifts' });
  expect(within(sheet).getByText(/^Only you see it/)).toBeTruthy();
  fireEvent.click(sees(sheet).getByRole('radio', { name: 'Everyone' }));
  expect(within(sheet).getByText(/Sam sees it with its whole history/)).toBeTruthy();
  fireEvent.click(within(sheet).getByRole('radio', { name: 'Ours' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent()).toEqual([
    { method: 'PUT', path: '/accounts/Gifts/private', body: { private: false } },
    { method: 'PUT', path: '/accounts/Gifts/person', body: { person_id: null } },
  ]);
});

test('an account someone else added has no such choice, and a member is told who could still look', async () => {
  show(setup('edit=Visa'));
  const sheet = await screen.findByRole('dialog', { name: 'Visa' });
  expect(within(sheet).queryByText('Who sees it?')).toBeNull();
  expect(within(sheet).getByText('Whose is it?')).toBeTruthy();
  expect(within(sheet).getByText(/Sam added it, so only Sam can change that/)).toBeTruthy();
  cleanup();
  show(setup('edit=Visa'), SAM);
  const own = await screen.findByRole('dialog', { name: 'Visa' });
  fireEvent.click(sees(own).getByRole('radio', { name: 'Only me' }));
  expect(within(own).getByText(/Alex runs the server and could still look it up/)).toBeTruthy();
});

test('alone, only an account that is still private has the choice', async () => {
  show(setup('edit=Gifts'), ALEX, [ALEX]);
  const sheet = await screen.findByRole('dialog', { name: 'Gifts' });
  expect(sees(sheet).getByRole('radio', { name: 'Only me' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByRole('button', { name: /Joint/ })).toBeNull();
});

test('linking asks who sees the bank first, and remembers it over the bank’s own sign-in page', async () => {
  show(setup());
  fireEvent.click(await screen.findByRole('button', { name: 'Link a bank or card' }));
  let sheet = await screen.findByRole('dialog', { name: 'Link a bank' });
  expect(sent()).toEqual([]);
  fireEvent.click(sees(sheet, 'Who sees this bank?').getByRole('radio', { name: 'Only me' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
  expect(sent()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Link a bank or card' }));
  sheet = await screen.findByRole('dialog', { name: 'Link a bank' });
  fireEvent.click(sees(sheet, 'Who sees this bank?').getByRole('radio', { name: 'Only me' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(JSON.parse(sessionStorage.getItem('budget.pendingLink')!)).toEqual({
    token: 'link-1',
    kind: 'bank',
    onlyMe: true,
  });
  linkOptions.onSuccess('public-1', { institution: null });
  await screen.findByText('Linked.');
  expect(sent().at(-1)).toEqual({
    method: 'POST',
    path: '/link/exchange',
    body: { public_token: 'public-1', kind: 'bank', only_me: true, institution: null },
  });
});

test('with one person linking asks nothing', async () => {
  show(setup(), ALEX, [ALEX]);
  fireEvent.click(await screen.findByRole('button', { name: 'Link a bank or card' }));
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('an account you enter yourself is private from the start', async () => {
  show(setup());
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  const sheet = await screen.findByRole('dialog', { name: 'Add an account' });
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Gift money' } });
  fireEvent.click(sees(sheet).getByRole('radio', { name: 'Only me' }));
  fireEvent.submit(sheet.querySelector('form')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent()).toHaveLength(1);
  expect(sent()[0].body).toMatchObject({ name: 'Gift money', only_me: true });
});

test('a home only you see has no automatic value to turn on', async () => {
  answers['/manual-accounts'] = {
    accounts: [],
    kinds: [{ id: 'property', label: 'Home', debt: false }],
    property_types: ['Condo'],
    home_value_auto: true,
  };
  show(setup());
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  const sheet = await screen.findByRole('dialog', { name: 'Add an account' });
  fireEvent.change(within(sheet).getByRole('combobox'), { target: { value: 'property' } });
  expect(within(sheet).getByLabelText(/^Update the value automatically/)).toBeTruthy();
  fireEvent.click(sees(sheet).getByRole('radio', { name: 'Only me' }));
  expect(within(sheet).queryByLabelText(/^Update the value automatically/)).toBeNull();
  expect(within(sheet).getByText(/doesn’t look up the value of a home only you see/)).toBeTruthy();
});

test('a bank can be unlinked by who linked it, and says who can fix it', async () => {
  show(setup());
  await screen.findByText(/Sam can do that by unlinking it/);
  expect(screen.getAllByRole('button', { name: 'Unlink' })).toHaveLength(1);
  cleanup();
  show(setup(), SAM);
  await screen.findByText(/Unlinking it and linking it again fixes that/);
  expect(screen.getAllByRole('button', { name: 'Unlink' })).toHaveLength(1);
});

test('Accounts marks what only you see, and says the total has it and net worth doesn’t', async () => {
  show(<Accounts params={new URLSearchParams()} navigate={() => {}} />);
  await screen.findByText('Gifts');
  expect(screen.getAllByText('Only you', { selector: '.pill' })).toHaveLength(1);
  expect(screen.getByText(/^Includes \$40.00 in accounts only you see/)).toBeTruthy();
});

test('an account marked as someone else’s, and a home with a mortgage, say what else changes', () => {
  show(
    <AccountPeopleFields
      account={account('Cabin', { person_id: 2 })}
      value={{ personId: 2, onlyMe: true }}
      unlinksMortgage
      onChange={() => {}}
    />,
  );
  expect(screen.getByRole('status').textContent).toMatch(/marked as Sam’s.*marked as yours.*unlinks its mortgage/);
});

test('cards that count shared accounts say so to who has private ones, and to nobody else', async () => {
  show(<LeavesOutPrivate />);
  await screen.findByText(/^Leaves out accounts only you see/);
  cleanup();
  answers['/accounts'] = [account('Joint')];
  calls = [];
  show(<LeavesOutPrivate />);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(screen.queryByText(/Leaves out/)).toBeNull();
});

test('a charge everyone saw before its account went private isn’t marked as only yours', async () => {
  answers.transactions = [txn('Coffee', { account_private: 1, stays_shared: 1 })];
  show(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText('Coffee'));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).queryByText('Only you')).toBeNull();
  expect(within(sheet).queryByText(/from an account only you see/)).toBeNull();
});

test('Activity marks a private charge, and offers no rule for it', async () => {
  answers.transactions = [txn('Coffee'), txn('Secret', { account_private: 1, only_you: 1 })];
  show(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  await screen.findByText('Secret');
  expect(screen.getAllByText(/Only you ·/)).toHaveLength(1);
  for (const [name, offers] of [
    ['Coffee', 1],
    ['Secret', 0],
  ] as const) {
    fireEvent.click(screen.getByText(name));
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(await within(sheet).findByLabelText('Category'), { target: { value: '3' } });
    expect(within(sheet).queryAllByLabelText(/^Always put/)).toHaveLength(offers);
    fireEvent.change(within(sheet).getByLabelText('Category'), { target: { value: '2' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
});

test('a charge shared from someone’s private account names it, and only they can stop sharing it', () => {
  const sam = { person_id: 2, name: 'Sam', their_percent: 50 } as never;
  const fields = (paidBy: number) => (
    <ShareFields
      charge={{ paidBy, myId: 1, amount: 60 }}
      people={[sam]}
      pick={{ personId: 2, part: 'usual', text: '' }}
      fromPrivate
      onChange={() => {}}
    />
  );
  render(fields(2));
  expect(screen.queryByRole('radio', { name: 'No' })).toBeNull();
  expect(screen.getByText(/only Sam can stop sharing it/)).toBeTruthy();
  cleanup();
  render(fields(1));
  expect(screen.getByRole('radio', { name: 'No' })).toBeTruthy();
});

test('a change in net worth says who made an account private', () => {
  render(<WentPrivate accounts={[{ person: 'Sam', date: '2026-12-22' }]} />);
  expect(screen.getByText(/Sam made an account private on Dec 22/)).toBeTruthy();
  cleanup();
  const twice = { person: 'Sam', date: '2026-12-22' };
  render(<WentPrivate accounts={[twice, twice]} />);
  expect(screen.getByText(/^Sam made 2 accounts private/)).toBeTruthy();
  cleanup();
  expect(render(<WentPrivate accounts={[]} />).container.textContent).toBe('');
});
