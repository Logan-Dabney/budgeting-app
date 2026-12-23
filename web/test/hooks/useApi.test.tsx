import { test, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useApi } from '../../src/hooks/useApi.ts';

const deferred = () => {
  // The Promise constructor runs its function straight away, so both are set before they're returned.
  let resolve!: (value: string) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

test('loads data, then reloads on demand', async () => {
  let n = 0;
  const { result } = renderHook(() => useApi(async () => ++n, []));
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.data).toBe(1));
  expect(result.current.loading).toBe(false);
  await act(() => result.current.reload());
  expect(result.current.data).toBe(2);
});

test('keeps the last data and shows the error when a load fails', async () => {
  let fail = false;
  const { result } = renderHook(() =>
    useApi(async () => {
      if (fail) throw new Error('offline');
      return 'ok';
    }, []),
  );
  await waitFor(() => expect(result.current.data).toBe('ok'));
  fail = true;
  await act(() => result.current.reload());
  expect(result.current.error?.message).toBe('offline');
  expect(result.current.data).toBe('ok');
});

test('a slow answer for an older month never replaces a newer one', async () => {
  const pending: Record<string, ReturnType<typeof deferred>> = { '2026-10': deferred(), '2026-11': deferred() };
  const { result, rerender } = renderHook(({ month }) => useApi(() => pending[month].promise, [month]), {
    initialProps: { month: '2026-10' },
  });
  rerender({ month: '2026-11' });
  // The newer month answers first, then the older one turns up late.
  await act(async () => pending['2026-11'].resolve('november'));
  await act(async () => pending['2026-10'].resolve('october'));
  expect(result.current.data).toBe('november');
});

test('a reload kept from before the deps changed loads what is wanted now', async () => {
  const load = vi.fn(async (what: string) => what);
  const { result, rerender } = renderHook(({ what }) => useApi(() => load(what), [what]), {
    initialProps: { what: 'shopping' },
  });
  const kept = result.current.reload;
  rerender({ what: 'all' });
  await act(() => kept());
  expect(load).toHaveBeenLastCalledWith('all');
  expect(result.current.data).toBe('all');
});
