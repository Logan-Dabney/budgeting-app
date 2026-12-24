// Importing another budgeting app's export: the sheet recognizes the file, shows where its accounts
// and categories go, and sends what you chose.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ImportSheet } from '../../src/components/ImportSheet.tsx';
import type { AppImportChoices, AppImportPreview, ImportPreview } from '../../../shared/types/imports.ts';

const preview: AppImportPreview = {
  app: 'ynab',
  dateOrder: 'mdy',
  accounts: [
    { name: 'Checking', transactions: 40, accountId: 'chk', linkedFrom: null },
    { name: 'Old Card', transactions: 7, accountId: null, linkedFrom: null },
  ],
  into: [
    { accountId: 'chk', name: 'Checking', mask: '1111', needsSync: false },
    { accountId: 'new', name: 'New Bank', mask: null, needsSync: true },
  ],
  categories: [
    {
      key: 'Fun: Gifts',
      name: 'Gifts',
      group: 'Fun',
      transfer: false,
      transactions: 9,
      kind: 'expense',
      target: { to: 'auto' },
    },
    {
      key: 'E: Groceries',
      name: 'Groceries',
      group: 'E',
      transfer: false,
      transactions: 20,
      kind: 'expense',
      target: { to: 'category', categoryId: 3 },
    },
  ],
  counts: { new: 39, duplicate: 1, linked: 0, unreadable: 0, skipped: 1 },
  rows: [{ line: 2, date: '2024-06-30', name: 'King Soopers', amount: 84.23, status: 'new', account: 'Checking' }],
};
const bankPreview: ImportPreview = {
  format: 'csv',
  headers: ['Date', 'Payee', 'Amount'],
  columnMap: { date: 0, description: 1, amount: 2, debit: null, credit: null, dateOrder: 'mdy', moneyOut: 'negative' },
  linkedFrom: null,
  counts: { new: 1, duplicate: 0, linked: 0, unreadable: 0 },
  rows: [],
};

let answer: AppImportPreview | null = preview;
let fails: string | null = null;
let wait: Promise<void> | null = null;
let categoriesFail = false;
const calls: { path: string; body: { text: string; choices: AppImportChoices } | string }[] = [];
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { text?: string }) => {
    if (path === '/categories' && categoriesFail) throw new Error('No categories');
    if (path === '/categories')
      return [
        { id: 3, name: 'Groceries', kind: 'expense' },
        { id: 5, name: 'Shopping', kind: 'expense' },
      ];
    const isApp = path.startsWith('/imports/app');
    calls.push({ path, body: isApp ? JSON.parse(options!.text!) : options!.text! });
    if (wait) await wait;
    if (fails) throw new Error(fails);
    if (path === '/imports/app/preview') return answer;
    if (path === '/imports/app') return { added: 39, newCategories: 1, counts: preview.counts };
    return bankPreview;
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  answer = preview;
  fails = null;
  wait = null;
  categoriesFail = false;
});

const fileInput = () => screen.getByLabelText('File from your bank or another app') as HTMLInputElement;
async function pick(onImported = vi.fn(), text = 'the file', onClose = () => {}) {
  render(
    <ImportSheet accounts={[{ account_id: 'chk', name: 'Checking' }]} onClose={onClose} onImported={onImported} />,
  );
  const file = new File([text], 'Register.csv', { type: 'text/csv' });
  fireEvent.change(fileInput(), { target: { files: [file] } });
  return onImported;
}
const select = (name: RegExp) => screen.getByLabelText(name) as HTMLSelectElement;

test('an export shows its accounts and categories, and sends what you chose', async () => {
  const onImported = await pick();
  await screen.findByText(/export from YNAB/);
  // Its accounts replace the one picker for a bank file.
  expect(screen.queryByLabelText('Into')).toBeNull();
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  expect(select(/Groceries/).value).toBe('3');
  expect(select(/Gifts/).value).toBe('auto');
  fireEvent.change(select(/Gifts/), { target: { value: 'new-expense' } });
  fireEvent.change(select(/Groceries/), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add 39 transactions' }));
  await waitFor(() => expect(onImported).toHaveBeenCalledWith(39, 1));
  expect(calls.at(-1)).toEqual({
    path: '/imports/app',
    body: {
      text: 'the file',
      choices: {
        dateOrder: 'mdy',
        accounts: [
          { name: 'Checking', accountId: 'chk' },
          { name: 'Old Card', accountId: null },
        ],
        categories: [
          { key: 'Fun: Gifts', target: { to: 'new', kind: 'expense' } },
          { key: 'E: Groceries', target: { to: 'category', categoryId: 5 } },
        ],
      },
    },
  });
});

test('choosing an account looks again, and keeps the categories you chose', async () => {
  await pick();
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  fireEvent.change(select(/Gifts/), { target: { value: '5' } });
  const old = select(/Old Card/);
  expect([...old.options].find((o) => o.value === 'new')!.disabled).toBe(true);
  fireEvent.change(old, { target: { value: 'chk' } });
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].body).toMatchObject({ choices: { accounts: [{ accountId: 'chk' }, { accountId: 'chk' }] } });
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  expect(select(/Gifts/).value).toBe('5');
});

test('a transfer with nowhere to go has to be given a category before Add', async () => {
  answer = {
    ...preview,
    categories: [
      {
        key: ': transfer',
        name: 'Transfers between accounts',
        group: null,
        transfer: true,
        transactions: 2,
        kind: 'transfer',
        target: null,
      },
    ],
  };
  await pick();
  const button = await screen.findByRole('button', { name: /Choose a category/ });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(select(/Transfers between/).disabled).toBe(false));
  fireEvent.change(select(/Transfers between/), { target: { value: 'new-transfer' } });
  expect((screen.getByRole('button', { name: 'Add 39 transactions' }) as HTMLButtonElement).disabled).toBe(false);
});

test('any other file is read as a bank file, and a refused one says why', async () => {
  answer = null;
  await pick();
  await screen.findByRole('button', { name: 'Add 1 transaction' });
  expect(screen.getByLabelText('Into')).toBeTruthy();
  expect(calls.map((c) => c.path.split('?')[0])).toEqual(['/imports/app/preview', '/imports/preview']);
  cleanup();
  fails = "That is YNAB's Plan file";
  await pick();
  await screen.findByText(/Plan file/);
});

test('a zip is refused with what to do, without sending it', async () => {
  await pick(vi.fn(), 'PK\x03\x04 zipped');
  await screen.findByText(/one with Register in its name/, { selector: '.error span' });
  expect(calls).toEqual([]);
});

test('closing the sheet asks before your choices are lost', async () => {
  const onClose = vi.fn();
  await pick(vi.fn(), 'the file', onClose);
  await screen.findByText(/export from YNAB/);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onClose).not.toHaveBeenCalled();
  expect(calls.map((c) => c.path)).toEqual(['/imports/app/preview']);
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(onClose).toHaveBeenCalled();
});

test('while it is being added, no other file can be picked and the sheet stays open', async () => {
  const onClose = vi.fn();
  const onImported = await pick(vi.fn(), 'the file', onClose);
  const button = await screen.findByRole('button', { name: 'Add 39 transactions' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  let finish = () => {};
  wait = new Promise((resolve) => (finish = resolve));
  fireEvent.click(button);
  await waitFor(() => expect(fileInput().disabled).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(onClose).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(onImported).toHaveBeenCalled());
});

test('one tap makes the unmatched ones new, except those you gave to a category', async () => {
  const gifts = preview.categories[0];
  answer = {
    ...preview,
    categories: ['Gifts', 'Pets', 'Books'].map((name) => ({ ...gifts, key: name, name })),
  };
  await pick();
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  fireEvent.change(select(/Gifts/), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add these 2 as new categories' }));
  expect([/Gifts/, /Pets/, /Books/].map((n) => select(n).value)).toEqual(['5', 'new-expense', 'new-expense']);
  fireEvent.click(screen.getByRole('button', { name: /Let the app sort the 2/ }));
  expect([/Gifts/, /Pets/, /Books/].map((n) => select(n).value)).toEqual(['5', 'auto', 'auto']);
});

test('with every account left out, it asks for one instead of saying there is nothing to add', async () => {
  answer = {
    ...preview,
    accounts: preview.accounts.map((a) => ({ ...a, accountId: null })),
    categories: [],
    counts: { new: 0, duplicate: 0, linked: 0, unreadable: 0, skipped: 0 },
    rows: [],
  };
  await pick();
  await screen.findByRole('button', { name: 'Choose an account first' });
  expect(screen.getByText('No account chosen yet, 47 in accounts you left out')).toBeTruthy();
});

test('when looking again fails, the choice goes back and the accounts say why', async () => {
  await pick();
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  fails = 'One account can take 20,000 transactions';
  fireEvent.change(select(/Old Card/), { target: { value: 'chk' } });
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('20,000');
  expect(select(/Old Card/).value).toBe('');
  // Before the categories, not down by the Add button.
  expect(alert.compareDocumentPosition(select(/Gifts/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('with your categories not loaded, nothing can be added and Cancel still asks', async () => {
  categoriesFail = true;
  await pick();
  await screen.findByRole('button', { name: 'Try again' });
  expect((screen.getByRole('button', { name: 'Add 39 transactions' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
});

test('a zip picked by mistake leaves the open export and its choices alone', async () => {
  await pick();
  await waitFor(() => expect(select(/Gifts/).disabled).toBe(false));
  fireEvent.change(select(/Gifts/), { target: { value: '5' } });
  fireEvent.change(fileInput(), { target: { files: [new File(['PK\x03\x04'], 'budget.zip')] } });
  await screen.findByText(/That's a zip file/);
  expect(select(/Gifts/).value).toBe('5');
});
