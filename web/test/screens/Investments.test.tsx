import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Investments from '../../src/screens/Investments.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('linking a brokerage from Insights keeps the way back to Invest', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ accounts: [] }));
  const navigate = vi.fn();
  render(<Investments navigate={navigate} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Link a brokerage' }));
  expect(navigate).toHaveBeenCalledWith('settings/accounts', { from: 'insights', back: 'invest' });
});
