import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Settings from '../../src/screens/Settings.tsx';
import type { RecentProblem } from '../../../shared/types/problems.ts';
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
  paycheckAlertsEnabled: true,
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
let problems: RecentProblem[] = [];
beforeEach(() => {
  localStorage.clear();
  problems = [];
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api).mockImplementation((path: string, opts?: { method?: string }) => {
    if (path === '/settings') return opts?.method === 'PUT' ? answer() : Promise.resolve(SETTINGS);
    if (path === '/funds') return Promise.resolve({ funds: [] });
    if (path === '/categories') return Promise.resolve([{ id: 1, name: 'Groceries', kind: 'expense' }]);
    if (path === '/rules') return Promise.resolve([RULE]);
    if (path === '/problems') return Promise.resolve({ problems });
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

const OWNER = { id: 1, name: 'Alex', role: 'owner' as const };

describe('Recent problems', () => {
  const show = (info: { version?: string; demo?: boolean } = { version: '1.2.3' }) =>
    render(<Settings onSignOut={() => {}} info={{ person: OWNER, ...info }} params={new URLSearchParams()} />);
  const problem = (message: string, extra: Partial<RecentProblem> = {}): RecentProblem => {
    const at = '2026-12-01T18:00:00.000Z';
    return { level: 'warning', message, count: 1, firstAt: at, lastAt: at, ...extra };
  };

  it('says so when there are none', async () => {
    show();
    const card = await openCard(/Recent problems\s*None/);
    expect(within(card).getByText(/logged no errors or warnings/)).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /Copy/ })).toBeNull();
  });

  it('lists five, the rest on request, and copies the ones shown with the version', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    problems = [
      problem('Backup failed: disk full', { level: 'error', count: 3, firstAt: '2026-11-30T18:00:00.000Z' }),
      ...[2, 3, 4, 5, 6, 7].map((n) => problem(`problem ${n}`)),
    ];
    show();
    const card = await openCard(/Recent problems\s*7/);
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
    expect(within(card).getAllByRole('listitem')[0].textContent).toMatch(/Error · Dec 1, .* 3 times since Nov 30$/);
    await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Copy these 5' })));
    expect(writeText.mock.calls[0][0].split('\n')).toHaveLength(6);
    fireEvent.click(within(card).getByRole('button', { name: 'Show 2 more' }));
    expect(within(card).getAllByRole('listitem')).toHaveLength(7);
    await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Copy all 7' })));
    const copied = writeText.mock.calls[1][0].split('\n');
    expect(copied).toHaveLength(8);
    expect(copied[0]).toBe('Budget 1.2.3');
    expect(copied[1]).toBe(
      '2026-12-01T18:00:00.000Z Error: Backup failed: disk full (3 times since 2026-11-30T18:00:00.000Z)',
    );
    expect(within(card).getByRole('status').textContent).toBe('Copied. Take out names before you post it.');
    fireEvent.click(within(card).getByRole('button', { name: 'Show less' }));
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
  });

  it('says it could not load them instead of pointing to itself, and tries again', async () => {
    const answers = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation((path, opts) =>
      path === '/problems'
        ? Promise.reject(new ApiError(500, 'Settings > Recent problems has details.'))
        : answers(path, opts),
    );
    show();
    const card = await openCard(/Recent problems/);
    const alert = await within(card).findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load recent problems.");
    expect(within(card).queryByText(/logged no errors/)).toBeNull();
    vi.mocked(api).mockImplementation(answers);
    await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Try again' })));
    expect(within(card).getByText(/logged no errors/)).toBeTruthy();
  });

  it('is not there in demo mode', async () => {
    show({ demo: true });
    await screen.findByRole('button', { name: /Backups/ });
    expect(screen.queryByRole('button', { name: /Recent problems/ })).toBeNull();
    expect(vi.mocked(api).mock.calls.some(([path]) => path === '/problems')).toBe(false);
  });
});
