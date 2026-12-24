// Who owes whom (issue #131): sharing a charge in Activity, one or several, and what you owe each other on
// Budget and its own screen. With one person none of it shows.
import { useState } from 'react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CostShare, SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../../src/App.tsx';
import { api } from '../../src/api/client.ts';
import { PeopleContext, PersonContext } from '../../src/hooks/usePerson.ts';
import { localToday } from '../../src/utils/dates.ts';
import Activity from '../../src/screens/Activity.tsx';
import Budget from '../../src/screens/Budget.tsx';
import Shared from '../../src/screens/Shared.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const ALEX = { id: 1, name: 'Alex' };
const SAM = { id: 2, name: 'Sam' };
const KIM = { id: 3, name: 'Kim' };
const balance = (over: Partial<SharedBalance> = {}): SharedBalance => ({
  person_id: 2,
  name: 'Sam',
  balance: 0,
  used: false,
  their_percent: 50,
  ...over,
});
const txn = (name: string, account_person_id: number | null, over = {}) => ({
  transaction_id: name,
  date: '2026-12-01',
  name,
  merchant_name: name,
  account_name: 'Card',
  account_person_id,
  amount: 25.01,
  category: 'Shopping',
  category_id: 2,
  category_source: 'user',
  splits: [],
  hidden: 0,
  ...over,
});
const entry = (over: Partial<SharedEntry>): SharedEntry => ({
  kind: 'cost',
  id: 1,
  name: 'Dinner',
  date: '2026-12-01',
  transaction_id: 't',
  paid_by: 1,
  charge_amount: 90,
  amount: 45,
  ...over,
});

let calls: { method: string; path: string; body: unknown }[];
let txns: ReturnType<typeof txn>[];
let balances: SharedBalance[];
let entries: SharedEntry[];
let failOn: string;
let restored: number; // how many the server says Undo put back
const PAYMENT = { from_id: 2, to_id: 1, amount: 5, paid_on: '2026-12-01' };
let owed: unknown[];
// How the server says a charge was shared before a change.
let wasShared: CostShare | null;
const sent = () => calls.filter((c) => c.method !== 'GET').map(({ method, path, body }) => [method, path, body]);

beforeEach(() => {
  calls = [];
  failOn = '';
  restored = 1;
  wasShared = null;
  txns = [];
  entries = [];
  owed = [];
  balances = [balance()];
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    const body = options?.body as { person_id?: number | null; share?: unknown } | undefined;
    calls.push({ method, path, body });
    if (failOn && method !== 'GET' && path.includes(failOn)) throw new Error('offline');
    if (path.startsWith('/transactions?')) return txns;
    if (path.endsWith('/share'))
      return {
        share: body?.person_id ? { paid_by: 1, owed_by: 2, percent: 50, fixed_amount: null, amount: 12.5 } : null,
        before: { transaction_id: 'Coffee', share: wasShared },
      };
    if (path === '/transactions/restore') return { restored };
    if (path.startsWith('/shared/payments/') && method === 'DELETE') return { removed: 7, payment: PAYMENT };
    if (method === 'DELETE') return { removed: 1, before: { transaction_id: 't', share: wasShared } };
    if (path === '/transactions' && method === 'PATCH')
      return {
        changed: 1,
        kept: 0,
        missing: 0,
        not_shared: 1,
        before: [{ transaction_id: 'Coffee', share: wasShared }],
      };
    if (path === '/categories')
      return [
        { id: 2, name: 'Shopping', kind: 'expense' },
        { id: 3, name: 'Transfers', kind: 'transfer' },
      ];
    if (path === '/shared') return balances;
    if (path === '/owed') return owed;
    if (path.startsWith('/owed/') && method !== 'GET') return owed[0];
    if (path.startsWith('/shared/')) return method === 'GET' ? entries : { id: 77 };
    if (path.startsWith('/summary')) return { month: '2026-12', budgeted: 0, categories: [], carried: 0 };
    if (path === '/funds') return { funds: [], goals: [] };
    if (path === '/manual-accounts') return { accounts: [] };
    if (path.startsWith('/transactions/to-check')) return [];
    if (path.startsWith('/rules/preview')) return { matches: 0, by_hand: 0 };
    return [];
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

let went: unknown[][];
function show(
  Screen: ComponentType<{ params: URLSearchParams; navigate: Navigate }>,
  query = '',
  people = [ALEX, SAM],
) {
  went = [];
  function Shown() {
    const [params, setParams] = useState(new URLSearchParams(query));
    const navigate: Navigate = (tab, next) => {
      went.push([tab, next]);
      setParams(new URLSearchParams(next as Record<string, string>));
    };
    return (
      <PersonContext value={{ ...ALEX, role: 'owner' }}>
        <PeopleContext value={people}>
          <Screen params={params} navigate={navigate} />
        </PeopleContext>
      </PersonContext>
    );
  }
  return render(<Shown />);
}
const openRow = async (name: string) => {
  fireEvent.click((await screen.findByText(name, { selector: '.txn-name' })).closest('button')!);
  return within(await screen.findByRole('dialog'));
};
// "Share with Sam" is folded until something is shared.
const unfold = (sheet: Dialog) => {
  const fold = sheet.getByRole('button', { name: /^Share with/ });
  if (fold.getAttribute('aria-expanded') === 'false') fireEvent.click(fold);
};
type Dialog = Awaited<ReturnType<typeof openRow>>;
const pick = (sheet: Dialog, label: string) => {
  unfold(sheet);
  fireEvent.click(sheet.getByRole('radio', { name: label }));
};
const save = (sheet: Dialog) => sheet.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

test('half of a charge you paid: what each pays, saved with the sheet, and Undo', async () => {
  txns = [txn('Coffee', 1)];
  show(Activity);
  const sheet = await openRow('Coffee');
  expect(sheet.queryByRole('radiogroup')).toBeNull();
  unfold(sheet);
  expect(sheet.getByRole('radio', { name: 'No' }).getAttribute('aria-checked')).toBe('true');
  expect(save(sheet).disabled).toBe(true);
  pick(sheet, 'Half');
  expect(sheet.getByText('Sam owes you').nextSibling?.textContent).toBe('$12.50');
  expect(sheet.getByText('Your part').nextSibling?.textContent).toBe('$12.51');
  fireEvent.click(save(sheet));
  await screen.findByText('Shared: Sam’s part $12.50.');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(sent()).toEqual([
    ['PUT', '/transactions/Coffee/share', { person_id: 2, percent: 50 }],
    ['POST', '/transactions/restore', { transactions: [{ transaction_id: 'Coffee', share: null }] }],
  ]);
});

test('another amount: at most the household’s part of it, and Undo puts back what the server had', async () => {
  // A friend owes 5.01 of it.
  const mine = { id: 1, category_id: 2, amount: 20, counted: 20, paid_back: 0, owed_by: null };
  const friends = { ...mine, id: 2, amount: 5.01, counted: 0, owed_by: 'Friend' };
  const share = { paid_by: 1, owed_by: 2, percent: null, fixed_amount: 8, amount: 8 };
  txns = [txn('Coffee', 1, { splits: [mine, friends], share })];
  // Someone else changed it since the list loaded: Undo goes back to that.
  wasShared = { ...share, fixed_amount: 9, amount: 9 };
  show(Activity);
  expect((await screen.findByText(/Sam’s part \$8\.00/)).textContent).toContain('Sam’s part $8.00');
  const sheet = await openRow('Coffee');
  expect(sheet.getByRole('radio', { name: 'Other' }).getAttribute('aria-checked')).toBe('true');
  const amount = sheet.getByLabelText('Sam’s part') as HTMLInputElement;
  expect(amount.value).toBe('8.00');
  fireEvent.change(amount, { target: { value: '20.01' } });
  expect(sheet.getByText('At most $20.00.')).toBeTruthy();
  expect(save(sheet).disabled).toBe(true);
  fireEvent.change(amount, { target: { value: '20' } });
  fireEvent.click(save(sheet));
  await screen.findByText(/^Shared:/);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(sent().map((c) => c[2])).toEqual([
    { person_id: 2, amount: 20 },
    { transactions: [{ transaction_id: 'Coffee', share: wasShared }] },
  ]);
});

test('a charge Sam paid is seen from your side, with the usual split the other way round', async () => {
  balances = [balance({ their_percent: 40 })];
  txns = [txn('Gas', 2, { amount: 10 }), txn('Refund', 2, { amount: -10 })];
  show(Activity);
  let sheet = await openRow('Gas');
  pick(sheet, '60%');
  expect(sheet.getByText('You owe Sam').nextSibling?.textContent).toBe('$6.00');
  expect(sheet.getByText('Sam’s part').nextSibling?.textContent).toBe('$4.00');
  fireEvent.click(save(sheet));
  await screen.findByText(/^Shared:/);
  expect(sent()).toEqual([['PUT', '/transactions/Gas/share', { person_id: 2, percent: 60 }]]);
  sheet = await openRow('Refund');
  pick(sheet, 'All');
  expect(sheet.getByText('Comes off what you owe Sam').nextSibling?.textContent).toBe('$10.00');
});

test('what can’t be shared doesn’t offer it', async () => {
  txns = [
    txn('Ours', null),
    txn('Transfer', 1, { category_id: 3, category: 'Transfers' }),
    txn('Hidden', 1, { hidden: 1 }),
    txn('Theirs', 2, { share: { paid_by: 2, owed_by: 3, percent: 50, fixed_amount: null, amount: 12.5 } }),
  ];
  balances = [balance(), balance({ person_id: 3, name: 'Kim' })];
  show(Activity, '', [ALEX, SAM, KIM]);
  expect((await screen.findByText(/Kim’s part \$12\.50/)).textContent).toBeTruthy();
  for (const name of ['Ours', 'Transfer', 'Hidden', 'Theirs']) {
    const sheet = await openRow(name);
    if (name === 'Ours') unfold(sheet);
    else expect(sheet.queryByRole('button', { name: /^Share with/ })).toBeNull();
    expect(sheet.queryByRole('radiogroup')).toBeNull();
    expect(Boolean(sheet.queryByText(/account that is everyone’s/))).toBe(name === 'Ours');
    if (name === 'Transfer') {
      // Given a spending category, it can be.
      fireEvent.change(sheet.getByLabelText('Category'), { target: { value: '2' } });
      unfold(sheet);
      expect(sheet.getByRole('radiogroup')).toBeTruthy();
      fireEvent.change(sheet.getByLabelText('Category'), { target: { value: '3' } });
    }
    fireEvent.click(sheet.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
});

test('with three people you pick who with, and with one nothing about it shows or is asked', async () => {
  txns = [txn('Coffee', 1)];
  balances = [balance(), balance({ person_id: 3, name: 'Kim' })];
  show(Activity, '', [ALEX, SAM, KIM]);
  const sheet = await openRow('Coffee');
  unfold(sheet);
  fireEvent.change(sheet.getByLabelText('Share with'), { target: { value: '3' } });
  // Who, without how much, is nothing to save yet.
  expect(save(sheet).disabled).toBe(true);
  pick(sheet, 'All');
  fireEvent.click(save(sheet));
  await waitFor(() => expect(sent()).toEqual([['PUT', '/transactions/Coffee/share', { person_id: 3, percent: 100 }]]));

  cleanup();
  calls = [];
  show(Activity, '', [ALEX]);
  expect((await openRow('Coffee')).queryByRole('radiogroup')).toBeNull();
  expect(calls.some((c) => c.path === '/shared')).toBe(false);
});

test('several at once: shared the usual way, with how many couldn’t be, and Undo', async () => {
  txns = [txn('Coffee', 1), txn('Ours', null)];
  // Sam shared it since the list loaded: Undo goes back to that, not to what the list says.
  wasShared = { paid_by: 1, owed_by: 2, percent: 30, fixed_amount: null, amount: 7.5 };
  show(Activity, 'select=1');
  fireEvent.click(await screen.findByRole('button', { name: 'Select all 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  const sheet = within(await screen.findByRole('dialog'));
  fireEvent.change(sheet.getByLabelText('Share with Sam'), { target: { value: '2 usual' } });
  fireEvent.click(sheet.getByRole('button', { name: 'Change 2' }));
  await screen.findByText(/Changed 1 transaction\. 1 couldn’t be shared/);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as they were.');
  expect(sent()).toEqual([
    ['PATCH', '/transactions', { ids: ['Coffee', 'Ours'], share: { person_id: 2, part: 'usual' } }],
    ['POST', '/transactions/restore', { transactions: [{ transaction_id: 'Coffee', share: wasShared }] }],
  ]);
});

test('Budget shows what is owed once something was shared, with the newest charges and settling up', async () => {
  show(Budget);
  await screen.findByText('Spending by category');
  await waitFor(() => expect(calls.some((c) => c.path === '/shared')).toBe(true));
  expect(screen.queryByText(/owes you|are even/)).toBeNull();
  cleanup();

  balances = [balance({ used: true, balance: 84.5 })];
  entries = [1, 2, 3, 4].map((id) => entry({ id, name: `Dinner ${id}` }));
  show(Budget);
  await screen.findByText('Dinner 3');
  expect(screen.getByRole('button', { name: /Sam owes you\s*\$84\.50/ })).toBeTruthy();
  expect(screen.queryByText('Dinner 4')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Settle up' }));
  const sheet = within(await screen.findByRole('dialog'));
  const amount = sheet.getByLabelText('Amount') as HTMLInputElement;
  expect(amount.value).toBe('84.50');
  fireEvent.change(amount, { target: { value: '84.51' } });
  expect((sheet.getByRole('button', { name: 'Sam paid me' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(amount, { target: { value: '40' } });
  fireEvent.click(sheet.getByRole('button', { name: 'Sam paid me' }));
  await screen.findByText('Noted: Sam paid you $40.00.');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(sent()).toEqual([
    ['POST', '/shared/2/payments', { from_id: 2, amount: 40, paid_on: localToday() }],
    ['DELETE', '/shared/payments/77', undefined],
  ]);
  // Closing it untouched notes nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Settle up' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent()).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'See all 4' }));
  expect(went).toEqual([['shared', { person: 2 }]]);
});

test('everything between you: who paid, taking one off, one that is gone, and the usual split', async () => {
  balances = [balance({ used: true, balance: -20 })];
  entries = [
    entry({ kind: 'payment', id: 7, name: null, transaction_id: null, charge_amount: null, paid_by: 2, amount: -5 }),
    entry({ id: 9, name: 'Dinner' }),
    entry({ id: 8, name: 'Old gas', transaction_id: null, charge_amount: null, paid_by: 2, amount: -15 }),
  ];
  show(Shared, 'person=2');
  await screen.findByText('You owe Sam');
  let sheet = await openRow('Payment');
  failOn = '/shared/payments';
  fireEvent.click(sheet.getByRole('button', { name: 'Remove this payment' }));
  await sheet.findByText(/offline/);
  failOn = '';
  fireEvent.click(sheet.getByRole('button', { name: 'Remove this payment' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');

  sheet = await openRow('Dinner');
  fireEvent.click(sheet.getByRole('button', { name: 'Stop sharing it' }));
  await screen.findByText('Not shared any more.');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');

  // One that can't be shared again asks first.
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  sheet = await openRow('Old gas');
  expect(sheet.getByText(/isn’t in the app any more/)).toBeTruthy();
  expect(sheet.queryByRole('button', { name: 'See it in Activity' })).toBeNull();
  fireEvent.click(sheet.getByRole('button', { name: 'Stop sharing it' }));
  expect(calls.some((c) => c.path === '/shared/costs/8')).toBe(false);
  fireEvent.click(sheet.getByRole('button', { name: 'Stop sharing it' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(confirm).toHaveBeenCalledTimes(2);

  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  sheet = within(await screen.findByRole('dialog'));
  const percent = sheet.getByLabelText('Sam’s part, in percent');
  fireEvent.change(percent, { target: { value: '0' } });
  expect(save(sheet).disabled).toBe(true);
  fireEvent.change(percent, { target: { value: '40' } });
  expect(sheet.getByText(/^Yours is 60%/)).toBeTruthy();
  fireEvent.click(save(sheet));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent()).toEqual([
    ['DELETE', '/shared/payments/7', undefined],
    ['DELETE', '/shared/payments/7', undefined],
    ['POST', '/shared/payments/restore', PAYMENT],
    ['DELETE', '/shared/costs/9', undefined],
    ['POST', '/transactions/restore', { transactions: [{ transaction_id: 't', share: null }] }],
    ['DELETE', '/shared/costs/8', undefined],
    ['PUT', '/shared/2/split', { percent: 40 }],
  ]);
});

test('an old link to someone who left says so', async () => {
  show(Shared, 'person=9');
  await screen.findByText('They don’t use the app any more.');
});

test('of a split charge only the spending is shared, not the cash back', async () => {
  const part = { id: 1, category_id: 2, amount: 15, counted: 15, paid_back: 0, owed_by: null };
  txns = [txn('Costco', 1, { splits: [part, { ...part, id: 2, category_id: 3, amount: 10.01, counted: 10.01 }] })];
  show(Activity);
  const sheet = await openRow('Costco');
  pick(sheet, 'Half');
  expect(sheet.getByText('Sam owes you').nextSibling?.textContent).toBe('$7.50');
});

test('a friend’s part you stop expecting is yours to share: Budget asks for the balance again', async () => {
  balances = [balance({ used: true, balance: 45 })];
  owed = [
    {
      split_id: 5,
      transaction_id: 't',
      date: '2026-12-01',
      name: 'Dinner',
      owed_by: 'Friend',
      amount: 30,
      paid_back: 0,
      remaining: 30,
      closed_on: null,
    },
  ];
  show(Budget);
  fireEvent.click((await screen.findByText('Friend', { selector: '.txn-name' })).closest('button')!);
  balances = [balance({ used: true, balance: 60 })];
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop expecting it' }));
  await screen.findByText('$60.00');
});

test('an Undo that the server couldn’t do says so', async () => {
  txns = [txn('Coffee', 1)];
  restored = 0;
  show(Activity);
  const sheet = await openRow('Coffee');
  pick(sheet, 'Half');
  fireEvent.click(save(sheet));
  await screen.findByText(/^Shared:/);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText(/^Couldn't undo all of it: how it is shared/);
});

test('a shared charge is seen from who paid it, also when its account is someone else’s by now', async () => {
  txns = [txn('Coffee', 2, { share: { paid_by: 1, owed_by: 2, percent: 50, fixed_amount: null, amount: 12.5 } })];
  show(Activity);
  expect((await openRow('Coffee')).getByText('Sam owes you')).toBeTruthy();
});

test('a payment refused because the balance turned round loads the balance again', async () => {
  balances = [balance({ used: true, balance: 50 })];
  show(Shared, 'person=2');
  fireEvent.click(await screen.findByRole('button', { name: 'Settle up' }));
  const sheet = within(await screen.findByRole('dialog'));
  failOn = '/payments';
  balances = [balance({ used: true, balance: -100 })];
  fireEvent.click(sheet.getByRole('button', { name: 'Sam paid me' }));
  await sheet.findByText('You owe Sam $100.00.');
  expect(sheet.getByText(/offline/)).toBeTruthy();
  expect(sheet.getByRole('button', { name: 'I paid Sam' })).toBeTruthy();
});
