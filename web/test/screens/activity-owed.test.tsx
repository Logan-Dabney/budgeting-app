// Money owed back in Activity: your share in the list, who owes you in the sheet, and Undo that keeps it.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let rows: Record<string, unknown>[] = [];
let owed: Record<string, unknown>[] = [];
let links: Record<string, unknown>[] = [];
let applied: unknown[] = [];
let owedFails = false;
let answer: Promise<unknown> | undefined;

const part = (id: number, amount: number, extra = {}) => ({
  id,
  category_id: 1,
  category: 'Dining Out',
  amount,
  note: null,
  tax_tag: null,
  fund_id: null,
  fund: null,
  owed_by: null,
  owed_closed_on: null,
  paid_back: 0,
  counted: amount,
  ...extra,
});
const sam = (extra = {}) => part(2, 90, { owed_by: 'Sam', counted: 0, ...extra });
const txn = (extra: Record<string, unknown> = {}) => ({
  transaction_id: 't1',
  date: '2026-12-01',
  name: 'Bistro',
  merchant_name: 'Bistro',
  account_name: 'Card',
  amount: 120,
  pending: 0,
  category: 'Dining Out',
  category_id: 1,
  category_source: 'plaid',
  fund: null,
  fund_id: null,
  fund_source: null,
  tax_tag: null,
  tax_tag_set: null,
  tax_tag_source: null,
  receipt_count: 0,
  splits: [],
  note: null,
  display_name: null,
  hidden: 0,
  pays_back: 0,
  ...extra,
});
const saved = [part(1, 30), sam()];

let matches: unknown[] = [];

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: { splits?: object[] } }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) return rows;
    if (path === '/categories')
      return [
        { id: 1, name: 'Dining Out', kind: 'expense' },
        { id: 2, name: 'Groceries', kind: 'expense' },
        { id: 3, name: 'Transfers', kind: 'transfer' },
      ];
    if (path === '/funds') return { funds: [] };
    if (path.startsWith('/rules/preview')) return { matches: 1, by_hand: 0, past: 1, examples: [] };
    if (path.endsWith('/receipts')) return [];
    if (path === '/owed') {
      if (owedFails) throw new Error('No connection');
      return owed;
    }
    if (path === '/owed/matches') return matches;
    if (path.endsWith('/suggestions')) return { applied };
    if (path.endsWith('/closed')) return answer;
    if (path.endsWith('/splits')) return { splits: options?.body?.splits?.length ? saved : [] };
    if (path === '/transactions/zelle/paybacks') return links;
    if (path === '/transactions/t1') return { category_id: 2 };
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  rows = [];
  owed = [];
  links = [];
  owedFails = false;
  matches = [];
  applied = [];
  answer = undefined;
  localStorage.clear();
});
const writes = () => calls.filter((c) => c.method).map((c) => [c.method, c.path, c.body]);
const open = async (name: string) => {
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText(name));
  return screen.findByRole('dialog');
};

test('the list shows your share and who owes the rest, under its own category', async () => {
  rows = [
    txn({ splits: [part(1, 30), sam()] }),
    txn({ transaction_id: 't2', name: 'Diner', merchant_name: 'Diner', splits: [part(3, 30), sam({ paid_back: 90 })] }),
    txn({ transaction_id: 'zelle', name: 'Zelle', merchant_name: null, amount: -100, pays_back: 90 }),
  ];
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  const row = async (name: string) => (await screen.findByText(name)).closest('button')!.textContent;
  expect(await row('Bistro')).toMatch(/Dining Out · \$90\.00 owed by Sam\$30\.00$/);
  expect(await row('Diner')).toMatch(/Sam paid you back\$30\.00$/);
  expect(await row('Zelle')).toMatch(/\$90\.00 pays you back\+\$100\.00$/);
});

test('marking a charge from its sheet, and Undo takes the part off again', async () => {
  rows = [txn()];
  await open('Bistro');
  fireEvent.click(screen.getByRole('button', { name: 'Someone owes me for this' }));
  fireEvent.change(screen.getByLabelText('Name of person 1'), { target: { value: 'Sam' } });
  fireEvent.change(screen.getByLabelText('What person 1 owes you'), { target: { value: '90' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save', hidden: false }));
  await screen.findByText('Sam owes you $90.00.');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(writes().at(-1)).toEqual(['PUT', '/transactions/t1/splits', { splits: [], removed_owed: [2] }]);
});

test('Undo after a category change sends the parts with their ids, so what is owed stays', async () => {
  rows = [txn({ splits: [part(1, 30), sam({ paid_back: 40 })] })];
  await open('Bistro');
  // One category for all of it, so it's changed like any other charge, but not handed to the auto-rules.
  const picker = screen.getByLabelText('Category') as HTMLSelectElement;
  expect(picker.value).toBe('1');
  fireEvent.change(picker, { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  const put = writes().at(-1)!;
  expect(put[1]).toBe('/transactions/t1/splits');
  const { splits } = put[2] as { splits: { id: number; owed_by: string | null }[] };
  expect(splits.map((s) => [s.id, s.owed_by])).toEqual([
    [1, null],
    [2, 'Sam'],
  ]);
  expect(put[2]).not.toHaveProperty('removed_owed');
});

test('money that came in is linked to a charge from its own sheet', async () => {
  rows = [txn({ transaction_id: 'zelle', name: 'Zelle', merchant_name: null, amount: -100 })];
  owed = [
    { split_id: 2, transaction_id: 't1', date: '2026-11-20', name: 'Bistro', owed_by: 'Sam', amount: 90, paid_back: 0, remaining: 90, closed_on: null }, // prettier-ignore
  ];
  await open('Zelle');
  fireEvent.click(await screen.findByRole('button', { name: 'This pays me back' }));
  fireEvent.click(screen.getByText('Sam'));
  expect(screen.getByLabelText('Amount')).toHaveProperty('value', '90.00');
  links = [
    { id: 7, split_id: 2, owed_by: 'Sam', charge_id: 't1', charge_name: 'Bistro', charge_date: '2026-11-20', transaction_id: 'zelle', payment_name: 'Zelle', amount: 90, date: '2026-12-01' }, // prettier-ignore
  ];
  fireEvent.click(screen.getByRole('button', { name: "Link to Sam's part" }));
  await screen.findByText('The other $10.00 counts under the category below.');
  expect(writes()).toEqual([['POST', '/owed/2/paybacks', { transaction_id: 'zelle', amount: 90 }]]);
  fireEvent.click(screen.getByRole('button', { name: 'Unlink $90.00 from Bistro' }));
  await waitFor(() => expect(writes().at(-1)).toEqual(['DELETE', '/paybacks/7', undefined]));
});

test('nobody owes you: a paycheck has nothing about it', async () => {
  rows = [txn({ transaction_id: 'zelle', name: 'Payroll', merchant_name: null, amount: -100 })];
  await open('Payroll');
  await waitFor(() => expect(calls.some((c) => c.path === '/owed')).toBe(true));
  expect(screen.queryByRole('button', { name: 'This pays me back' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Someone owes me for this' })).toBeNull();
});

test('the row names the category that counts, not one a rule or an edit gave the charge', async () => {
  rows = [
    txn({ category: 'Groceries', category_id: 2, category_source: 'rule', splits: [part(1, 30), sam()] }),
    txn({ transaction_id: 't2', name: 'Diner', merchant_name: 'Diner', splits: [part(3, 30), sam({ paid_back: 76, owed_closed_on: '2026-12-02', counted: 14 })] }), // prettier-ignore
  ];
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  const row = async (name: string) => (await screen.findByText(name)).closest('button')!.textContent;
  expect(await row('Bistro')).toMatch(/BistroDining Out · \$90\.00 owed by Sam/);
  // Paid in part, then given up on.
  expect(await row('Diner')).toMatch(/\$14\.00 not expected from Sam\$44\.00$/);
  // Searching for the person finds what they owe.
  fireEvent.change(screen.getByLabelText('Search transactions'), { target: { value: 'sam' } });
  expect(screen.getByText('Bistro')).toBeTruthy();
});

test('Undo after marking a charge that was in Transfers puts it back there, once nobody owes a part', async () => {
  rows = [txn({ category: 'Transfers', category_id: 3 })];
  await open('Bistro');
  fireEvent.click(screen.getByRole('button', { name: 'Someone owes me for this' }));
  fireEvent.change(screen.getByLabelText('What was the charge for?'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Name of person 1'), { target: { value: 'Sam' } });
  fireEvent.change(screen.getByLabelText('What person 1 owes you'), { target: { value: '90' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save', hidden: false }));
  await screen.findByText('Sam owes you $90.00.');
  calls.length = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(writes()).toEqual([
    ['PUT', '/transactions/t1/splits', { splits: [], removed_owed: [2] }],
    ['PATCH', '/transactions/t1', { category_id: null }],
  ]);
});

test('with a pick not saved yet, saying who owes you waits for Save, so the pick is not lost', async () => {
  rows = [txn()];
  await open('Bistro');
  const mark = screen.getByRole('button', { name: 'Someone owes me for this' });
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '2' } });
  expect(mark).toHaveProperty('disabled', true);
  screen.getByText('Save your changes first.');
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(mark).toHaveProperty('disabled', false);
});

test('unlinking says a month you planned can change, also when nothing is owed any more', async () => {
  rows = [txn({ transaction_id: 'zelle', name: 'Zelle', merchant_name: null, amount: -90, date: '2026-11-25' })];
  applied = [{ id: 1 }];
  links = [
    { id: 7, split_id: 2, owed_by: 'Sam', charge_id: 't1', charge_name: 'Bistro', charge_date: '2026-11-20', transaction_id: 'zelle', payment_name: 'Zelle', amount: 90, date: '2026-11-25' }, // prettier-ignore
  ];
  await open('Zelle');
  const unlink = await screen.findByRole('button', { name: 'Unlink $90.00 from Bistro' });
  links = [];
  fireEvent.click(unlink);
  await screen.findByText(/already divided up/);
  await waitFor(() => expect(screen.queryByText('Pays you back for')).toBeNull());
  screen.getByText(/already divided up/);
});

test('a reply that comes after the sheet closed does not open it again', async () => {
  rows = [txn({ splits: [part(1, 30), sam()] })];
  let reply = (_: unknown) => {};
  answer = new Promise((resolve) => (reply = resolve));
  await open('Bistro');
  fireEvent.click(screen.getByText('Sam'));
  fireEvent.click(screen.getByRole('button', { name: 'Stop expecting it' }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  const reads = calls.length;
  reply({ split_id: 2, transaction_id: 't1', date: '2026-12-01', name: 'Bistro', owed_by: 'Sam', amount: 90, paid_back: 0, remaining: 90, closed_on: '2026-12-02' }); // prettier-ignore
  await waitFor(() => expect(calls.length).toBeGreaterThan(reads));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test("what you're owed not loading says so on a payment's sheet", async () => {
  owedFails = true;
  rows = [txn({ transaction_id: 'zelle', name: 'Zelle', merchant_name: null, amount: -100 })];
  await open('Zelle');
  expect((await screen.findByRole('alert')).textContent).toContain('No connection');
});

test("a payment's own sheet asks whose it is, only about that payment", async () => {
  rows = [txn({ transaction_id: 'zelle', name: 'Zelle', merchant_name: null, amount: -100 })];
  owed = [
    { split_id: 2, transaction_id: 't1', date: '2026-11-20', name: 'Bistro', owed_by: 'Sam', amount: 90, paid_back: 0, remaining: 90, closed_on: null }, // prettier-ignore
  ];
  const match = { split_id: 2, owed_by: 'Sam', charge_name: 'Bistro', charge_date: '2026-11-20', remaining: 90, transaction_id: 'zelle', payment_name: 'Zelle', payment_date: '2026-12-01', payment_amount: 100, account_name: 'Checking', unused: 100, amount: 90, same_amount: false, same_name: true }; // prettier-ignore
  // The best guess for Sam's part is another payment; this one's own sheet still asks about this one.
  matches = [
    { ...match, transaction_id: 'other', same_amount: true },
    match,
    { ...match, split_id: 3, transaction_id: 'other', owed_by: 'Lee' },
    { ...match, split_id: 4, owed_by: 'Kim' },
  ];
  await open('Zelle');
  await screen.findByText('Is this $100.00 from Sam?');
  expect(screen.queryByText('Is this $100.00 from Lee?')).toBeNull();
  screen.getByRole('button', { name: 'It pays back something else' });
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  screen.getByText(/won't ask whether it is from Sam again/);
  expect(screen.queryByText('Is this $100.00 from Kim?')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  matches = [];
  links = [
    { id: 7, split_id: 2, owed_by: 'Sam', charge_id: 't1', charge_name: 'Bistro', charge_date: '2026-11-20', transaction_id: 'zelle', payment_name: 'Zelle', amount: 90, date: '2026-12-01' }, // prettier-ignore
  ];
  fireEvent.click(screen.getByRole('button', { name: 'Yes, link it' }));
  await screen.findByText('The other $10.00 counts under the category below.');
  expect(writes()).toEqual([['POST', '/owed/2/paybacks', { transaction_id: 'zelle', amount: 90 }]]);
  await waitFor(() => expect(screen.queryByText('Is this $100.00 from Sam?')).toBeNull());
});
