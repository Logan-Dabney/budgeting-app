// The transaction sheet's "Always put X in Y" box (issue #153): it names the
// category, lists the other merchants the rule would also catch, and only sends
// apply_past when it showed the "Move the past ones too" box.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';
import { BULK_TOAST_MS } from '../../src/constants.ts';

let previewFails = false;
const calls: { path: string; body?: unknown }[] = [];
let preview: { matches: number; by_hand: number; past: number; examples: string[]; more_examples?: boolean } = {
  matches: 1,
  by_hand: 0,
  past: 1,
  examples: ['Amazon'],
};

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { body?: unknown }) => {
    calls.push({ path, body: options?.body });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) {
      return [
        {
          transaction_id: 't1',
          date: '2026-12-01',
          name: 'Amazon',
          merchant_name: 'Amazon',
          account_name: 'Card',
          amount: 25,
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
        },
      ];
    }
    if (path === '/categories') {
      return [
        { id: 1, name: 'Groceries', kind: 'expense' },
        { id: 2, name: 'Shopping', kind: 'expense' },
      ];
    }
    if (path === '/funds') return { funds: [] };
    if (path.startsWith('/rules/preview')) {
      if (previewFails) throw new Error('No connection');
      return preview;
    }
    if (path.endsWith('/receipts')) return [];
    if (path.startsWith('/transactions/'))
      return { category_id: 1, rule: { id: 7, pattern: 'Amazon', previous: [], recategorized: 0 } };
    return [];
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  previewFails = false;
  vi.restoreAllMocks();
});

async function openSheet() {
  render(<Activity params={new URLSearchParams({ month: '2026-12' })} navigate={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /Amazon/ }));
  return screen.findByRole('dialog');
}

test('names the category and lists the other merchants the rule also catches', async () => {
  preview = { matches: 4, by_hand: 0, past: 4, examples: ['Amazon', 'Amazon Prime', 'AMAZON MKTPLACE'] };
  await openSheet();
  await waitFor(() => expect(calls.some((c) => c.path.startsWith('/rules/preview'))).toBe(true));
  // The rule options show only once you pick a different category (#143).
  expect(screen.queryByText(/Always put/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(await screen.findByText('Also catches: Amazon Prime, AMAZON MKTPLACE')).toBeTruthy();
  expect(screen.getByLabelText('Always put “Amazon” in Groceries')).toBeTruthy();
});

test('says there are more when the preview catches more names than it sent', async () => {
  preview = {
    matches: 9,
    by_hand: 0,
    past: 9,
    examples: ['Amazon', 'Amazon Prime', 'Amazon Fresh', 'Amazon Music', 'Amazon Kindle'],
    more_examples: true,
  };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(
    await screen.findByText('Also catches: Amazon Prime, Amazon Fresh, Amazon Music, Amazon Kindle, …'),
  ).toBeTruthy();
});

test('adds no "…" when the preview sent every name, this merchant among them', async () => {
  preview = {
    matches: 5,
    by_hand: 0,
    past: 5,
    examples: ['Amazon', 'Amazon Prime', 'Amazon Fresh', 'Amazon Music', 'Amazon Kindle'],
    more_examples: false,
  };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(await screen.findByText('Also catches: Amazon Prime, Amazon Fresh, Amazon Music, Amazon Kindle')).toBeTruthy();
});

test('shows no list when the rule catches only this merchant, and leaves apply_past out', async () => {
  preview = { matches: 1, by_hand: 0, past: 1, examples: ['Amazon'] };
  await openSheet();
  await waitFor(() => expect(calls.some((c) => c.path.startsWith('/rules/preview'))).toBe(true));
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  expect(screen.queryByText(/Also catches/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/transactions/t1')).toBe(true));
  expect(calls.find((c) => c.path === '/transactions/t1')?.body).toEqual({ category_id: 1, remember: true });
});

const saved = () => calls.find((c) => c.path === '/transactions/t1')?.body;

test('past charges stay where they are unless you tick the box', async () => {
  preview = { matches: 4, by_hand: 0, past: 4, examples: ['Amazon'] };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  const past = await screen.findByLabelText<HTMLInputElement>('Move the 3 past ones too');
  expect(past.checked).toBe(false);
  // Done saves the same way.
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(saved()).toEqual({ category_id: 1, remember: true, apply_past: false }));
  await screen.findByText('Rule made: “Amazon” goes to Groceries. Past ones stay where they are.');
});

test('ticking the box moves them', async () => {
  preview = { matches: 4, by_hand: 0, past: 4, examples: ['Amazon'] };
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(await screen.findByLabelText('Move the 3 past ones too'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saved()).toEqual({ category_id: 1, remember: true, apply_past: true }));
});

test("with how many there are not known, they aren't moved", async () => {
  previewFails = true;
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saved()).toEqual({ category_id: 1, remember: true, apply_past: false }));
});

test('Undo stays longer after a Save that made a rule', async () => {
  await openSheet();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '1' } });
  const timers = vi.spyOn(globalThis, 'setTimeout');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/^Rule made/);
  // The toast closes itself after this long (components/Toast.tsx).
  await waitFor(() => expect(timers).toHaveBeenCalledWith(expect.any(Function), BULK_TOAST_MS));
});
