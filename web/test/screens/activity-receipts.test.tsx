// Deleting a receipt photo (issue #152, finding 5): the photo goes out of view with an Undo
// bar, and the server only deletes it once the bar has gone.
import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import Activity from '../../src/screens/Activity.tsx';
import { TOAST_MS } from '../../src/constants.ts';

const calls: { path: string; method?: string }[] = [];

vi.mock('../../src/api/receipts.ts', () => ({
  uploadReceipt: vi.fn(),
  receiptObjectUrl: vi.fn(async (id: number) => `blob:receipt-${id}`),
}));

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, options?: { method?: string }) => {
    calls.push({ path, method: options?.method });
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
  vi.useFakeTimers({ shouldAdvanceTime: true });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  calls.length = 0;
});

const deletes = () => calls.filter((c) => c.method === 'DELETE');

async function deletePhoto() {
  render(<Activity params={new URLSearchParams('month=2026-12')} navigate={() => {}} />);
  fireEvent.click(await screen.findByText('Target'));
  fireEvent.click(await screen.findByLabelText('Open receipt photo 1'));
  fireEvent.click(screen.getByText('Delete photo'));
}

test('Undo keeps the photo, and nothing is deleted', async () => {
  await deletePhoto();
  expect(screen.queryByLabelText('Open receipt photo 1')).toBeNull();
  fireEvent.click(screen.getByText('Undo'));
  expect(await screen.findByLabelText('Open receipt photo 1')).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(TOAST_MS + 100));
  expect(deletes()).toEqual([]);
});

test('the photo is deleted once the Undo bar goes', async () => {
  await deletePhoto();
  await act(() => vi.advanceTimersByTimeAsync(TOAST_MS - 100));
  expect(deletes()).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(deletes()).toEqual([{ path: '/receipts/7', method: 'DELETE' }]);
  expect(screen.queryByText('Undo')).toBeNull();
});

test('closing the sheet deletes it straight away', async () => {
  await deletePhoto();
  fireEvent.click(screen.getByText('Done'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(deletes()).toEqual([{ path: '/receipts/7', method: 'DELETE' }]);
});
