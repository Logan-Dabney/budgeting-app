import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSave } from '../../src/hooks/useSave.ts';

describe('useSave', () => {
  it('reports saved only when the save worked', async () => {
    const { result } = renderHook(() => useSave());
    await act(() => result.current.save(async () => {}));
    expect(result.current.saved).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('reports the error, not saved, when the save failed', async () => {
    const { result } = renderHook(() => useSave());
    await act(() => result.current.save(async () => {}));
    await act(() =>
      result.current.save(async () => {
        throw new Error('Request failed (500)');
      }),
    );
    expect(result.current.saved).toBe(false);
    expect(result.current.error?.message).toBe('Request failed (500)');
    expect(result.current.saving).toBe(false);
  });
});
