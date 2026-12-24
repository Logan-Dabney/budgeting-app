import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { BankSignInNotes } from '../../src/components/BankSignInNotes.tsx';

afterEach(cleanup);

test('names each bank to sign in to again and leads to it, and says nothing about the others', () => {
  const bank = { kind: 'bank', last_error: null, last_synced_at: '2026-12-03 18:00:00' };
  render(
    <BankSignInNotes
      items={[
        { ...bank, item_id: 'a/1', institution_name: 'Chase', needs_sign_in: true },
        { ...bank, item_id: 'b', institution_name: 'Ally', needs_sign_in: false, last_error: 'INSTITUTION_DOWN' },
        { ...bank, item_id: 'c', institution_name: null, needs_sign_in: true, last_synced_at: null },
      ]}
    />,
  );
  expect(screen.getByText(/Chase needs you to sign in again\. Nothing new has come in since Dec 3\./)).toBeTruthy();
  expect(screen.getByText(/A bank needs you to sign in again\. Nothing has come in yet\./)).toBeTruthy();
  expect(screen.queryByText(/Ally/)).toBeNull();
  const links = screen.getAllByRole('link', { name: 'Sign in again' });
  expect(links.map((l) => l.getAttribute('href'))).toEqual([
    '#/settings/accounts?from=budget&bank=a%2F1',
    '#/settings/accounts?from=budget&bank=c',
  ]);
});
