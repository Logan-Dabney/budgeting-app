// Settings > Appearance: the theme on this phone.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import page from '../../index.html?raw';
import { ThemePicker } from '../../src/components/ThemePicker.tsx';
import { applySavedTheme } from '../../src/hooks/useTheme.ts';

const root = document.documentElement;
const barColor = (mode: string) => document.querySelector(`meta[media*="${mode}"]`)?.getAttribute('content');

beforeEach(() => {
  localStorage.clear();
  delete root.dataset.theme;
  document.head.innerHTML = `
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="" />`;
});
afterEach(cleanup);

test('nothing picked yet: Original', () => {
  applySavedTheme();
  expect(root.dataset.theme).toBe('original');
  render(<ThemePicker />);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /Original/ }).checked).toBe(true);
});

test('a tap changes the app and the status bar right away, and the next start keeps it', () => {
  render(<ThemePicker />);
  fireEvent.click(screen.getByRole('radio', { name: /Night blue/ }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /Night blue/ }).checked).toBe(true);
  expect(root.dataset.theme).toBe('night-blue');
  expect([barColor('light'), barColor('dark')]).toEqual(['#eef1f6', '#000814']);

  delete root.dataset.theme;
  applySavedTheme();
  expect(root.dataset.theme).toBe('night-blue');
});

test("a saved theme this version doesn't have falls back to Original", () => {
  localStorage.setItem('budget.theme', 'coral');
  applySavedTheme();
  expect(root.dataset.theme).toBe('original');
});

test("when the phone can't save the choice, the app still changes to it", () => {
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  render(<ThemePicker />);
  fireEvent.click(screen.getByRole('radio', { name: /Quiet/ }));
  setItem.mockRestore();
  expect(root.dataset.theme).toBe('quiet');
});

test('index.html puts the saved theme on the page before the app loads', () => {
  render(<ThemePicker />);
  fireEvent.click(screen.getByRole('radio', { name: /Night blue/ }));
  delete root.dataset.theme;
  const script = /<script>([^]*?)<\/script>/.exec(page)?.[1] ?? '';
  new Function(script)();
  expect(root.dataset.theme).toBe('night-blue');
});
