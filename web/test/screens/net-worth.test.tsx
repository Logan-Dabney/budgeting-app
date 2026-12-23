// Insights > Overview's net worth card: an account you add comes with its whole balance, so the
// card says which came in during the period shown.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import Insights from '../../src/screens/Insights.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));
afterEach(cleanup);

const show = async (names: string[]) => {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (!path.startsWith('/net-worth')) return new Promise(() => {}); // the other cards keep loading
    return {
      current: { cash: 100, investments: 0, other_assets: 0, liabilities: 0, home_value: 0, home_equity: null },
      points: [
        { date: '2026-06-25', net_worth: 50 },
        { date: '2026-12-23', net_worth: 100 },
      ],
      change: 50,
      since: '2026-06-25',
      accounts_added: names.map((name) => ({ name, date: '2026-09-14' })),
    };
  });
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  await screen.findByText(/since Jun 25/);
};

test('names the accounts added since, and counts the ones past three', async () => {
  await show(['Car']);
  screen.getByText(/^An account added since then can change this number: Car \(Sep 14(, 2026)?\)\.$/);
  cleanup();
  await show(['A', 'B', 'C', 'D', 'E']);
  screen.getByText(/^Accounts added .*: A \(.*\), B \(.*\), C \(.*\) and 2 more\.$/);
});

test('says nothing when none were', async () => {
  await show([]);
  expect(screen.queryByText(/added since/)).toBeNull();
});
