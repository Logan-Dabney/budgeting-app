import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Settings from '../../src/screens/Settings.tsx';
import { api, ApiError } from '../../src/api/client.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const SETTINGS = {
  emergencyFundMonths: 3,
  investShare: 0.5,
  debtMinRate: 6,
  debtShare: 0.5,
  budgetAlertPercent: 90,
  largeChargeAmount: 500,
  lowBalanceAmount: 100,
  refundAlertAmount: 20,
  budgetAlertsEnabled: true,
  largeAlertsEnabled: true,
  priceAlertsEnabled: true,
  lowBalanceAlertsEnabled: true,
  subscriptionAlertsEnabled: true,
  refundAlertsEnabled: true,
  digestHour: 18,
  digestEnabled: true,
  reportEnabled: true,
  reportHour: 9,
};

const RULE = {
  id: 7,
  pattern: 'Kroger',
  category_id: 1,
  category: 'Groceries',
  min_amount: null,
  max_amount: null,
  fund_id: null,
  starts_on: null,
  matches: 9,
};

// PUT /settings answers with whatever the test hands `answer`; every other call gets an empty reply.
let answer: () => Promise<unknown>;
beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api).mockImplementation((path: string, opts?: { method?: string }) => {
    if (path === '/settings') return opts?.method === 'PUT' ? answer() : Promise.resolve(SETTINGS);
    if (path === '/funds') return Promise.resolve({ funds: [] });
    if (path === '/categories') return Promise.resolve([{ id: 1, name: 'Groceries', kind: 'expense' }]);
    if (path === '/rules') return Promise.resolve([RULE]);
    if (path.startsWith('/rules/preview')) return Promise.resolve({ matches: 9, by_hand: 2, past: 9, examples: [] });
    return Promise.resolve([]);
  });
});
afterEach(cleanup);

// Opens a folded card and returns it.
const openCard = async (title: string | RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name: title }));
  return screen.getByRole('button', { name: title }).closest('section')!;
};

describe('Settings cards that save', () => {
  it.each([['Leftover money'], ['Alerts']])(
    '%s shows the error under its own Save, then Saved. once a save works',
    async (title) => {
      render(<Settings onSignOut={() => {}} info={null} params={new URLSearchParams()} />);
      const card = await openCard(title);
      const save = await within(card).findByRole('button', { name: 'Save' });

      let fail: (err: Error) => void = () => {};
      answer = () =>
        new Promise((_, reject) => {
          fail = reject;
        });
      fireEvent.click(save);
      expect(within(card).getByRole('button', { name: 'Saving…' })).toHaveProperty('ariaDisabled', 'true');
      await act(async () => fail(new ApiError(500, 'Request failed (500)')));
      expect(within(card).getByRole('alert').textContent).toBe('Request failed (500)');
      expect(within(card).queryByText('Saved.')).toBeNull();

      answer = () => Promise.resolve({});
      await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Save' })));
      expect(within(card).getByRole('status').textContent).toBe('Saved.');
      expect(within(card).queryByRole('alert')).toBeNull();
    },
  );
});

describe('Settings rule sheet', () => {
  it('closes on Done when only the preview’s “set by hand” box appeared', async () => {
    render(<Settings onSignOut={() => {}} info={null} params={new URLSearchParams()} />);
    const card = await openCard(/^Auto-rules/);
    fireEvent.click(await within(card).findByRole('button', { name: /Kroger/ }));
    expect(await screen.findByLabelText('Also change the 2 ones I set by hand')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(vi.mocked(api).mock.calls.filter(([, opts]) => opts?.method)).toEqual([]);
  });
});
