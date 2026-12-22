// Unlinking a bank when Plaid can't be told: the app offers to remove it here alone.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import AccountSetup from '../../src/screens/AccountSetup.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

let deletes: string[] = [];
let failure: Error;

beforeEach(() => {
  deletes = [];
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'DELETE') {
      deletes.push(path);
      if (!path.includes('here_only')) throw failure;
      return { removed: 'bank' };
    }
    if (path === '/items')
      return [{ item_id: 'bank', institution_name: 'My Bank', kind: 'bank', accounts: [], last_synced_at: null }];
    if (path === '/manual-accounts') return { accounts: [], types: [] };
    return [];
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function unlink(...answers: boolean[]) {
  const confirm = vi.spyOn(window, 'confirm');
  for (const answer of answers) confirm.mockReturnValueOnce(answer);
  render(<AccountSetup navigate={() => {}} params={new URLSearchParams()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
  return confirm;
}

test('it asks before removing the bank from the app alone, and then does', async () => {
  failure = new ApiError(502, 'Plaid keys are missing.');
  const confirm = await unlink(true, true);
  await waitFor(() => expect(deletes).toEqual(['/items/bank', '/items/bank?here_only=true']));
  expect(confirm.mock.calls[1][0]).toMatch(/Plaid keys are missing\.[^]*stays connected at Plaid/);
  expect(screen.queryByText('Plaid keys are missing.')).toBeNull();
});

test('saying no keeps the bank and shows why', async () => {
  failure = new ApiError(502, 'Plaid keys are missing.');
  await unlink(true, false);
  await screen.findByText('Plaid keys are missing.');
  expect(deletes).toEqual(['/items/bank']);
});

test('other failures are shown without the offer', async () => {
  failure = new ApiError(404, 'Not found');
  const confirm = await unlink(true);
  await screen.findByText('Not found');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(deletes).toEqual(['/items/bank']);
});
