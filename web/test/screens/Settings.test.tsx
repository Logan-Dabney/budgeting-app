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
  it.each([['Leftover money']])(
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

describe('Alert settings save by themselves', () => {
  const show = async () => {
    const view = render(<Settings onSignOut={() => {}} info={null} params={new URLSearchParams()} />);
    return { ...view, card: within(await openCard(/^Alerts/)) };
  };
  const sent = () =>
    vi
      .mocked(api)
      .mock.calls.filter(([, opts]) => opts?.method === 'PUT')
      .map(([, opts]) => opts?.body);
  beforeEach(() => {
    vi.mocked(api).mockClear();
    answer = () => Promise.resolve({});
  });

  it('a switch and an hour save when they change, and only that setting', async () => {
    const { card } = await show();
    await act(async () => fireEvent.click(await card.findByRole('checkbox', { name: 'Large charges' })));
    expect(card.getByRole('status').textContent).toBe('Saved.');
    // The server's own answer here still says on: what was changed stands.
    expect(card.getByRole<HTMLInputElement>('checkbox', { name: 'Large charges' }).checked).toBe(false);
    expect(card.queryByLabelText('Any charge over')).toBeNull();
    await act(async () =>
      fireEvent.change(card.getByLabelText('Send it at, Sunday summary'), { target: { value: '20' } }),
    );
    expect(sent()).toEqual([{ largeAlertsEnabled: false }, { digestHour: 20 }]);
  });

  it('a switch that didn’t save goes back, and says why', async () => {
    const { card } = await show();
    answer = () => Promise.reject(new ApiError(500, 'Request failed (500)'));
    await act(async () => fireEvent.click(await card.findByRole('checkbox', { name: 'Refund posted' })));
    expect(card.getByRole('alert').textContent).toBe('That didn’t save. Request failed (500)');
    const box = card.getByRole<HTMLInputElement>('checkbox', { name: 'Refund posted' });
    expect(box.checked).toBe(true);
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.click(box));
    expect(card.queryByRole('alert')).toBeNull();
  });

  it('quick taps are saved one after another, and the last one stands', async () => {
    const { card } = await show();
    const done: ((err?: Error) => void)[] = [];
    answer = () => new Promise((resolve, reject) => done.push((err) => (err ? reject(err) : resolve({}))));
    const box = await card.findByRole<HTMLInputElement>('checkbox', { name: 'Large charges' });
    await act(async () => fireEvent.click(box));
    await act(async () => fireEvent.click(box));
    expect(sent()).toEqual([{ largeAlertsEnabled: false }]);
    await act(async () => done[0](new Error('offline')));
    expect(sent()).toEqual([{ largeAlertsEnabled: false }, { largeAlertsEnabled: true }]);
    await act(async () => done[1]());
    expect(box.checked).toBe(true);
    expect(card.queryByRole('alert')).toBeNull();
  });

  it('a number saves when you leave its box, and never as empty', async () => {
    const { card } = await show();
    const box = await card.findByLabelText<HTMLInputElement>('Any charge over');
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(card.getByRole('alert').textContent).toContain('needs a number');
    expect(sent()).toEqual([]);

    answer = () => Promise.reject(new Error('offline'));
    fireEvent.change(box, { target: { value: '250' } });
    await act(async () => fireEvent.blur(box));
    expect(box.value).toBe('250');
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.blur(box));
    expect(sent()).toEqual([{ largeChargeAmount: 250 }, { largeChargeAmount: 250 }]);
    expect(card.queryByRole('alert')).toBeNull();
  });

  it('a number that failed keeps its error while other settings save', async () => {
    const { card } = await show();
    const box = await card.findByLabelText<HTMLInputElement>('Any charge over');
    const refused = () => Promise.reject(new Error('offline'));
    answer = refused;
    fireEvent.change(box, { target: { value: '250' } });
    await act(async () => {
      fireEvent.blur(box); // a tap on a switch leaves the box first: two saves at once
      fireEvent.click(card.getByRole('checkbox', { name: 'Refund posted' }));
      await Promise.resolve();
      answer = () => Promise.resolve({});
    });
    expect(sent()).toEqual([{ largeChargeAmount: 250 }, { refundAlertsEnabled: false }]);
    expect(box.value).toBe('250');
    expect(card.getByRole('alert').textContent).toBe('That didn’t save. offline');
    // Typing again: nothing said about the last save holds any more.
    fireEvent.change(box, { target: { value: '500' } });
    await act(async () => fireEvent.blur(box));
    expect(card.queryByRole('alert')).toBeNull();
    expect(sent()).toHaveLength(2); // 500 is what's saved
  });

  it('two failed numbers in a row: the first one can still be tried again', async () => {
    const { card } = await show();
    const box = await card.findByLabelText<HTMLInputElement>('Any charge over');
    answer = () => Promise.reject(new Error('offline'));
    for (const value of ['250', '300', '250']) {
      fireEvent.change(box, { target: { value } });
      await act(async () => fireEvent.blur(box));
    }
    expect(sent()).toHaveLength(3);
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.blur(box));
    expect(card.queryByRole('alert')).toBeNull();
  });

  it('folding the card keeps the number being typed, and leaving the app or the screen saves it', async () => {
    const { card, unmount } = await show();
    const box = await card.findByLabelText<HTMLInputElement>('Any charge over');
    fireEvent.change(box, { target: { value: '300' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Alerts' })));
    fireEvent.click(screen.getByRole('button', { name: 'Alerts' }));
    expect(card.getByLabelText<HTMLInputElement>('Any charge over').value).toBe('300');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    hidden.mockRestore();
    expect(sent()).toEqual([{ largeChargeAmount: 300 }]);
    fireEvent.change(card.getByLabelText('Of at least'), { target: { value: '35' } });
    unmount();
    await act(async () => {});
    expect(sent()).toEqual([{ largeChargeAmount: 300 }, { refundAlertAmount: 35 }]);
  });

  it('a switch that fails after you left says so when you come back', async () => {
    const first = await show();
    let fail: (err: Error) => void = () => {};
    answer = () => new Promise((_, reject) => (fail = reject));
    await act(async () => fireEvent.click(await first.card.findByRole('checkbox', { name: 'New subscription found' })));
    first.unmount();
    await act(async () => fail(new Error('offline')));
    localStorage.clear();
    render(<Settings onSignOut={() => {}} info={null} params={new URLSearchParams()} />);
    // Said on the folded card too.
    const card = within(await openCard(/^Alerts ?Not saved/));
    const box = await card.findByRole<HTMLInputElement>('checkbox', { name: 'New subscription found' });
    expect(box.checked).toBe(true);
    expect(card.getByRole('alert').textContent).toBe('That didn’t save. offline');
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.click(box));
    expect(card.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('a number you took back before its save failed is not sent later', async () => {
    const first = await show();
    let fail: (err: Error) => void = () => {};
    answer = () => new Promise((_, reject) => (fail = reject));
    const box = await first.card.findByLabelText<HTMLInputElement>('Any charge over');
    fireEvent.change(box, { target: { value: '300' } });
    await act(async () => fireEvent.blur(box));
    fireEvent.change(box, { target: { value: '500' } });
    await act(async () => fail(new Error('offline')));
    expect(first.card.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.blur(box));
    first.unmount();
    localStorage.clear();
    const { card } = await show();
    expect((await card.findByLabelText<HTMLInputElement>('Any charge over')).value).toBe('500');
    expect(sent()).toEqual([{ largeChargeAmount: 300 }]);
  });

  it('a save that fails after one that worked goes back to the one that worked', async () => {
    const { card } = await show(); // the loaded settings keep saying on, as when the reload fails
    const box = await card.findByRole<HTMLInputElement>('checkbox', { name: 'Refund posted' });
    await act(async () => fireEvent.click(box));
    answer = () => Promise.reject(new Error('offline'));
    await act(async () => fireEvent.click(box));
    expect(box.checked).toBe(false);
    expect(card.getByRole('alert').textContent).toBe('That didn’t save. offline');
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.click(box));
  });

  it('a number that fails after you left is there, with why, when you come back', async () => {
    const first = await show();
    answer = () => Promise.reject(new Error('offline'));
    fireEvent.change(await first.card.findByLabelText('Any charge over'), { target: { value: '275' } });
    first.unmount();
    await act(async () => {});
    localStorage.clear(); // the card starts folded again
    const { card } = await show();
    const box = await card.findByLabelText<HTMLInputElement>('Any charge over');
    expect(box.value).toBe('275');
    expect(card.getByRole('alert').textContent).toBe('That didn’t save. offline');
    answer = () => Promise.resolve({});
    await act(async () => fireEvent.blur(box));
    expect(card.queryByRole('alert')).toBeNull();
  });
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

const OWNER = { name: 'Alex', role: 'owner' as const };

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
