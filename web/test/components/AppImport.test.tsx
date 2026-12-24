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
const calls: { path: string; body: { text: string; choices: AppImportChoices } | string }[] = [];
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { text?: string }) => {
    if (path === '/categories')
      return [
        { id: 3, name: 'Groceries', kind: 'expense' },
        { id: 5, name: 'Shopping', kind: 'expense' },
      ];
    const isApp = path.startsWith('/imports/app');
    calls.push({ path, body: isApp ? JSON.parse(options!.text!) : options!.text! });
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
});

async function pick(onImported = vi.fn()) {
  render(
    <ImportSheet accounts={[{ account_id: 'chk', name: 'Checking' }]} onClose={() => {}} onImported={onImported} />,
  );
  const file = new File(['the file'], 'Register.csv', { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('File from your bank or another app'), { target: { files: [file] } });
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
  await waitFor(() => expect(onImported).toHaveBeenCalledWith(39));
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
  fails = "That is YNAB's budget file";
  await pick();
  await screen.findByText(/budget file/);
});
