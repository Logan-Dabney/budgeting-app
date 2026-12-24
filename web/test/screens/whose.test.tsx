// Mine, yours and ours (issue #131): whose each account is, on Accounts, in Settings > Accounts and in
// Activity. With one person none of it shows.
import { useState } from 'react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Navigate } from '../../src/App.tsx';
import { api } from '../../src/api/client.ts';
import { PeopleContext, PersonContext } from '../../src/hooks/usePerson.ts';
import Accounts from '../../src/screens/Accounts.tsx';
import AccountSetup from '../../src/screens/AccountSetup.tsx';
import Activity from '../../src/screens/Activity.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const ALEX = { id: 1, name: 'Alex' };
const SAM = { id: 2, name: 'Sam' };
const linked = (id: string, person_id: number | null, over = {}) => ({
  account_id: id,
  item_id: 'bank',
  name: id,
  type: 'depository',
  subtype: 'checking',
  balance_current: 100,
  person_id,
  ...over,
});
const txn = (id: string, account_person_id: number | null) => ({
  transaction_id: id,
  date: '2026-12-01',
  name: id,
  merchant_name: id,
  account_name: 'Card',
  account_person_id,
  amount: 25,
  category: 'Shopping',
  category_id: 2,
  splits: [],
  hidden: 0,
});

let answers: Record<string, unknown>;
let calls: { method: string; path: string; body: unknown }[];
let failOn: string;

beforeEach(() => {
  calls = [];
  failOn = '';
  const accounts = [linked('Joint', null), linked('Mine', 1), linked('Visa', 2, { type: 'credit' })];
  const car = {
    account_id: 'car',
    name: 'Car',
    type: 'other',
    manual_kind: 'vehicle',
    balance_current: 9000,
    person_id: 2,
  };
  answers = {
    '/items': [
      { item_id: 'bank', institution_name: 'First Bank', kind: 'bank' },
      { item_id: 'other', institution_name: 'Other Bank', kind: 'bank' },
    ],
    '/accounts': [...accounts, linked('Old savings', null, { item_id: 'other' })],
    '/manual-accounts': {
      accounts: [{ ...car, updated_at: '2026-12-01 10:00:00' }],
      kinds: [{ id: 'vehicle', label: 'Car or vehicle', debt: false }],
      property_types: [],
    },
    '/funds': { funds: [] },
    '/simplefin': { kinds: [], held_accounts: [] },
  };
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ method, path, body: options?.body });
    if (failOn && path.includes(failOn)) throw new Error('offline');
    if (path.startsWith('/transactions?')) return [txn('Coffee', 2), txn('Rent', null)];
    if (method !== 'GET' && path.startsWith('/manual-accounts')) return { account_id: 'new' };
    return answers[path] ?? [];
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** The screen as Alex sees it, with an address that changes as in the app. */
function show(
  Screen: ComponentType<{ params: URLSearchParams; navigate: Navigate }>,
  query = '',
  people = [ALEX, SAM],
) {
  function Shown() {
    const [params, setParams] = useState(new URLSearchParams(query));
    return (
      <PersonContext value={{ ...ALEX, role: 'owner' }}>
        <PeopleContext value={people}>
          <Screen
            params={params}
            navigate={(_tab, next) => setParams(new URLSearchParams(next as Record<string, string>))}
          />
        </PeopleContext>
      </PersonContext>
    );
  }
  return render(<Shown />);
}
const choose = (label: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: 'Whose accounts' })).getByRole('button', { name: label }));
const whoseIn = (sheet: HTMLElement) => within(within(sheet).getByRole('radiogroup', { name: 'Whose is it?' }));

test('Accounts can be narrowed to ours, mine or someone else’s, with their total', async () => {
  show(Accounts);
  await screen.findByText('Joint');
  expect(screen.getAllByText('Sam’s', { selector: '.pill' })).toHaveLength(2);
  expect(screen.getAllByText('Mine', { selector: '.pill' })).toHaveLength(1);
  const total = () => screen.getByText(/^Net across/).parentElement?.textContent;
  expect(total()).toBe('Net across accounts$200.00');

  choose('Sam’s');
  expect(screen.queryByText('Joint')).toBeNull();
  expect(screen.getByText('Visa')).toBeTruthy();
  expect(screen.getByText('Car')).toBeTruthy();
  expect(screen.queryByText('Other Bank')).toBeNull();
  expect(total()).toBe('Net across Sam’s accounts−$100.00');
  choose('Ours');
  expect(screen.getByText('Joint')).toBeTruthy();
  expect(screen.queryByText('Car')).toBeNull();
  choose('All');
  expect(screen.getByText('Car')).toBeTruthy();
});

test('with one person there is no filter, no label and nothing to say, also on an old address', async () => {
  show(Accounts, 'whose=2', [ALEX]);
  await screen.findByText('Joint');
  expect(screen.getByText('Visa')).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Whose accounts' })).toBeNull();
  expect(document.querySelector('.whose-tag')).toBeNull();
  expect(screen.queryByRole('link', { name: /Joint/ })).toBeNull();
  cleanup();
  show(AccountSetup, 'edit=Visa', [ALEX]);
  await screen.findByRole('dialog', { name: 'Visa' });
  expect(screen.queryByText('Whose is it?')).toBeNull();
});

test('a checking account opens a sheet to say whose it is', async () => {
  show(AccountSetup, 'edit=Joint');
  const sheet = await screen.findByRole('dialog', { name: 'Joint' });
  expect(whoseIn(sheet).getByRole('radio', { name: 'Ours' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(whoseIn(sheet).getByRole('radio', { name: 'Sam’s' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([
    { method: 'PUT', path: '/accounts/Joint/person', body: { person_id: 2 } },
  ]);
});

test('Done saves whose it is, and a tap outside asks before dropping it', async () => {
  show(AccountSetup, 'edit=Joint');
  const sheet = await screen.findByRole('dialog', { name: 'Joint' });
  fireEvent.click(whoseIn(sheet).getByRole('radio', { name: 'Mine' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Keep editing' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([
    { method: 'PUT', path: '/accounts/Joint/person', body: { person_id: 1 } },
  ]);
});

test('the way back from an account keeps the filter', async () => {
  show(Accounts, 'whose=2');
  const row = await screen.findByRole('link', { name: /Visa/ });
  expect(row.getAttribute('href')).toBe('#/settings/accounts?from=accounts&whose=2&edit=Visa');
  cleanup();
  show(AccountSetup, 'from=accounts&whose=2&edit=Visa');
  expect((await screen.findByRole('link', { name: /Accounts/ })).getAttribute('href')).toBe('#/accounts?whose=2');
});

test('a card saves whose it is with its rate, and only when that changed', async () => {
  show(AccountSetup, 'edit=Visa');
  let sheet = await screen.findByRole('dialog', { name: 'Visa' });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual(['/accounts/Visa/debt']);
  fireEvent.click(screen.getByRole('button', { name: /Visa/ }));
  sheet = await screen.findByRole('dialog', { name: 'Visa' });
  fireEvent.click(whoseIn(sheet).getByRole('radio', { name: 'Ours' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.at(-5)).toEqual({ method: 'PUT', path: '/accounts/Visa/person', body: { person_id: null } });
});

test('a new account whose label fails to save is not added twice', async () => {
  show(AccountSetup);
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  const sheet = await screen.findByRole('dialog', { name: 'Add an account' });
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Bike' } });
  fireEvent.click(whoseIn(sheet).getByRole('radio', { name: 'Mine' }));
  failOn = '/person';
  fireEvent.submit(sheet.querySelector('form')!);
  await within(sheet).findByText('offline');
  failOn = '';
  fireEvent.submit(sheet.querySelector('form')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([
    'POST /manual-accounts',
    'PUT /accounts/new/person',
    'PUT /manual-accounts/new',
    'PUT /accounts/new/person',
  ]);
});

test('closing the sheet of a new account whose label failed to save still lists it', async () => {
  show(AccountSetup);
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  const sheet = await screen.findByRole('dialog', { name: 'Add an account' });
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Bike' } });
  fireEvent.click(whoseIn(sheet).getByRole('radio', { name: 'Mine' }));
  failOn = '/person';
  fireEvent.submit(sheet.querySelector('form')!);
  await within(sheet).findByText('offline');
  const before = calls.length;
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(calls.slice(before).map((c) => c.path)).toContain('/manual-accounts'));
});

test('Activity asks the server for one person’s, says so when there is nothing, and leaves the list to check alone', async () => {
  show(Activity, 'month=2026-12');
  await screen.findByText('Coffee');
  const asked = () => calls.filter((c) => c.path.startsWith('/transactions?')).at(-1)?.path;
  expect(asked()).not.toMatch(/person=/);
  choose('Sam’s');
  await waitFor(() => expect(asked()).toMatch(/person=2/));
  fireEvent.click(screen.getByText('Coffee'));
  expect(within(screen.getByRole('dialog')).getByText('Sam’s')).toBeTruthy();
  cleanup();

  vi.mocked(api).mockImplementation(async () => []);
  show(Activity, 'month=2026-12&whose=ours');
  await screen.findByText('No transactions on our accounts for December 2026.');
  cleanup();
  show(Activity, 'check=1&whose=2');
  await screen.findByText(/All checked/);
  expect(screen.queryByRole('group', { name: 'Whose accounts' })).toBeNull();
  expect(vi.mocked(api).mock.calls.at(-1)?.[0]).not.toMatch(/person=/);
});
