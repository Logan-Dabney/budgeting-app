// Deleting a receipt photo (issue #152, finding 5): the server keeps it out of sight for a
// few minutes, and the Undo bar (which outlives the sheet) asks it to put the photo back.
import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';

const calls: { path: string; method?: string }[] = [];

vi.mock('../../src/api/receipts.ts', () => ({
  uploadReceipt: vi.fn(),
  receiptObjectUrl: vi.fn(async (id: number) => `blob:receipt-${id}`),
}));

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string }) => {
    calls.push({ path, method: options?.method });
    if (path === '/transactions/to-check') return [];
    if (path.startsWith('/transactions?')) {
      return [
        {
          transaction_id: 't1',
          date: '2026-12-01',
          name: 'Target',
          merchant_name: 'Target',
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
          receipt_count: 1,
          splits: [],
          note: null,
          display_name: null,
          hidden: 0,
        },
      ];
    }
    if (path === '/categories') return [{ id: 2, name: 'Shopping', kind: 'expense' }];
    if (path === '/funds') return { funds: [] };
    if (path.startsWith('/rules/preview')) return { matches: 1, by_hand: 0, past: 1, examples: [] };
    if (path.endsWith('/receipts')) return [{ id: 7 }];
    return {};
  }),
}));

beforeEach(() => {
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  calls.length = 0;
});

const writes = () => calls.filter((c) => c.method).map((c) => `${c.method} ${c.path}`);

async function deletePhoto() {
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText('Target'));
  fireEvent.click(await screen.findByLabelText('Open receipt photo 1'));
  fireEvent.click(screen.getByText('Delete photo'));
  await screen.findByText('Photo deleted.');
}

test('deleting asks the server at once, and Undo puts the photo back', async () => {
  await deletePhoto();
  expect(writes()).toEqual(['DELETE /receipts/7']);
  // Inside the sheet, so keyboard and VoiceOver users kept in the sheet can reach Undo.
  expect(screen.getByRole('dialog').contains(screen.getByText('Undo'))).toBe(true);
  expect(screen.queryByLabelText('Open receipt photo 1')).toBeNull();
  fireEvent.click(screen.getByText('Undo'));
  expect(await screen.findByLabelText('Open receipt photo 1')).toBeTruthy();
  expect(writes()).toEqual(['DELETE /receipts/7', 'POST /receipts/7/restore']);
  expect(await screen.findByText('Photo put back.')).toBeTruthy();
});

test('Undo still works after the sheet has closed', async () => {
  await deletePhoto();
  fireEvent.click(screen.getByText('Done'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByText('Undo'));
  await waitFor(() => expect(writes()).toEqual(['DELETE /receipts/7', 'POST /receipts/7/restore']));
});
