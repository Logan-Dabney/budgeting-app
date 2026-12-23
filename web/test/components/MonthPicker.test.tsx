// The month arrows stop at the first month with a transaction, so no screen shows months from before.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { MonthPicker } from '../../src/components/MonthPicker.tsx';

vi.mock('../../src/api/client.ts', () => ({ api: vi.fn(async () => ({ month: '2026-03' })) }));
afterEach(cleanup);

const back = () => screen.getByRole('button', { name: 'Previous month' }) as HTMLButtonElement;

test('back stops at the first month, and at once the next time a picker shows', async () => {
  const onChange = vi.fn();
  const { unmount } = render(<MonthPicker month="2026-03" onChange={onChange} />);
  await waitFor(() => expect(back().disabled).toBe(true));
  expect(vi.mocked(api)).toHaveBeenCalledWith('/first-month');
  unmount();

  render(<MonthPicker month="2026-03" onChange={onChange} />);
  expect(back().disabled).toBe(true);
  cleanup();
  render(<MonthPicker month="2026-04" onChange={onChange} />);
  fireEvent.click(back());
  expect(onChange).toHaveBeenCalledWith('2026-03');
});

test("when the first month can't be fetched, the arrows still work", async () => {
  vi.resetModules();
  vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
  const { MonthPicker: Fresh } = await import('../../src/components/MonthPicker.tsx');
  render(<Fresh month="2020-01" onChange={() => {}} />);
  await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalled());
  expect(back().disabled).toBe(false);
});
