// The message bar above the tab bar: it closes itself after TOAST_MS, or on ✕.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { Toast } from '../../src/components/Toast.tsx';
import { TOAST_MS } from '../../src/constants.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('closes itself once the time is up', () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  render(<Toast message="Saved." onClose={onClose} />);
  act(() => vi.advanceTimersByTime(TOAST_MS - 1));
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('✕ closes it, and the action runs its own handler', () => {
  const onClose = vi.fn();
  const onSelect = vi.fn();
  render(<Toast message="Hidden." action={{ label: 'Undo', onSelect }} onClose={onClose} />);
  fireEvent.click(screen.getByText('Undo'));
  expect(onSelect).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('Close message'));
  expect(onClose).toHaveBeenCalledTimes(1);
});
