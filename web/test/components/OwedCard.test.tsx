// Budget's "Owed to you" card, and settling a part from it: a payment, cash, or giving up on it.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { OwedCard } from '../../src/components/OwedCard.tsx';
import { localToday, shiftDay } from '../../src/utils/dates.ts';
import type { OwedPart, PaybackMatch } from '../../../shared/types/owed.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const sam: OwedPart = {
  split_id: 4,
  transaction_id: 'dinner',
  date: shiftDay(localToday(), -33),
  name: 'Bistro',
  owed_by: 'Sam',
  amount: 90,
  paid_back: 0,
  remaining: 90,
  closed_on: null,
};
const moneyIn = (id: string, name: string, amount: number, extra = {}) => ({
  transaction_id: id,
  date: sam.date,
  name,
  merchant_name: null,
  display_name: null,
  account_name: 'Checking',
  amount,
  pending: 0,
  pays_back: 0,
  splits: [],
  ...extra,
});
const samPays: PaybackMatch = {
  split_id: 4,
  owed_by: 'Sam',
  charge_name: 'Bistro',
  charge_date: sam.date,
  remaining: 90,
  transaction_id: 'zelle',
  payment_name: 'Zelle from Sam',
  payment_date: localToday(),
  payment_amount: 90,
  account_name: 'Checking',
  unused: 90,
  amount: 90,
  same_amount: true,
  same_name: true,
};
let matches: PaybackMatch[] = [];
let parts: OwedPart[] = [];
let applied: unknown[] = [];
let linked: unknown[] = [];
let answer: OwedPart = sam;
beforeEach(() => {
  parts = [sam];
  matches = [];
  applied = [];
  linked = [];
  answer = { ...sam, paid_back: 90, remaining: 0 };
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method) {
      applied = []; // a month with nothing left any more doesn't say what was divided
      return answer;
    }
    if (path === '/owed') return parts;
    if (path === '/owed/matches') return matches;
    if (path.endsWith('/paybacks')) return linked;
    if (path.endsWith('/suggestions')) return { applied };
    if (path.startsWith('/transactions?'))
      return [
        moneyIn('pay', 'ACME PAYROLL', -2600),
        moneyIn('charge', 'Kroger', 90),
        moneyIn('later', 'Zelle from Sam', -90, { pending: 1 }),
        moneyIn('used', 'Venmo', -90, { pays_back: 90 }),
        moneyIn('zelle', 'Zelle from Sam', -90),
      ];
    return {};
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.mocked(api).mockReset();
});
const writes = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, o]) => o?.method)
    .map(([path, o]) => [o?.method, path, o?.body]);

async function openSam() {
  const onChanged = vi.fn();
  render(<OwedCard navigate={() => {}} onChanged={onChanged} />);
  fireEvent.click(await screen.findByText('Sam'));
  return onChanged;
}

test('nothing owed, no card', async () => {
  parts = [];
  const { container } = render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

test('it shows the total, each person and how long it has been', async () => {
  parts = [sam, { ...sam, split_id: 5, owed_by: 'Lee', amount: 20.5, remaining: 10.5, paid_back: 10 }];
  render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await screen.findByText('$100.50');
  screen.getByText('Bistro · 33 days ago');
  screen.getByText('Bistro · 33 days ago · $10.00 paid back');
});

test('linking a payment: the likeliest first, only money that can be linked, and never by itself', async () => {
  const onChanged = await openSam();
  fireEvent.click(screen.getByRole('button', { name: 'Link a payment' }));
  await screen.findByText('Zelle from Sam');
  const names = [...document.querySelectorAll('.sheet .txn-name')].map((n) => n.textContent);
  expect(names).toEqual(['Zelle from Sam', 'ACME PAYROLL']);
  fireEvent.click(screen.getByText('Zelle from Sam'));
  expect(writes()).toEqual([]);
  expect(screen.getByLabelText('Amount')).toHaveProperty('value', '90.00');
  fireEvent.click(screen.getByRole('button', { name: 'Link this payment' }));
  await screen.findByText('All paid back ✓');
  expect(writes()).toEqual([['POST', '/owed/4/paybacks', { transaction_id: 'zelle', amount: 90 }]]);
  expect(onChanged).toHaveBeenCalled();
  expect(screen.queryByText(/already divided up/)).toBeNull();
});

test('a payment in a month you already planned says that can change', async () => {
  applied = [{ id: 1 }];
  await openSam();
  fireEvent.click(screen.getByRole('button', { name: 'Link a payment' }));
  fireEvent.click(await screen.findByText('Zelle from Sam'));
  fireEvent.click(screen.getByRole('button', { name: 'Link this payment' }));
  expect((await screen.findByText(/already divided up/)).querySelector('a')?.getAttribute('href')).toBe(
    `#/month-end?month=${sam.date.slice(0, 7)}`,
  );
});

test('cash: part of it, on a day you pick', async () => {
  answer = { ...sam, paid_back: 40, remaining: 50 };
  await openSam();
  fireEvent.click(screen.getByRole('button', { name: 'Paid me in cash' }));
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '100' } });
  screen.getByText('At most $90.00.');
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '40' } });
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save cash payment' }));
  await screen.findByText('$50.00');
  expect(writes()).toEqual([['POST', '/owed/4/paybacks', { cash: true, amount: 40, paid_on: '2026-12-01' }]]);
});

test('stop expecting it, and expect it again', async () => {
  answer = { ...sam, closed_on: localToday() };
  await openSam();
  fireEvent.click(screen.getByRole('button', { name: 'Stop expecting it' }));
  await screen.findByRole('button', { name: 'Link a late payment' });
  answer = sam;
  fireEvent.click(screen.getByRole('button', { name: 'Expect it again' }));
  await screen.findByRole('button', { name: 'Stop expecting it' });
  expect(writes()).toEqual([
    ['PUT', '/owed/4/closed', { closed: true }],
    ['PUT', '/owed/4/closed', { closed: false }],
  ]);
});

test('Done saves a payment you picked, and one already linked here is not offered again', async () => {
  linked = [{ id: 1, split_id: 4, transaction_id: 'pay', payment_name: 'ACME PAYROLL', amount: 5, date: sam.date }];
  await openSam();
  await screen.findByText('ACME PAYROLL');
  fireEvent.click(screen.getByRole('button', { name: 'Link a payment' }));
  fireEvent.click(await screen.findByText('Zelle from Sam'));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await screen.findByText('Zelle from Sam');
  expect(screen.queryByText('ACME PAYROLL')).toBeNull();
  fireEvent.click(screen.getByText('Zelle from Sam'));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await screen.findByText('All paid back ✓');
  expect(writes()).toEqual([['POST', '/owed/4/paybacks', { transaction_id: 'zelle', amount: 90 }]]);
});

test("it asks about money that may be Sam's; one tap links it, and Undo takes it off", async () => {
  matches = [samPays, { ...samPays, transaction_id: 'venmo', payment_name: 'Venmo', same_name: false }];
  const onChanged = vi.fn();
  render(<OwedCard navigate={() => {}} onChanged={onChanged} />);
  await screen.findByText("Is this Sam's $90.00?");
  expect(screen.queryByText(/^Venmo/)).toBeNull(); // one question at a time
  expect(writes()).toEqual([]);
  linked = [
    { id: 7, split_id: 9 },
    { id: 8, split_id: 4 },
  ];
  parts = [];
  matches = [];
  fireEvent.click(screen.getByRole('button', { name: 'Yes, link it' }));
  await screen.findByText('Linked $90.00 from Sam.');
  expect(writes()).toEqual([['POST', '/owed/4/paybacks', { transaction_id: 'zelle', amount: 90 }]]);
  expect(onChanged).toHaveBeenCalledTimes(1);
  // The card is gone with the last part, and Undo is still there.
  await waitFor(() => expect(screen.queryByText('Owed to you')).toBeNull());
  parts = [sam];
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await screen.findByText('Owed to you');
  expect(writes().at(-1)).toEqual(['DELETE', '/paybacks/8', undefined]);
});

test('No is remembered and can be undone; the next question waits until the message is gone', async () => {
  matches = [
    samPays,
    { ...samPays, transaction_id: 'part', payment_name: 'Zelle Sam', payment_amount: 300, unused: 200, same_amount: false }, // prettier-ignore
  ];
  const card = render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await screen.findByText("Is this Sam's $90.00?");
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  // A second tap in the same place answers nothing.
  expect(screen.queryByRole('group')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  screen.getByText("Is this Sam's $90.00?");
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close message' }));
  const question = screen.getByRole('group', { name: 'Is this $200.00 from Sam?' }).textContent;
  expect(question).toMatch(/Zelle Sam, \$300\.00 on .*\$200\.00 of it isn't linked yet\./);
  expect(question).toMatch(/\$90\.00 of the payment goes to it\./);
  card.unmount();
  render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await screen.findByText('Is this $200.00 from Sam?');
  expect(writes()).toEqual([]);
});

test('No holds without browser storage', async () => {
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('no storage');
  });
  matches = [
    samPays,
    { ...samPays, transaction_id: 'part', remaining: 90, unused: 40, amount: 40, same_amount: false },
  ];
  render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await screen.findByText("Is this Sam's $90.00?");
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close message' }));
  screen.getByText(/\$50\.00 would still be owed\./);
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close message' }));
  expect(screen.queryByRole('group')).toBeNull();
  get.mockRestore();
});

test('a notification opens the folded card and asks about its payment first; coming back looks again', async () => {
  localStorage.setItem('budget.open.budget.owed', '0');
  Element.prototype.scrollIntoView = vi.fn();
  matches = [samPays];
  render(<OwedCard navigate={() => {}} askAbout="venmo" onChanged={() => {}} />);
  await screen.findByText("Is this Sam's $90.00?");
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  matches = [samPays, { ...samPays, transaction_id: 'venmo', payment_name: 'Venmo', same_name: false }];
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText(/^Venmo, /);
});

test('coming back to the app does not change the question on screen for a better guess', async () => {
  const less = { ...samPays, transaction_id: 'part', unused: 40, amount: 40, same_amount: false };
  parts = [sam, { ...sam, split_id: 5, owed_by: 'Lee' }];
  matches = [less];
  render(<OwedCard navigate={() => {}} onChanged={() => {}} />);
  await screen.findByText('Is this $40.00 from Sam?');
  matches = [samPays, { ...samPays, split_id: 5, owed_by: 'Lee', transaction_id: 'venmo' }, { ...less }];
  vi.mocked(api).mockClear();
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/owed/matches'));
  await Promise.resolve();
  screen.getByText('Is this $40.00 from Sam?');
  // Once it is settled, the next one comes.
  matches = matches.slice(0, 2);
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText("Is this Sam's $90.00?");
});
