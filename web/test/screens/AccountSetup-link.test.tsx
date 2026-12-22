import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import AccountSetup from '../../src/screens/AccountSetup.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    if (path === '/link/token') throw new ApiError(502, 'INVALID_FIELD: OAuth redirect URI must be configured');
    return path === '/manual-accounts' ? { accounts: [], kinds: [], property_types: [] } : [];
  }),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockClear();
  window.history.replaceState(null, '', '/');
});
const show = () => render(<AccountSetup navigate={() => {}} params={new URLSearchParams()} />);

test('a return address Plaid does not know is explained', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Link a bank or card' }));
  await screen.findByText(/Plaid doesn’t know your return address yet/);
});

test('coming back from a bank with no link under way says so, once', async () => {
  window.history.replaceState(null, '', '/?oauth_state_id=abc#/settings/accounts');
  show();
  await screen.findByText(/came back to a different place/);
  expect(window.location.search).toBe('');
});
