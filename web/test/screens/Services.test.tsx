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
  await card.findByText(/^Saved\. If a key is wrong/);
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
  await card.findByText(/^Saved\./);
  expect(puts[2]).toEqual({ values: { PLAID_ENV: 'sandbox', PLAID_SECRET: 'sandbox-secret' }, confirmBanks: true });
});

test('a refusal names the box, not the .env name', async () => {
  answers = [new ApiError(400, 'ASK_LIMIT_PER_HOUR must be a whole number from 1 to 20')];
  const card = await open(/^Ask/);
  type(card.getByLabelText('Most questions an hour'), '99');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  const error = await card.findByText('Most questions an hour must be a whole number from 1 to 20');
  const box = card.getByLabelText('Most questions an hour');
  expect(box.getAttribute('aria-invalid')).toBe('true');
  expect(box.getAttribute('aria-describedby')).toContain(error.id);
  await waitFor(() => expect(document.activeElement).toBe(box));
  type(box, '9');
  expect(card.queryByText(/must be a whole number/)).toBeNull();
});

test('emptying a box goes back to .env, unless the value is from there', async () => {
  config.settings.push(setting('VAPID_SUBJECT', 'general', { value: 'mailto:a@b.co', source: 'env', inEnv: true }));
  const card = await open(/Time zone/);
  type(card.getByLabelText('Hours between bank syncs'), '');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Saved.');
  expect(puts).toEqual([{ values: { AUTO_SYNC_HOURS: null } }]);
  type(card.getByLabelText('Contact for notifications'), '');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText(/Contact for notifications is set in the server’s \.env file/);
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

test('the backups card says Off while the folder is missing', async () => {
  backup = { enabled: false, problem: 'the backup folder (BACKUP_DIR) is not set' };
  const card = await open(/^Backups/);
  await card.findByText(/Backups are still off: the backup folder/);
  card.getByRole('button', { name: /^Backups\s*Off$/ });
});

test('a new passphrase and fewer copies come with a warning, 0 and empty included', async () => {
  config.settings[7] = setting('BACKUP_KEEP_DAILY', 'backups', { value: '60', source: 'app' });
  const card = await open(/^Backups/);
  type(card.getByLabelText('Passphrase'), 'a new passphrase');
  card.getByText(/Save it in your password manager first.*still need the old one/);
  const count = card.getByLabelText('Daily backups to keep');
  for (const fewer of ['3', '0']) {
    type(count, fewer);
    card.getByText(/the next backup deletes the oldest ones over this number/);
  }
  type(count, '');
  card.getByText(/If that’s fewer, the next backup deletes/);
  type(count, '61');
  expect(card.queryByText(/next backup deletes/)).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(card.getByRole('button', { name: 'Remove what’s saved here' }));
  expect(confirm.mock.calls[0][0]).toMatch(/still need the passphrase.*the next backup deletes the oldest/);
});

test('entering an unreadable passphrase again turns the card back on', async () => {
  backup = { enabled: false, problem: 'no passphrase is set' };
  config.settings[6] = setting('BACKUP_PASSPHRASE', 'backups', { secret: true, source: 'app', unusable: true });
  const card = await open(/^Backups/);
  expect(card.queryByText(/still off/)).toBeNull();
  type(card.getByLabelText('Passphrase'), 'the passphrase again');
  backup = { enabled: true, problem: null };
  config = { ...config, settings: config.settings.map((s) => ({ ...s, unusable: false })) };
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Saved.');
  expect(card.queryByText(/still off/)).toBeNull();
  card.getByRole('button', { name: /^Backups\s*On$/ });
});

test('what is typed during a save stays, and a notice scrolls into view', async () => {
  answers = [needsPasscode()];
  const card = await open(/Time zone/);
  const hours = card.getByLabelText('Hours between bank syncs') as HTMLInputElement;
  type(hours, '6');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  const sheet = within(await screen.findByRole('dialog'));
  type(hours, '8');
  type(sheet.getByLabelText('Passcode'), 'right');
  fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await card.findByRole('button', { name: 'Save' });
  expect(hours.value).toBe('8');
  type(hours, '12');
  vi.mocked(Element.prototype.scrollIntoView).mockClear();
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Nothing has changed.');
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
});

test('only one card saves at a time', async () => {
  answers = [needsPasscode()];
  const card = await open(/^Ask/);
  fireEvent.click(screen.getByRole('button', { name: /Time zone/ }));
  type(card.getByLabelText('Anthropic API key'), 'sk-new');
  type(screen.getByLabelText('Hours between bank syncs'), '6');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  const other = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(other.disabled).toBe(true);
  fireEvent.submit(other.form as HTMLFormElement);
  await screen.findByRole('dialog', { name: 'Enter your passcode' });
  expect(puts).toHaveLength(1);
  fireEvent.keyDown(window, { key: 'Escape' });
  await card.findByText('Not saved.');
  expect(other.disabled).toBe(false);
});

test.each(['default', 'env'] as const)('new Plaid keys need the environment chosen (%s)', async (source) => {
  config.settings[0] = setting('PLAID_CLIENT_ID', 'plaid', { secret: true });
  config.settings[1] = setting('PLAID_SECRET', 'plaid', { secret: true });
  config.settings[2] = setting('PLAID_ENV', 'plaid', { value: 'sandbox', source });
  const card = await open(/Bank linking/);
  type(card.getByLabelText('Client ID'), 'id');
  type(card.getByLabelText('Secret'), 'secret');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Choose which environment these keys are for.');
  type(card.getByLabelText('Environment'), 'sandbox');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText(/^Saved\./);
  expect(puts).toEqual([{ values: { PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret', PLAID_ENV: 'sandbox' } }]);
});

test('a plain email address will do, and a limit of 0 is explained', async () => {
  config.settings.push(setting('VAPID_SUBJECT', 'general', { value: 'mailto:budget-app@example.com' }));
  config.settings[5] = setting('ASK_LIMIT_PER_HOUR', 'ask', { value: '0', source: 'env', inEnv: true });
  const card = await open(/Time zone/);
  fireEvent.click(screen.getByRole('button', { name: /^Ask/ }));
  screen.getByText(/0 means no limit/);
  type(card.getByLabelText('Contact for notifications'), 'me@example.com');
  fireEvent.click(card.getByRole('button', { name: 'Save' }));
  await card.findByText('Saved.');
  expect(puts).toEqual([{ values: { VAPID_SUBJECT: 'mailto:me@example.com' } }]);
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
