import { test, expect } from 'vitest';
import { backLink } from '../../src/screens/AccountSetup.tsx';

const link = (query: string) => backLink(new URLSearchParams(query));

test('the back link goes where you came from', () => {
  expect(link('from=accounts&edit=a1')).toEqual({ href: '#/accounts', label: 'Accounts' });
  expect(link('from=budget')).toEqual({ href: '#/budget', label: 'Budget' });
  expect(link('from=bills')).toEqual({ href: '#/bills', label: 'Bills' });
  expect(link('')).toEqual({ href: '#/settings', label: 'Settings' });
});

test('from Insights, back to the view you were on, and only a known one', () => {
  expect(link('from=insights&back=debt')).toEqual({ href: '#/insights?view=debt', label: 'Insights' });
  expect(link('from=insights&back=retire').href).toBe('#/insights?view=retire');
  expect(link('from=insights&back=invest').href).toBe('#/insights?view=invest');
  for (const back of ['', 'overview', 'nope', 'debt&x=1', '../settings']) {
    expect(link(`from=insights&back=${encodeURIComponent(back)}`).href).toBe('#/insights');
  }
});
