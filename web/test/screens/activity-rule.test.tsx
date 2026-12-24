// The transaction sheet's "Always put X in Y" box (issue #153): it names the
// category, lists the other merchants the rule would also catch, and only sends
// apply_past when it showed the "Move the past ones too" box.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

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
    if (path.startsWith('/rules/preview')) return preview;
    if (path.endsWith('/receipts')) return [];
    if (path.startsWith('/transactions/')) return {};
    return [];
  }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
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
