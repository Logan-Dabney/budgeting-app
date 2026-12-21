// Settings › Auto-rules with fund-only rules (issue #153): the list shows a rule
// with no category, and the rule sheet saves one with category_id null and
// without "Also change the ones I set by hand".
import { test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import Settings from '../../src/screens/Settings.tsx';

const calls: { path: string; method?: string; body?: unknown }[] = [];

vi.mock('../../src/api/push.ts', () => ({
  pushSupport: () => 'unsupported',
  currentSubscription: async () => null,
  enablePush: async () => {},
  disablePush: async () => {},
}));
vi.mock('../../src/api/faceid.ts', () => ({
  faceIdCancelled: () => false,
  faceIdSupported: async () => false,
  setUpFaceId: async () => {},
  faceIdKeyOnThisDevice: () => '',
  forgetFaceIdKey: () => {},
  turnOffFaceId: async () => false,
}));
vi.mock('../../src/api/client.ts', () => ({
  ApiError: class extends Error {},
  faceIdOnThisDevice: () => false,
  setFaceIdOnThisDevice: () => {},
  api: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    if (path === '/categories') return [{ id: 1, name: 'Groceries', kind: 'expense' }];
    if (path === '/rules') {
      if (options?.method) return { id: 9, recategorized: 0, released: 0 };
      return [
        {
          id: 5,
          pattern: 'Chipotle',
          category_id: null,
          category: null,
          min_amount: null,
          max_amount: null,
          fund_id: 3,
          starts_on: null,
          matches: 6,
        },
        {
          id: 4,
          pattern: 'Costco',
          category_id: 1,
          category: 'Groceries',
          min_amount: null,
          max_amount: null,
          fund_id: null,
          starts_on: null,
          matches: 3,
        },
        // Two rules for the same words: the newer one takes over from Dec 4.
        {
          id: 7,
          pattern: 'Starbucks',
          category_id: 1,
          category: 'Health',
          min_amount: null,
          max_amount: null,
          fund_id: null,
          starts_on: '2026-12-04',
          matches: 1,
        },
        {
          id: 6,
          pattern: 'starbucks',
          category_id: 1,
          category: 'Groceries',
          min_amount: null,
          max_amount: null,
          fund_id: null,
          starts_on: null,
          matches: 2,
        },
      ];
    }
    if (path === '/funds') return { funds: [{ id: 3, name: 'Fun money', groups: [] }] };
    if (path.startsWith('/rules/preview')) return { matches: 2, by_hand: 1, past: 2, examples: ['Target'] };
    if (path === '/rules/suggestions' || path === '/passkeys') return [];
    return {};
  }),
}));

beforeEach(() => localStorage.setItem('budget.open.settings.rules', '1'));
afterEach(() => {
  cleanup();
  calls.length = 0;
  localStorage.clear();
});

test('lists a fund-only rule as leaving the category alone', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  expect(await screen.findByText(/Category left as is · 🪣 Fun money · 6 transactions/)).toBeTruthy();
});

test('saves a fund-only rule with no category and no hand-picked release', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  const listed = await screen.findByText(/Category left as is/);
  // The Add beside the Auto-rules heading.
  const section = listed.closest('section') ?? document.body;
  fireEvent.click(within(section as HTMLElement).getAllByRole('button', { name: 'Add' })[0]);
  const sheet = await screen.findByRole('dialog');
  fireEvent.change(within(sheet).getByLabelText('If the merchant or description mentions'), {
    target: { value: 'Target' },
  });
  await waitFor(() => expect(within(sheet).getByText(/Also change the 1 one I set by hand/)).toBeTruthy());
  fireEvent.change(within(sheet).getByLabelText('Put it in'), { target: { value: '' } });
  expect(within(sheet).queryByText(/Also change the/)).toBeNull();
  fireEvent.change(within(sheet).getByLabelText('And pay it from'), { target: { value: '3' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/rules' && c.method === 'POST')).toBe(true));
  expect(calls.find((c) => c.path === '/rules' && c.method === 'POST')?.body).toMatchObject({
    pattern: 'Target',
    category_id: null,
    fund_id: 3,
    include_by_hand: false,
  });
});

// Review of #153, finding 2: an existing category rule can't be turned into a
// fund-only one, which would move its past transactions back to the bank's category.
test('offers no "Leave the category as it is" on an existing category rule', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /Costco/ }));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).getByRole('option', { name: 'Groceries' })).toBeTruthy();
  expect(within(sheet).queryByRole('option', { name: 'Leave the category as it is' })).toBeNull();
});

test('offers "Leave the category as it is" on a rule that is already fund-only', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /Chipotle/ }));
  const sheet = await screen.findByRole('dialog');
  expect(within(sheet).getByRole('option', { name: 'Leave the category as it is' })).toBeTruthy();
});

// Review of #171: the older of two rules for the same words says until when it sorts, and a rule
// changed with re-sorting off sorts new ones from today.
test('lists the older of two rules for the same words until the day before the newer one starts', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  expect(await screen.findByText('→ Groceries · 2 transactions · until Thu, Dec 3')).toBeTruthy();
  expect(screen.getByText('→ Health · 1 transaction · from Fri, Dec 4')).toBeTruthy();
  expect(screen.getByText(/→ Groceries · 3 transactions$/)).toBeTruthy();
});

test('a dated rule with re-sorting off sorts new ones from today', async () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /Health/ }));
  const sheet = await screen.findByRole('dialog');
  expect(await within(sheet).findByText(/New ones from today on get sorted\./)).toBeTruthy();
});
