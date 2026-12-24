// Linking through SimpleFIN and looking after its accounts.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import AccountSetup from '../../src/screens/AccountSetup.tsx';
import Accounts from '../../src/screens/Accounts.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const KINDS = [
  { id: 'checking', label: 'Checking', type: 'depository', subtype: 'checking' },
  { id: 'card', label: 'Credit card', type: 'credit', subtype: 'credit card' },
  { id: 'loan', label: 'Loan', type: 'loan', subtype: 'loan' },
];
const account = (id: string, over = {}) => ({
  account_id: id,
  item_id: 'simplefin',
  name: id,
  type: 'depository',
  subtype: 'checking',
  balance_current: 100,
  institution_name: 'First Bank',
  provider: 'simplefin',
  sync_error: null,
  missing_since: null,
  person_id: null,
  ...over,
});

let answers: Record<string, unknown>;
let calls: { method: string; path: string; body: unknown }[];
let onCall: (method: string, path: string, body: Record<string, unknown>) => unknown;

beforeEach(() => {
  calls = [];
  onCall = () => ({});
  answers = {
    '/items': [{ item_id: 'simplefin', institution_name: 'SimpleFIN', kind: 'bank', provider: 'simplefin' }],
    '/accounts': [],
    '/manual-accounts': { accounts: [], kinds: [], property_types: [] },
    '/simplefin': { kinds: KINDS, held_accounts: [] },
  };
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (!options?.method) return answers[path];
    calls.push({ method: options.method, path, body: options.body });
    return onCall(options.method, path, options.body as Record<string, unknown>);
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});
const show = () => render(<AccountSetup navigate={() => {}} params={new URLSearchParams()} />);

test('pasting a setup token links SimpleFIN, and an error keeps the sheet and the token', async () => {
  answers['/items'] = [];
  show();
  fireEvent.click(await screen.findByRole('button', { name: /Link with SimpleFIN/ }));
  const sheet = within(screen.getByRole('dialog'));
  const link = sheet.getByRole('button', { name: 'Link' }) as HTMLButtonElement;
  expect(link.disabled).toBe(true);
  fireEvent.change(sheet.getByLabelText('Setup token'), { target: { value: ' abc ' } });
  onCall = () => {
    throw new ApiError(400, 'That token was used already.');
  };
  fireEvent.click(link);
  await sheet.findByText('That token was used already.');
  onCall = () => ({ item_id: 'simplefin', sync: { added: 2, removed: 0, error: 'Bank B: sign in' } });
  fireEvent.click(link);
  await screen.findByText(/^Linked, with a problem: Bank B: sign in\. Check what each account is/);
  expect(screen.queryByRole('dialog')).toBeNull();
  // The message is above what was tapped: it comes into view and has the focus, not the closed sheet's button.
  await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Linked, with a problem/));
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(document.activeElement);
  expect(calls.at(-1)).toEqual({ method: 'POST', path: '/link/simplefin', body: { setup_token: 'abc' } });
});

test('accounts are listed by bank, with what is wrong', async () => {
  answers['/accounts'] = [
    account('Checking A'),
    account('Card B', { institution_name: 'Second Bank', sync_error: 'Second Bank: sign in again.' }),
    account('Card C', { institution_name: 'Second Bank', sync_error: 'Second Bank: sign in again.' }),
    account('Old D', { missing_since: '2026-12-01' }),
  ];
  show();
  await screen.findByRole('heading', { name: 'First Bank' });
  screen.getByRole('heading', { name: 'Second Bank' });
  expect(screen.getAllByText(/not updating/)).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /^Card C/ }));
  within(screen.getByRole('dialog')).getByText('Second Bank: sign in again.');
  screen.getByText(/no longer sent by SimpleFIN/);
  // Linked once is enough: the button to link it is gone.
  expect(screen.queryByRole('button', { name: /Link with SimpleFIN/ })).toBeNull();
});

test('changing what an account is asks before its transactions go, then saves the rate too', async () => {
  answers['/accounts'] = [account('Car')];
  onCall = (method, path, body) => {
    if (path.endsWith('/kind') && !body.remove_transactions) throw new ApiError(409, 'This removes the 3 synced.');
    return {};
  };
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Car/ }));
  const sheet = within(screen.getByRole('dialog'));
  expect(sheet.queryByLabelText(/APR/)).toBeNull();
  fireEvent.change(sheet.getByLabelText('What is it?'), { target: { value: 'loan' } });
  fireEvent.change(sheet.getByLabelText(/APR/), { target: { value: '6.5' } });
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(calls).toHaveLength(1);
  await waitFor(() => expect((sheet.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.slice(2).map((c) => [c.path, c.body])).toEqual([
    ['/accounts/Car/kind', { kind: 'loan', remove_transactions: true }],
    ['/accounts/Car/debt', { interest_rate: '6.5', min_payment: '' }],
  ]);
});

test('an account SimpleFIN stopped sending can be removed', async () => {
  answers['/accounts'] = [account('Old', { missing_since: '2026-12-01' }), account('Here')];
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Here/ }));
  expect(screen.queryByRole('button', { name: 'Remove account' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  fireEvent.click(screen.getByRole('button', { name: /^Old/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove account' }));
  await waitFor(() => expect(calls).toEqual([{ method: 'DELETE', path: '/simplefin/accounts/Old', body: undefined }]));
});

test('an account that came back is asked about, and the answer is sent', async () => {
  answers['/simplefin'] = {
    kinds: KINDS,
    held_accounts: [
      {
        held_id: 'h1',
        name: 'Checking 2',
        institution_name: 'First Bank',
        balance: 90,
        choices: [{ account_id: 'old', name: 'Checking', type: 'depository', balance_current: 100 }],
      },
    ],
  };
  onCall = () => ({ skipped: 'Asked too often.' });
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  show();
  const yes = await screen.findByRole('button', { name: /Yes, it’s Checking/ });
  fireEvent.click(yes);
  expect(calls).toEqual([]);
  fireEvent.click(yes);
  await screen.findByText('Checking carries on. Its balance and transactions come with the next sync.');
  expect(calls).toEqual([{ method: 'POST', path: '/simplefin/held/h1', body: { account_id: 'old' } }]);
});

test('a new token can be pasted when SimpleFIN stops accepting the old one', async () => {
  answers['/items'] = [
    { item_id: 'simplefin', institution_name: 'SimpleFIN', provider: 'simplefin', last_error: 'No longer accepted.' },
  ];
  onCall = () => ({ sync: { skipped: 'Asked too often.' } });
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Paste a new setup token' }));
  fireEvent.change(screen.getByLabelText('Setup token'), { target: { value: 'new' } });
  fireEvent.click(screen.getByRole('button', { name: 'Link' }));
  await screen.findByText('Linked, but nothing came in yet: Asked too often.');
});

test('one that may have come back is not offered for removal', async () => {
  answers['/accounts'] = [account('Old', { missing_since: '2026-12-01' })];
  answers['/simplefin'] = {
    kinds: KINDS,
    held_accounts: [
      {
        held_id: 'h',
        name: 'New',
        institution_name: 'First Bank',
        balance: 1,
        choices: [{ account_id: 'Old', name: 'Old' }],
      },
    ],
  };
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Old/ }));
  screen.getByText(/It may have come back as a new one/);
  expect(screen.queryByRole('button', { name: 'Remove account' })).toBeNull();
});

test('unlinking says it covers every bank, and never sends you to Plaid', async () => {
  onCall = () => {
    throw new ApiError(500, 'Broken');
  };
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
  await screen.findByText('Broken');
  expect(confirm.mock.calls).toEqual([[expect.stringMatching(/Every bank linked through it/)]]);
});

test('the Accounts tab gives each SimpleFIN bank its card, and Sync says when it was too soon', async () => {
  answers['/accounts'] = [account('A'), account('B', { institution_name: 'Second Bank' })];
  answers['/items'] = [
    { item_id: 'simplefin', institution_name: 'SimpleFIN', provider: 'simplefin', last_error: 'B: sign in again.' },
  ];
  onCall = () => ({ SimpleFIN: { skipped: 'Try again in 40 minutes.' } });
  render(<Accounts navigate={() => {}} params={new URLSearchParams()} />);
  await screen.findByRole('button', { name: /First Bank/ });
  screen.getByRole('button', { name: /Second Bank/ });
  expect(screen.getAllByText(/B: sign in again/)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
  await screen.findByText('Try again in 40 minutes.');
});
