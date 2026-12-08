import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useError } from '../../src/hooks/useError.ts';

describe('useError', () => {
  it('keeps an Error as it is, wraps anything else, and clears on null', () => {
    const { result } = renderHook(() => useError());
    const boom = new Error('boom');
    act(() => result.current[1](boom));
    expect(result.current[0]).toBe(boom);
    act(() => result.current[1]('plain text'));
    expect(result.current[0]?.message).toBe('plain text');
    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
  });

  it('gives the same setError on every render', () => {
    const { result, rerender } = renderHook(() => useError());
    const first = result.current[1];
    rerender();
    expect(result.current[1]).toBe(first);
  });
});
