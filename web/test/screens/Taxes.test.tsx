import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Taxes from '../../src/screens/Taxes.tsx';

// What a tax-year reply holds for this test: two medical items, one tagged by you and one by the app.
type Item = {
  transaction_id: string;
  name: string;
  date: string;
  account_name: string;
  amount: number;
  source: string;
};
const bucket = (label: string, items: Item[] = []) => ({
  emoji: '💊',
  label,
  count: items.length,
  total: items.length * 100,
  items,
});
const item = (id: string, name: string, source: string): Item => ({
  transaction_id: id,
  name,
  date: '2026-03-04',
  account_name: 'Checking',
  amount: 100,
  source,
});
const year = {
  year: new Date().getFullYear(),
  is_current_year: true,
  filing_status: 'single',
  comparison: {
    itemized: 200,
    standard: 15000,
    standard_year: new Date().getFullYear(),
    likely: 'standard',
    difference: 14800,
    salt_cap: 40000,
    salt_capped: false,
    salt_paid: 0,
    charity_without_itemizing: null,
  },
  deductions: {
    mortgage_interest: { total: null, entered: null, mortgages: [] },
    property_tax: { total: 0, entered: null, escrow_paid: null, items: [] },
    state_local_tax: bucket('State & local tax'),
    charity: bucket('Donations'),
    medical: bucket('Medical', [item('t_you', 'Dentist', 'you'), item('t_auto', 'Pharmacy', 'auto')]),
    hsa: bucket('HSA'),
  },
  income: {
    dividends: { items: [], total: 0, qualified: 0 },
    interest: { items: [], total: 0 },
    bank_interest: { items: [], total: 0 },
    gain_distributions: { items: [], total: 0 },
    sales: { items: [], proceeds: 0, gain: 0, long_term: 0, short_term: 0, unknown_count: 0 },
    tax_advantaged_accounts: [],
  },
  paid: { federal_tax: bucket('Federal tax') },
};

type FetchCall = [string, { method: string; body?: string }];
let fetchMock: ReturnType<typeof vi.fn<(...args: FetchCall) => Promise<unknown>>>;
// The tag each PUT sent, in order, by transaction.
const sent = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init.method === 'PUT')
    .map(([url, init]) => [url, JSON.parse(init.body ?? '{}').tag]);

// Like the server, a reload no longer lists a transaction once it is tagged away from medical.
const reply = (moved: Set<string>) => {
  const items = year.deductions.medical.items.filter((t) => !moved.has(t.transaction_id));
  return { ...year, deductions: { ...year.deductions, medical: bucket('Medical', items) } };
};

beforeEach(() => {
  const moved = new Set<string>();
  fetchMock = vi.fn(async (url: string, init: { method: string }) => {
    if (init.method === 'PUT') moved.add(url.split('/')[3]);
    return { ok: true, status: 200, json: async () => (init.method === 'GET' ? reply(moved) : {}) };
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openMedical = async () => {
  render(<Taxes />);
  fireEvent.click(await screen.findByRole('button', { name: /Medical/ }));
  return within(await screen.findByRole('dialog', { name: 'Medical' }));
};

describe('retagging a row in a tax sheet', () => {
  test('the row stays with "Moved to", and Undo puts a tag you set back to its old tag', async () => {
    const sheet = await openMedical();
    fireEvent.change(sheet.getByLabelText('Tax tag for Dentist'), { target: { value: 'charity' } });
    expect(await sheet.findByText(/Moved to Donation\./)).toBeTruthy();
    // The reload has dropped it from the medical list, but the row stays so Undo is there.
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init.method === 'GET')).toHaveLength(2));
    expect(sheet.getByText('Dentist')).toBeTruthy();
    expect((sheet.getByLabelText('Tax tag for Dentist') as HTMLSelectElement).value).toBe('charity');

    fireEvent.click(sheet.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sheet.queryByText(/Moved to/)).toBeNull());
    expect((sheet.getByLabelText('Tax tag for Dentist') as HTMLSelectElement).value).toBe('medical');
    expect(sent()).toEqual([
      ['/api/transactions/t_you/tax', 'charity'],
      ['/api/transactions/t_you/tax', 'medical'],
    ]);
  });

  test('Undo on a tag the app set sends null, so the app decides again', async () => {
    const sheet = await openMedical();
    fireEvent.change(sheet.getByLabelText('Tax tag for Pharmacy'), { target: { value: 'hsa' } });
    expect(await sheet.findByText(/Moved to HSA contribution\./)).toBeTruthy();

    fireEvent.click(sheet.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sheet.queryByText(/Moved to/)).toBeNull());
    expect(sent()).toEqual([
      ['/api/transactions/t_auto/tax', 'hsa'],
      ['/api/transactions/t_auto/tax', null],
    ]);
  });
});
