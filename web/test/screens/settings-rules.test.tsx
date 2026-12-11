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
