// Through the whole app: Settings > Setup steps, a step's screen, and back to the steps.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, setToken } from '../../src/api/client.ts';
import App from '../../src/App.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

beforeEach(() => {
  let hidden = true;
  localStorage.clear();
  setToken('session');
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (path === '/settings') {
      if (options?.method === 'PUT') hidden = (options.body as { setupCardHidden: boolean }).setupCardHidden;
      return { setupCardHidden: hidden };
    }
    if (path === '/config')
      return {
        editable: true,
        settings: [
          {
            key: 'PLAID_CLIENT_ID',
            group: 'plaid',
            secret: true,
            needsPasscode: true,
            source: 'default',
            inEnv: false,
          },
        ],
      };
    if (path === '/manual-accounts') return { accounts: [] };
    if (path.startsWith('/budgets/suggested')) return { months: 0, categories: [], loading: false };
    if (path === '/funds') return { month: '2026-12', funds: [], totals: {} };
    if (path === '/info') return { person: { name: 'Owner', role: 'owner' } };
    if (path === '/backup') return {};
    if (path.startsWith('/summary'))
      return {
        month: path.split('month=')[1],
        income: 0,
        spent: 0,
        budgeted: 0,
        leftover: 0,
        from_funds: 0,
        carried: 0,
        categories: [],
      };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(api).mockReset();
  setToken('');
  window.location.hash = '';
});

const isOpen = (card: string) => screen.getByText(card).closest('section')!.classList.contains('open');

test('hidden steps are brought back, and are still there after a visit to one', async () => {
  window.location.hash = '#/settings';
  render(<App />);
  fireEvent.click(await screen.findByText('Setup steps'));
  fireEvent.click(await screen.findByRole('button', { name: 'Add keys' }));
  // The Plaid card is the open one.
  await waitFor(() => expect(isOpen('Bank linking (Plaid)')).toBe(true));
  expect(isOpen('Backups')).toBe(false);
  fireEvent.click(document.querySelector('.back-link')!);
  await screen.findByText('Set up your budget');
});

test('another tab opens at the top', async () => {
  render(<App />);
  await screen.findByRole('heading', { name: 'Budget' });
  vi.mocked(window.scrollTo).mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  await screen.findByRole('heading', { name: 'Activity' });
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
});
