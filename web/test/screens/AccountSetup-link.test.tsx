import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import AccountSetup from '../../src/screens/AccountSetup.tsx';

// Plaid's window, stood in for: what it was opened with, and its callbacks.
type LinkOptions = {
  token: string;
  receivedRedirectUri?: string;
  onSuccess: (publicToken: string, metadata: { institution: null }) => Promise<void>;
  onExit: (err: null) => void;
};
const plaid = vi.hoisted(() => ({ options: null as unknown }));
vi.mock('react-plaid-link', () => ({
  usePlaidLink: (options: unknown) => {
    plaid.options = options;
    return { open: () => {}, ready: true };
  },
}));
const opened = () => plaid.options as LinkOptions;

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    if (path === '/link/token') throw new ApiError(502, 'INVALID_FIELD: OAuth redirect URI must be configured');
    return path === '/manual-accounts' ? { accounts: [], kinds: [], property_types: [] } : [];
  }),
}));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  plaid.options = null;
  vi.mocked(api).mockClear();
  window.history.replaceState(null, '', '/');
});
const show = () => render(<AccountSetup navigate={() => {}} params={new URLSearchParams()} />);

test('a return address Plaid does not know is explained', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Link a bank or card' }));
  const message = await screen.findByText(/Plaid doesn’t know your return address yet/);
  // It is above the button, so it comes into view.
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  expect(document.activeElement?.contains(message)).toBe(true);
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(document.activeElement);
});

test('coming back from a bank with no link under way says so, once', async () => {
  window.history.replaceState(null, '', '/?oauth_state_id=abc#/settings/accounts');
  show();
  await screen.findByText(/came back to a different place/);
  expect(window.location.search).toBe('');
});

// Back from the bank the link was started for.
const comeBack = async () => {
  sessionStorage.setItem('budget.pendingLink', JSON.stringify({ token: 'link-1', kind: 'bank' }));
  window.history.replaceState(null, '', '/?oauth_state_id=abc#/settings/accounts');
  show();
  await screen.findByText(/No accounts yet/);
};

test('coming back to the link under way carries on with it', async () => {
  await comeBack();
  expect(opened()).toMatchObject({
    token: 'link-1',
    receivedRedirectUri: expect.stringContaining('oauth_state_id=abc'),
  });
  expect(screen.queryByText(/came back to a different place/)).toBeNull();
});

const link = (exchange: () => Promise<unknown>) => () => {
  const answer = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path: string, options) => {
    if (path !== '/link/exchange') return answer(path, options);
    vi.mocked(api).mockImplementation(answer);
    return exchange();
  });
  void opened().onSuccess('public-1', { institution: null });
};
test.each([
  ['linked', link(async () => ({}))],
  ['still linking', link(() => new Promise(() => {}))],
  ['linking failed', link(async () => Promise.reject(new Error('offline')))],
  ['cancelled', () => opened().onExit(null)],
])('%s: opening the screen again is not taken for another return', async (_, finish) => {
  await comeBack();
  await act(async () => finish());
  expect(window.location.search).toBe('');
  cleanup();
  show();
  await screen.findByText(/No accounts yet/);
  expect(screen.queryByText(/came back to a different place/)).toBeNull();
});
