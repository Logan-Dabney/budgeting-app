// The transaction sheet (issue #143, #152): one Save for category, sinking fund and tax tag;
// the fund and tax tag fold away unless one is set; "Let the app decide" is a picker option.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

const calls: { path: string; method?: string; body?: unknown }[] = [];
let failFund = false;
// What the merchant's rule said before a Save changed it (null: the Save made it).
let ruleBefore: Record<string, unknown> | null = null;
// The id the next rule a Save makes gets.
let ruleId = 8;
// The auto-rule that sorted t1.
let sortingRule: Record<string, unknown> | null = null;
let row: Record<string, unknown> = {};

const txn = () => ({
  transaction_id: 't1',
  date: '2026-12-01',
  name: 'Jiffy Lube',
  merchant_name: 'Jiffy Lube',
  account_name: 'Card',
  amount: 80,
  pending: 0,
  category: 'Shopping',
  category_id: 2,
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
  ...row,
});

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) return [txn()];
    if (path === '/categories') {
      return [
        { id: 1, name: 'Car', kind: 'expense' },
        { id: 2, name: 'Shopping', kind: 'expense' },
        { id: 3, name: 'Gas', kind: 'expense' },
      ];
    }
    if (path === '/funds') return { funds: [{ id: 5, name: 'Car upkeep', emoji: '🚗', groups: [] }] };
    if (path.startsWith('/rules/preview')) return { matches: 1, by_hand: 0, past: 1, examples: [] };
    if (path.endsWith('/receipts')) return [];
    if (path === '/transactions/t1') {
      const body = options?.body as { category_id: number; remember?: boolean };
      return {
        category_id: body.category_id,
        ...(body.remember
          ? { rule: { id: ++ruleId, pattern: 'Jiffy Lube', recategorized: 2, previous: ruleBefore } }
          : {}),
      };
    }
    if (path === '/transactions/t1/rule') return sortingRule;
    if (path === '/transactions/t1/details') return { note: null, display_name: null, ...(options?.body as object) };
    if (path.endsWith('/fund')) {
      if (failFund) throw new Error('Fund is closed');
      return { fund: '🚗 Car upkeep' };
    }
    return {};
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  failFund = false;
  ruleBefore = null;
  ruleId = 8;
  sortingRule = null;
  row = {};
  localStorage.clear();
});

const writes = () => calls.filter((c) => c.method).map((c) => [c.method, c.path, c.body]);

async function openSheet() {
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText('Jiffy Lube'));
  return screen.findByRole('dialog');
}

test('one Save sends each part you changed, then closes with one message', async () => {
  await openSheet();
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  // Fund and tax tag start folded away.
  const toggle = screen.getByRole('button', { name: /Fund and tax tag/ });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('Tax tag'), { target: { value: 'medical' } });
  fireEvent.click(save);
  expect(await screen.findByText(/Paid from 🚗 Car upkeep\..*Tax tag saved\./)).toBeTruthy();
  expect(writes()).toEqual([
    ['PATCH', '/transactions/t1', { category_id: 1, remember: true }],
    ['PUT', '/transactions/t1/fund', { fund_id: 5, remember: false }],
    ['PUT', '/transactions/t1/tax', { tag: 'medical' }],
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('after a failure, Save sends only what is left', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /Fund and tax tag/ }));
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  failFund = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText("Saved the category. The fund didn't save: Fund is closed")).toBeTruthy();
  failFund = false;
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(writes().map((w) => w[1])).toEqual(['/transactions/t1', '/transactions/t1/fund', '/transactions/t1/fund']);
});

test('the fold opens by itself when a tax tag the app found is set', async () => {
  row = { tax_tag: 'medical', tax_tag_source: 'auto' };
  await openSheet();
  expect(screen.getByRole('button', { name: /Fund and tax tag/ }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText("The app spotted this one. It's counted in Insights › Taxes.")).toBeTruthy();
});

test('a category you set can go back to the app from the picker', async () => {
  row = { category_source: 'user' };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'auto' } });
  expect(screen.queryByText(/Always put/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(writes()).toEqual([['PATCH', '/transactions/t1', { category_id: null }]]));
});

test('a hidden transaction says so with Unhide beside it, and focus starts in the sheet', async () => {
  row = { hidden: 1 };
  render(<Activity params={new URLSearchParams('month=2026-12&hidden=1')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText('Jiffy Lube'));
  const dialog = await screen.findByRole('dialog');
  expect(document.activeElement).toBe(dialog);
  fireEvent.click(screen.getByRole('button', { name: 'Unhide' }));
  await waitFor(() => expect(writes()).toEqual([['PATCH', '/transactions/t1/details', { hidden: false }]]));
});

test('a part that already saved is sent again when you change it after a failure', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /Fund and tax tag/ }));
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  failFund = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/The fund didn't save/);
  failFund = false;
  // Back to where it started: the server has Car now, so this is sent too.
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    writes()
      .filter((w) => w[1] === '/transactions/t1')
      .map((w) => (w[2] as { category_id: number }).category_id),
  ).toEqual([1, 2]);
});

test('closing after part of a Save went through still reports it', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /Fund and tax tag/ }));
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  failFund = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/The fund didn't save/);
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(await screen.findByText(/Rule made: “Jiffy Lube” goes to Car\./)).toBeTruthy();
});

test('picking one category for a split does not make a rule unless you tick it', async () => {
  row = {
    splits: [
      { id: 1, category_id: 1, category: 'Car', amount: 50, note: null, tax_tag: null, fund_id: null, fund: null },
      { id: 2, category_id: 2, category: 'Shopping', amount: 30, note: null, tax_tag: null, fund_id: null, fund: null },
    ],
  };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Or put it all in one category'), { target: { value: '1' } });
  expect((screen.getByLabelText(/Always put/) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Use one category' }));
  await waitFor(() => expect(writes()).toEqual([['PATCH', '/transactions/t1', { category_id: 1, remember: false }]]));
});

test('what you picked is still there after Rename › Cancel', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByLabelText('More for this transaction'));
  fireEvent.click(screen.getByText('Rename or add note'));
  fireEvent.click(screen.getByText('Cancel'));
  expect((screen.getByLabelText('Category') as HTMLSelectElement).value).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(writes()).toEqual([['PATCH', '/transactions/t1', { category_id: 1, remember: true }]]));
});

test('Undo after a Save puts the rule and the transaction back as they were', async () => {
  ruleBefore = {
    id: 3,
    created_at: '2026-11-01 10:00:00',
    pattern: 'Jiffy Lube',
    category_id: 2,
    min_amount: null,
    max_amount: null,
    starts_on: null,
    fund_id: 5,
  };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /Fund and tax tag/ }));
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText(/Rule made: “Jiffy Lube” goes to Car\. 2 other transactions moved\./)).toBeTruthy();
  calls.length = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(await screen.findByText('Put back as it was.')).toBeTruthy();
  // The rule goes back first (the server puts the old one back in its place), then the
  // transaction's fund and category go back to the app's picks.
  expect(writes()).toEqual([
    ['POST', '/rules/9/undo', { previous: ruleBefore }],
    ['PUT', '/transactions/t1/fund', { fund_id: 'auto' }],
    ['PATCH', '/transactions/t1', { category_id: null }],
  ]);
});

test('Undo deletes a rule the Save made and puts back a category you picked', async () => {
  row = { category_source: 'user' };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/Rule made/);
  calls.length = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(writes()).toEqual([
    ['POST', '/rules/9/undo', { previous: null }],
    ['PATCH', '/transactions/t1', { category_id: 2 }],
  ]);
});

test('Undo after a retry undoes every rule change, last first', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: /Fund and tax tag/ }));
  fireEvent.change(screen.getByLabelText('Paid from a sinking fund'), { target: { value: '5' } });
  failFund = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/The fund didn't save/);
  // The first rule (9) is new. The retry changes the category again, so it replaces rule 9.
  failFund = false;
  ruleBefore = { id: 9, pattern: 'Jiffy Lube', category_id: 1, created_at: '2026-12-16 10:00:00' };
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/Paid from/);
  calls.length = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Put back as it was.');
  expect(writes().filter(([, path]) => String(path).startsWith('/rules/'))).toEqual([
    ['POST', '/rules/10/undo', { previous: ruleBefore }],
    ['POST', '/rules/9/undo', { previous: null }],
  ]);
});

test("the sheet names the rule that sorted it, and offers to change it only when it is this name's rule", async () => {
  row = { category_source: 'rule' };
  sortingRule = { id: 4, pattern: 'Jiffy', min_amount: null, max_amount: null };
  await openSheet();
  expect(await screen.findByText('Your auto-rule for “Jiffy” put this here.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(screen.getByLabelText(/^Always put “Jiffy Lube” in Car/)).toBeTruthy();
  cleanup();

  sortingRule = { id: 4, pattern: 'jiffy lube', min_amount: null, max_amount: null };
  await openSheet();
  await screen.findByText('Your auto-rule for “jiffy lube” put this here.');
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(screen.getByLabelText(/^Change the rule: always put “Jiffy Lube” in Car/)).toBeTruthy();
});

test('Hide keeps the sheet open on a pick you have not saved', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'More for this transaction' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }));
  expect(await screen.findByText(/Hidden\. It no longer counts anywhere\./)).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect((screen.getByLabelText('Category') as HTMLSelectElement).value).toBe('1');
});
