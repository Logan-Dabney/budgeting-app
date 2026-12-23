import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AccountSettingsLink } from '../../src/components/AccountSettingsLink.tsx';
import { backLink } from '../../src/screens/AccountSetup.tsx';

afterEach(cleanup);

// Issue #149: "Settings › Accounts" was plain text on Debt and Taxes.
test('it opens the account it is about, and the back link returns to the view it is on', () => {
  render(<AccountSettingsLink back="debt" edit="manual a&b" />);
  const href = screen.getByRole('link', { name: 'Settings › Accounts' }).getAttribute('href') ?? '';
  expect(href.startsWith('#/settings/accounts?')).toBe(true);
  const params = new URLSearchParams(href.split('?')[1]);
  expect(params.get('edit')).toBe('manual a&b');
  expect(backLink(params)).toEqual({ href: '#/insights?view=debt', label: 'Insights' });
});

test('without an account it only opens the screen', () => {
  render(<AccountSettingsLink back="taxes" />);
  expect(screen.getByRole('link').getAttribute('href')).not.toContain('edit');
});
