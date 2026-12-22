// Settings > Keys and services: what is sent, and the passcode and bank questions in between.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ConfigSetting, ConfigSettings } from '../../../shared/types/config.ts';
import { api, ApiError } from '../../src/api/client.ts';
import Services from '../../src/screens/Services.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

const setting = (key: string, group: ConfigSetting['group'], more: Partial<ConfigSetting> = {}): ConfigSetting => ({
  key,
  group,
  secret: false,
  needsPasscode: true,
  source: 'default',
  inEnv: false,
  unusable: false,
  ...more,
});
let config: ConfigSettings;
let backup: { enabled: boolean; problem: string | null };
// What each PUT /config answers, in order; after that they succeed.
let answers: Error[];
let puts: unknown[];

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  answers = [];
  puts = [];
  backup = { enabled: true, problem: null };
  config = {
    editable: true,
    settings: [
      setting('PLAID_CLIENT_ID', 'plaid', { secret: true, source: 'env', inEnv: true, last4: '1111' }),
      setting('PLAID_SECRET', 'plaid', { secret: true, source: 'app', inEnv: true, last4: '2222' }),
      setting('PLAID_ENV', 'plaid', { source: 'env', inEnv: true, value: 'production' }),
      setting('PLAID_REDIRECT_URI', 'plaid', { value: '' }),
      setting('ANTHROPIC_API_KEY', 'ask', { secret: true }),
      setting('ASK_LIMIT_PER_HOUR', 'ask', { value: '20' }),
      setting('BACKUP_PASSPHRASE', 'backups', { secret: true, source: 'app' }),
      setting('BACKUP_KEEP_DAILY', 'backups', { value: '14' }),
      setting('TIMEZONE', 'general', { value: 'America/Denver', source: 'env', inEnv: true }),
      setting('AUTO_SYNC_HOURS', 'general', { value: '12', source: 'app' }),
    ],
  };
  vi.mocked(api).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    if (path === '/backup') return backup;
    if (path !== '/config') return [];
    if (options?.method === 'PUT') {
      puts.push(options.body);
      const failure = answers.shift();
      if (failure) throw failure;
    }
    return config;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const needsPasscode = () => new ApiError(403, 'Enter your passcode to save this.', { needs: 'passcode' });
const wrongPasscode = () => new ApiError(401, 'Unauthorized', { passcode: true });

// Opens a card and returns it.
async function open(name: RegExp) {
  render(<Services />);
  const toggle = await screen.findByRole('button', { name });
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  return within(toggle.closest('section') as HTMLElement);
}
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

test('a key shows where it comes from and its end, never as a value', async () => {
  const card = await open(/Bank linking/);
  expect((card.getByLabelText('Client ID') as HTMLInputElement).value).toBe('');
  card.getByText('From the server’s .env file, ends in 1111.');
  card.getByText(/Saved, ends in 2222\. Leave empty to keep it\./);
});

test('only what changed is sent, and a wrong passcode can be tried again', async () => {
  answers = [needsPasscode(), wrongPasscode()];
  const card = await open(/^Ask/);
  type(card.getByLabelText('Anthropic API key'), ' sk-new ');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  const sheet = within(await screen.findByRole('dialog', { name: 'Enter your passcode' }));
  type(sheet.getByLabelText('Passcode'), 'nope');
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await sheet.findByText("That passcode didn't work.");
  type(sheet.getByLabelText('Passcode'), 'right');
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await card.findByText('Saved.');
  expect(screen.queryByRole('dialog')).toBeNull();
  const values = { ANTHROPIC_API_KEY: 'sk-new' };
  expect(puts).toEqual([{ values }, { values, passcode: 'nope' }, { values, passcode: 'right' }]);
  expect((card.getByLabelText('Anthropic API key') as HTMLInputElement).value).toBe('');
});

test('linked banks are named before the Plaid account changes, and closing saves nothing', async () => {
  const banks = () => new ApiError(409, 'Banks…', { needs: 'confirmBanks', banks: ['First Bank', 'Second Bank'] });
  answers = [banks(), banks()];
  const card = await open(/Bank linking/);
  type(card.getByLabelText('Environment'), 'sandbox');
  type(card.getByLabelText('Secret'), 'sandbox-secret');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  let sheet = within(await screen.findByRole('dialog', { name: 'Change the Plaid account?' }));
  sheet.getByText('First Bank');
  sheet.getByText('Second Bank');
  fireEvent.click(sheet.getByRole('button', { name: 'Keep the current keys' }));
  await card.findByText('Not saved.');
  expect(puts).toHaveLength(1);
  expect((card.getByLabelText('Secret') as HTMLInputElement).value).toBe('sandbox-secret');

  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  sheet = within(await screen.findByRole('dialog', { name: 'Change the Plaid account?' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Change anyway' }));
  await card.findByText('Saved.');
  expect(puts[2]).toEqual({ values: { PLAID_ENV: 'sandbox', PLAID_SECRET: 'sandbox-secret' }, confirmBanks: true });
});

test('a refusal names the box, not the .env name', async () => {
  answers = [new ApiError(400, 'ASK_LIMIT_PER_HOUR must be a whole number from 1 to 20')];
  const card = await open(/^Ask/);
  type(card.getByLabelText('Most questions an hour'), '99');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Most questions an hour must be a whole number from 1 to 20');
});

test('emptying a box goes back to .env, unless the value is from there', async () => {
  const card = await open(/Time zone/);
  type(card.getByLabelText('Hours between bank syncs'), '');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Saved.');
  expect(puts).toEqual([{ values: { AUTO_SYNC_HOURS: null } }]);
  type(card.getByLabelText('Time zone'), '');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText(/Time zone is set in the server’s \.env file/);
  expect(puts).toHaveLength(1);
});

test('removing sends the whole group, after a question', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const card = await open(/Bank linking/);
  fireEvent.click(card.getByRole('button', { name: 'Remove what’s saved here' }));
  expect(puts).toEqual([]);
  expect(confirm.mock.calls[0][0]).toMatch(/\.env file are used instead/);
  fireEvent.click(card.getByRole('button', { name: 'Remove what’s saved here' }));
  await waitFor(() =>
    expect(puts).toEqual([
      { values: { PLAID_CLIENT_ID: null, PLAID_SECRET: null, PLAID_ENV: null, PLAID_REDIRECT_URI: null } },
    ]),
  );
});

test('the backups card warns about the passphrase, fewer copies and a missing folder', async () => {
  backup = { enabled: false, problem: 'the backup folder (BACKUP_DIR) is not set' };
  const card = await open(/^Backups/);
  await card.findByText(/Backups are still off: the backup folder/);
  type(card.getByLabelText('Passphrase'), 'a new passphrase');
  card.getByText(/Save it in your password manager first.*still need the old one/);
  type(card.getByLabelText('Daily backups to keep'), '3');
  card.getByText(/the next backup deletes the oldest/);
});

test('a value that cannot be read opens its card and says so', async () => {
  config.settings[4] = setting('ANTHROPIC_API_KEY', 'ask', { secret: true, source: 'app', unusable: true });
  render(<Services />);
  await screen.findByText(/Can’t be read any more: Anthropic API key\. Enter it again\. Ask is off until then\./);
});

test('demo mode shows no settings', async () => {
  config = { editable: false, settings: [] };
  render(<Services />);
  await screen.findByText(/Demo mode doesn’t show or change keys/);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});
