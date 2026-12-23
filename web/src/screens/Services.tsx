// Settings > Keys and services: the server's keys and settings, saved in the app instead of its
// .env file. One card and one Save for each group, since a group's settings work together.
import { useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ConfigSaveRefusal, ConfigSetting, ConfigSettings } from '../../../shared/types/config.ts';
import { api, ApiError } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Header } from '../components/Header.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { SaveButton } from '../components/SaveButton.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { REPO_URL } from '../constants.ts';
import { backLink } from './AccountSetup.tsx';
import { PersonContext } from '../hooks/usePerson.ts';
import { useApi } from '../hooks/useApi.ts';
import { useSave } from '../hooks/useSave.ts';
import { hourText, setServerTimeZone } from '../utils/dates.ts';

type Group = ConfigSetting['group'];
type Values = Record<string, string | null>;
type Save = (values: Values) => Promise<void>;

/** How a setting is asked for. Anything without `options` is a text box. */
type Field = {
  key: string;
  label: string;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Which number keys the phone shows. */
  numbers?: 'numeric' | 'decimal';
  placeholder?: string;
};

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noreferrer">
    {text}
  </a>
);

const FIELDS: Record<Group, Field[]> = {
  plaid: [
    { key: 'PLAID_CLIENT_ID', label: 'Client ID' },
    { key: 'PLAID_SECRET', label: 'Secret', hint: 'Sandbox and production each have their own.' },
    {
      key: 'PLAID_ENV',
      label: 'Environment',
      options: [
        { value: 'sandbox', label: 'Sandbox (made-up banks)' },
        { value: 'production', label: 'Production (real banks)' },
      ],
      hint: 'Choose Production for your real banks.',
    },
    {
      key: 'PLAID_REDIRECT_URI',
      label: 'Return address',
      placeholder: 'https://budget.your-tailnet.ts.net/',
      hint: 'The address you open the app at. Only for banks that sign you in on their own site. Add the same one in the Plaid dashboard.',
    },
  ],
  ask: [
    { key: 'ANTHROPIC_API_KEY', label: 'Anthropic API key' },
    { key: 'ANTHROPIC_MODEL', label: 'Claude model', placeholder: 'The usual one' },
    { key: 'ASK_LIMIT_PER_HOUR', label: 'Most questions an hour', numbers: 'numeric' },
    {
      key: 'ASK_LIMIT_PER_DAY',
      label: 'Most questions a day',
      numbers: 'numeric',
      hint: "Each question costs a little. Up to 20 an hour and 100 a day can be set here; more only in the server's .env file.",
    },
  ],
  home: [
    { key: 'RENTCAST_API_KEY', label: 'RentCast API key' },
    {
      key: 'RENTCAST_MONTHLY_LIMIT',
      label: 'Most lookups a month',
      numbers: 'numeric',
      hint: 'RentCast’s free plan has 50. Each home needs about one a month.',
    },
  ],
  backups: [
    { key: 'BACKUP_PASSPHRASE', label: 'Passphrase' },
    {
      key: 'BACKUP_HOUR',
      label: 'Time of night',
      options: Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) })),
    },
    { key: 'BACKUP_KEEP_DAILY', label: 'Daily backups to keep', numbers: 'numeric' },
    { key: 'BACKUP_KEEP_MONTHLY', label: 'Monthly backups to keep', numbers: 'numeric' },
  ],
  general: [
    {
      key: 'TIMEZONE',
      label: 'Time zone',
      options: Intl.supportedValuesOf('timeZone').map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })),
      hint: 'Decides “today”, when a month starts, and when reports arrive.',
    },
    {
      key: 'AUTO_SYNC_HOURS',
      label: 'Hours between bank syncs',
      numbers: 'decimal',
      hint: '0 turns automatic syncing off.',
    },
    {
      key: 'VAPID_SUBJECT',
      label: 'Contact for notifications',
      hint: 'Your email. Apple or Google can write to it if notifications cause trouble.',
    },
  ],
};

const CARDS: { group: Group; title: string; about: ReactNode; offText?: string }[] = [
  {
    group: 'plaid',
    title: 'Bank linking (Plaid)',
    about: (
      <>
        Links your banks. Get the keys at {link('https://dashboard.plaid.com/developers/keys', 'dashboard.plaid.com')},
        under Developers › Keys. Copy both into your password manager first: with Face ID on, the app locks after a
        minute away and forgets what you typed.
      </>
    ),
    offText: 'Linking and syncing are off until then.',
  },
  {
    group: 'ask',
    title: 'Ask (Claude)',
    about: (
      <>
        Answers questions about your budget. Get a key at{' '}
        {link('https://console.anthropic.com', 'console.anthropic.com')}.
      </>
    ),
    offText: 'Ask is off until then.',
  },
  {
    group: 'home',
    title: 'Home value (RentCast)',
    about: (
      <>
        Updates your home’s value each month. Get a key at {link('https://app.rentcast.io/app/api', 'app.rentcast.io')}.
      </>
    ),
    offText: 'Home value updates are off until then.',
  },
  {
    group: 'backups',
    title: 'Backups',
    about: 'An encrypted copy of everything, every night. Needs a passphrase, and a backup folder on the server.',
    offText: 'Backups are off until then.',
  },
  { group: 'general', title: 'Time zone, syncing and notifications', about: null },
];

const LABELS = new Map(
  Object.values(FIELDS)
    .flat()
    .map((f) => [f.key, f.label]),
);
// The server names a setting as .env does; here it's called what its box is.
const inWords = (text: string) => [...LABELS].reduce((t, [key, label]) => t.replaceAll(key, label), text);

/** Why nothing was saved when nothing went wrong, like a prompt closed without an answer. */
class Notice extends Error {}
/** A refusal about one setting, shown at its box. */
class FieldError extends Error {
  key: string;
  constructor(key: string, message: string) {
    super(message);
    this.key = key;
  }
}
// The server's refusal, at the box it names first.
function toFieldError(err: unknown): unknown {
  if (!(err instanceof ApiError)) return err;
  const key = [...LABELS.keys()].find((k) => err.message.startsWith(`${k} `));
  return key ? new FieldError(key, inWords(err.message)) : err;
}

const refusalOf = (err: unknown): ConfigSaveRefusal | null =>
  err instanceof ApiError && (err.status === 403 || err.status === 409) && (err.data as ConfigSaveRefusal)?.needs
    ? (err.data as ConfigSaveRefusal)
    : null;

// What the server wants before it saves. `answer` gets the passcode or the yes; null when closed.
type Prompt = { error?: Error; answer: (value: string | null) => void } & (
  { kind: 'passcode' } | { kind: 'banks'; banks: string[] }
);

// params: card=<group> opens that card; from=budget makes the back link go to Budget (its setup steps).
export default function Services({ params = new URLSearchParams() }: { params?: URLSearchParams }) {
  const person = useContext(PersonContext);
  if (person?.role === 'owner') return <OwnerServices params={params} />;
  return (
    <>
      <Header title="Keys and services" back={backLink(params)} />
      {person && <p className="note">Only the person who runs this app can see or change these.</p>}
    </>
  );
}

function OwnerServices({ params }: { params: URLSearchParams }) {
  const config = useApi<ConfigSettings>(() => api('/config'), []);
  const backup = useApi<BackupState>(() => api('/backup'), []);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  // One save at a time: there is one passcode sheet.
  const [busy, setBusy] = useState(false);

  const ask = (p: { kind: 'passcode'; error?: Error } | { kind: 'banks'; banks: string[] }) =>
    new Promise<string>((resolve, reject) => {
      setPrompt({ ...p, answer: (value) => (value === null ? reject(new Notice('Not saved.')) : resolve(value)) });
    });

  // Sends the values, asking for the passcode or a yes when the server wants one, and sends again.
  const save: Save = async (values) => {
    let saved: ConfigSettings;
    setBusy(true);
    const more: { passcode?: string; confirmBanks?: boolean } = {};
    try {
      for (;;) {
        try {
          saved = await api('/config', { method: 'PUT', body: { values, ...more } });
          break;
        } catch (err) {
          const refusal = refusalOf(err);
          if (refusal?.needs === 'passcode') more.passcode = await ask({ kind: 'passcode' });
          else if (refusal?.needs === 'confirmBanks') {
            await ask({ kind: 'banks', banks: refusal.banks });
            more.confirmBanks = true;
          } else if (more.passcode && err instanceof ApiError && err.status === 401)
            more.passcode = await ask({ kind: 'passcode', error: new Error("That passcode didn't work.") });
          else throw toFieldError(err);
        }
      }
    } finally {
      setPrompt(null);
      setBusy(false);
    }
    // The rest of the app works out "today" with this.
    const zone = saved.settings.find((x) => x.key === 'TIMEZONE')?.value;
    if (zone) setServerTimeZone(zone);
    await Promise.all([config.reload(), backup.reload()]);
  };

  return (
    <>
      <Header title="Keys and services" back={backLink(params)} />
      <ErrorNote error={config.error} onRetry={config.reload} />
      {!config.data && !config.error && <LoadingRows label="Loading keys and services" rows={5} />}
      {config.data && !config.data.editable && (
        <p className="note">Demo mode doesn’t show or change keys. Everything here is made up.</p>
      )}
      {config.data?.editable && (
        <>
          <p className="muted small">
            What you save here is used at once, instead of the value in the server’s .env file. Keys are encrypted, and
            never shown again in full.
          </p>
          {CARDS.map((card) => (
            <GroupCard
              key={card.group}
              {...card}
              settings={config.data?.settings.filter((s) => s.group === card.group) ?? []}
              show={params.get('card') === card.group}
              backup={card.group === 'backups' ? backup.data : null}
              busy={busy}
              onSave={save}
            />
          ))}
        </>
      )}
      {prompt?.kind === 'passcode' && <PasscodeSheet error={prompt.error} onAnswer={prompt.answer} />}
      {prompt?.kind === 'banks' && <BanksSheet banks={prompt.banks} onAnswer={prompt.answer} />}
    </>
  );
}

// GET /api/backup: the parts this screen shows.
type BackupState = { enabled: boolean; problem: string | null };

// What each box starts with. Without a Plaid secret yet, the environment has to be picked: the usual
// one, also in the sample .env, is Sandbox, and with real keys that only shows once linking fails.
const startValues = (settings: ConfigSetting[]): Record<string, string> => {
  const noSecret = settings.some((s) => s.key === 'PLAID_SECRET' && s.source === 'default');
  return Object.fromEntries(
    settings.map((s) => [s.key, s.key === 'PLAID_ENV' && s.source !== 'app' && noSecret ? '' : (s.value ?? '')]),
  );
};

function GroupCard({
  group,
  title,
  about,
  offText,
  settings,
  show,
  backup,
  busy,
  onSave,
}: {
  group: Group;
  title: string;
  about: ReactNode;
  /** What to say while a saved value can't be read. */
  offText?: string;
  settings: ConfigSetting[];
  /** Opened from a link to this card. */
  show: boolean;
  /** Whether backups run, on their card: they need more than what is set here. */
  backup: BackupState | null;
  /** A save is running, here or on another card. */
  busy: boolean;
  onSave: Save;
}) {
  const result = useSave();
  // Only what was typed; the rest shows what the server has.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const start = startValues(settings);
  const setting = (key: string) => settings.find((s) => s.key === key);
  const unusable = settings.filter((s) => s.unusable);
  const savedHere = settings.some((s) => s.source === 'app');
  const needed = settings.filter((s) => s.secret);
  const on = needed.every((s) => s.source !== 'default');
  const inEnv = needed.every((s) => s.inEnv);
  // The passphrase is set and can be read, and backups still don't run: the folder, say.
  const backupProblem = on && !unusable.length && backup?.enabled === false ? backup.problem : null;
  const { error } = result;

  const changes = (): Values => {
    const values: Values = {};
    for (const [key, text] of Object.entries(typed)) {
      const s = setting(key);
      let value = text.trim();
      if (key === 'VAPID_SUBJECT' && /^[^\s:@]+@[^\s:@]+$/.test(value)) value = `mailto:${value}`;
      if (!s || value === start[key]) continue;
      if (value) values[key] = value;
      else if (s.source === 'app') values[key] = null;
      else if (s.source === 'env')
        throw new FieldError(
          key,
          `${LABELS.get(key)} is set in the server’s .env file, so it can only be cleared there.`,
        );
    }
    if (!Object.keys(values).length) throw new Notice('Nothing has changed.');
    if (start.PLAID_ENV === '' && !values.PLAID_ENV && values.PLAID_SECRET)
      throw new FieldError('PLAID_ENV', 'Choose which environment these keys are for.');
    return values;
  };
  const save = (get: () => Values) =>
    result.save(async () => {
      const sent = typed;
      await onSave(get());
      // What was typed while it saved stays.
      setTyped((now) => Object.fromEntries(Object.entries(now).filter(([key, text]) => text !== sent[key])));
    });
  const remove = () => {
    const then = !needed.length
      ? 'The values in the server’s .env file, or the usual ones, are used instead.'
      : inEnv
        ? 'The ones in the server’s .env file are used instead.'
        : 'That turns it off.';
    const copies =
      group === 'backups'
        ? ' Backups you already have still need the passphrase they were made with. If fewer are kept after this, the next backup deletes the oldest.'
        : '';
    if (!window.confirm(`Remove what’s saved here for ${title}? ${then}${copies}`)) return;
    save(() => Object.fromEntries(settings.map((s) => [s.key, null])));
  };

  const summary = unusable.length ? (
    <span className="neg">⚠ Enter again</span>
  ) : needed.length ? (
    on && !backupProblem ? (
      'On'
    ) : (
      'Off'
    )
  ) : null;

  return (
    <Section
      id={`services.${group}`}
      title={title}
      defaultOpen={false}
      forceOpen={unusable.length > 0}
      show={show}
      summary={summary}
    >
      <form
        className="form"
        autoComplete="off"
        onChange={result.reset}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) save(changes);
        }}
      >
        {about && <p className="muted small">{about}</p>}
        {unusable.length > 0 && (
          <p className="note warn">
            Can’t be read any more: {unusable.map((s) => LABELS.get(s.key)).join(', ')}. Enter{' '}
            {unusable.length > 1 ? 'them' : 'it'} again. {offText}
          </p>
        )}
        {backupProblem && (
          <p className="note warn">
            Backups are still off: {backupProblem}. The {link(`${REPO_URL}/blob/main/docs/backups.md`, 'backups guide')}{' '}
            shows how to turn them on.
          </p>
        )}
        {FIELDS[group].map((field) => {
          const s = setting(field.key);
          if (!s) return null;
          return (
            <SettingField
              key={field.key}
              field={field}
              setting={s}
              start={start[field.key]}
              text={typed[field.key]}
              error={error instanceof FieldError && error.key === field.key ? error : null}
              onChange={(text) => setTyped((t) => ({ ...t, [field.key]: text }))}
            />
          );
        })}
        <SaveButton
          {...result}
          error={error instanceof FieldError || error instanceof Notice ? null : error}
          disabled={busy}
          notice={error instanceof Notice ? error.message : ''}
          savedText={
            needed.length && !backup ? 'Saved. If a key is wrong, you’ll see it the next time it’s used.' : 'Saved.'
          }
        />
        {savedHere && (
          <button type="button" className="link danger" disabled={busy} onClick={remove}>
            Remove what’s saved here
          </button>
        )}
      </form>
    </Section>
  );
}

// Which value is in use, in words. Nothing for a default or for one saved here that you can see.
function sourceText({ secret, source, unusable, last4 }: ConfigSetting): string {
  if (unusable) return '';
  const end = last4 ? `, ends in ${last4}` : '';
  if (source === 'env') return `From the server’s .env file${end}.`;
  if (!secret) return '';
  return source === 'app' ? `Saved${end}. Leave empty to keep it.` : 'Not set.';
}

function SettingField({
  field,
  setting,
  start,
  text,
  error,
  onChange,
}: {
  field: Field;
  setting: ConfigSetting;
  start: string;
  /** What was typed, if anything. */
  text: string | undefined;
  error: Error | null;
  onChange: (text: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const id = `config-${setting.key}`;
  const value = text ?? start;
  useEffect(() => {
    if (error) document.getElementById(id)?.focus();
  }, [error, id]);
  const passphrase = setting.key === 'BACKUP_PASSPHRASE';
  const count = setting.key.startsWith('BACKUP_KEEP');
  const fewer = count && value.trim() !== '' && Number(value) < Number(setting.value);
  const cleared = count && value.trim() === '' && setting.source === 'app';
  const noLimit = setting.key.startsWith('ASK_LIMIT') && setting.value === '0';
  const about = { 'aria-describedby': `${id}-hint ${id}-error`, 'aria-invalid': error ? true : undefined };
  return (
    <>
      <label htmlFor={id}>{field.label}</label>
      {field.options ? (
        <select id={id} value={value} {...about} onChange={(e) => onChange(e.target.value)}>
          {!value && <option value="">Choose</option>}
          {/* One .env has that isn't in the list, like an older time zone name. */}
          {value && !field.options.some((o) => o.value === value) && <option value={value}>{value}</option>}
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <div className={setting.secret ? 'secret-input' : undefined}>
          <input
            id={id}
            type={passphrase && !shown ? 'password' : 'text'}
            className={setting.secret && !passphrase && !shown ? 'masked' : undefined}
            // new-password lets the phone's password manager make and keep the passphrase.
            autoComplete={passphrase ? 'new-password' : 'off'}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode={field.numbers}
            placeholder={field.placeholder}
            {...about}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {setting.secret && value && (
            <button
              type="button"
              className="link"
              aria-label={`${shown ? 'Hide' : 'Show'} ${field.label}`}
              onClick={() => setShown(!shown)}
            >
              {shown ? 'Hide' : 'Show'}
            </button>
          )}
        </div>
      )}
      <p id={`${id}-error`} className="field-error" role="alert" hidden={!error}>
        {error?.message}
      </p>
      <p id={`${id}-hint`} className="muted small field-hint">
        {[start === (setting.value ?? '') && sourceText(setting), noLimit && '0 means no limit.', field.hint]
          .filter(Boolean)
          .join(' ')}
      </p>
      {passphrase && value && (
        <p className="note warn">
          Save it in your password manager first. Without it a backup can’t be opened, and the app can’t show it again.
          {setting.source !== 'default' && ' Backups you already have still need the old one.'}
        </p>
      )}
      {fewer && <p className="note warn">Fewer than now: the next backup deletes the oldest ones over this number.</p>}
      {cleared && (
        <p className="note warn">
          Empty means the number in the server’s .env file, or the usual one. If that’s fewer, the next backup deletes
          the oldest ones over it.
        </p>
      )}
    </>
  );
}

function PasscodeSheet({ error, onAnswer }: { error?: Error; onAnswer: Prompt['answer'] }) {
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  // After the sheet has taken the focus itself.
  useEffect(() => {
    const frame = requestAnimationFrame(() => document.getElementById('config-passcode')?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  // Each wrong try comes back as a new error, with the sheet still open.
  useEffect(() => {
    if (!error) return;
    setBusy(false);
    setPasscode('');
    document.getElementById('config-passcode')?.focus();
  }, [error]);
  return (
    <Sheet title="Enter your passcode" onClose={() => onAnswer(null)}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          onAnswer(passcode);
        }}
      >
        <p className="muted small">After this you can save here for 10 minutes without it.</p>
        <label htmlFor="config-passcode">Passcode</label>
        <input
          id="config-passcode"
          type="password"
          autoComplete="current-password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
        />
        <ErrorNote error={error && !busy ? error : null} />
        <button className="primary" disabled={!passcode || busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </form>
    </Sheet>
  );
}

function BanksSheet({ banks, onAnswer }: { banks: string[]; onAnswer: Prompt['answer'] }) {
  return (
    <Sheet title="Change the Plaid account?" closeLabel="Cancel" onClose={() => onAnswer(null)}>
      <p>
        A linked bank only works with the client ID and environment it was linked with. If these are different, syncing
        stops for:
      </p>
      <ul>
        {banks.map((bank, i) => (
          <li key={i}>{bank}</li>
        ))}
      </ul>
      <p className="muted small">Going back to the old keys makes them sync again.</p>
      <div className="actions">
        <button className="secondary danger" onClick={() => onAnswer('yes')}>
          Change anyway
        </button>
        <button className="secondary" onClick={() => onAnswer(null)}>
          Keep the current keys
        </button>
      </div>
    </Sheet>
  );
}
