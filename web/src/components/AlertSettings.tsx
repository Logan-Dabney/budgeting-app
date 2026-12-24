import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { hourText } from '../utils/dates.ts';
import { isAmountText } from '../utils/format.ts';
import { toError } from '../utils/errors.ts';
import type { AppSettings } from '../types/settings.ts';
import { ErrorNote } from './ErrorNote.tsx';

type SettingKey = keyof AppSettings;
type SwitchKey = { [K in SettingKey]: true extends AppSettings[K] ? K : never }[SettingKey];
type NumberKey = { [K in SettingKey]: number extends AppSettings[K] ? K : never }[SettingKey];

/** How the last change to a setting went. */
type Result = 'saved' | Error;

// Numbers that didn't save, kept while the app is open: one can fail after you've left the screen, and
// coming back shows it with what you typed.
const unsaved = new Map<SettingKey, { value: number; error: Error }>();

const HOUR_KEYS: SettingKey[] = ['digestHour', 'reportHour'];
const DIGEST_HOURS = [8, 9, 10, 12, 15, 17, 18, 19, 20, 21];
const REPORT_HOURS = [7, 8, 9, 10, 12, 15, 18];

// Which alerts to send, and when. Each choice saves as soon as it's made; a number saves when you
// leave its box, also by leaving the screen or the app.
export function AlertSettings({
  settings,
  onSave,
}: {
  settings: AppSettings;
  onSave: (body: Partial<AppSettings>) => Promise<void>;
}) {
  // What was changed here. It stands over `settings`, which only follows once the server has it.
  const [changes, setChanges] = useState<Partial<AppSettings>>({});
  // Each row shows its own result, where you tapped, until that row changes again.
  const [results, setResults] = useState<Partial<Record<SettingKey, Result>>>(() =>
    Object.fromEntries([...unsaved].map(([key, { error }]) => [key, error])),
  );
  // For the screen reader line: the last save to finish worked.
  const [justSaved, setJustSaved] = useState(false);
  // One save at a time, in order, so two quick taps can't arrive the wrong way round.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const values = { ...settings, ...changes };

  const setResult = (key: SettingKey, result?: Result) => setResults((r) => ({ ...r, [key]: result }));

  /** Saves one setting. One that fails goes back to what it was, except a number, which stays as typed. */
  const save = <K extends SettingKey>(key: K, value: AppSettings[K]) => {
    setChanges((c) => ({ ...c, [key]: value }));
    setResult(key);
    setJustSaved(false);
    queue.current = queue.current.then(async () => {
      try {
        await onSave({ [key]: value });
        unsaved.delete(key);
        setResult(key, 'saved');
        setJustSaved(true);
      } catch (err) {
        const error = new Error(`That didn’t save. ${toError(err).message}`);
        // Unless it was changed again meanwhile: that save is next.
        setChanges((c) => {
          if (c[key] !== value) return c;
          const { [key]: _failed, ...rest } = c;
          return rest as Partial<AppSettings>;
        });
        if (typeof value === 'number' && !HOUR_KEYS.includes(key)) unsaved.set(key, { value, error });
        setResult(key, error);
        setJustSaved(false);
      }
    });
  };

  // The live region below says it to a screen reader.
  const saved = (key: SettingKey) =>
    results[key] === 'saved' && (
      <span className="row-saved" aria-hidden="true">
        Saved
      </span>
    );
  const failed = (key: SettingKey) => {
    const result = results[key];
    return <ErrorNote error={result instanceof Error ? result : null} />;
  };

  /** An alert's switch, and under it, while it's on, the setting that goes with it. */
  const alertSwitch = (key: SwitchKey, label: string, detail?: ReactNode) => (
    <>
      <label className="check">
        <input type="checkbox" checked={values[key] ?? true} onChange={(e) => save(key, e.target.checked)} />
        {label}
        {saved(key)}
      </label>
      {failed(key)}
      {(values[key] ?? true) && detail}
    </>
  );

  const numberBox = (key: NumberKey, id: string, label: string, { money = true } = {}) => (
    <>
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {saved(key)}
      </div>
      <NumberBox
        id={id}
        value={values[key]}
        typed={unsaved.get(key)?.value}
        money={money}
        onSave={(n) => save(key, n)}
        onEdit={() => {
          unsaved.delete(key);
          setResult(key);
        }}
      />
      {failed(key)}
    </>
  );

  const hourPicker = (key: 'digestHour' | 'reportHour', id: string, hours: number[]) => (
    <>
      <div className="field-head">
        <label htmlFor={id}>
          Send it at<span className="sr-only">{key === 'digestHour' ? ', Sunday summary' : ', monthly report'}</span>
        </label>
        {saved(key)}
      </div>
      <select id={id} value={values[key] ?? 9} onChange={(e) => save(key, Number(e.target.value))}>
        {hours.map((h) => (
          <option key={h} value={h}>
            {hourText(h)}
          </option>
        ))}
      </select>
      {failed(key)}
    </>
  );

  return (
    <form className="form saves-itself" onSubmit={(e) => e.preventDefault()}>
      <p className="muted small">
        Changes save by themselves. They are for everyone who uses this app, not only this phone.
      </p>
      <span className="sr-only" role="status">
        {justSaved && 'Saved.'}
      </span>
      {alertSwitch(
        'budgetAlertsEnabled',
        'Category near its budget',
        numberBox('budgetAlertPercent', 'n-percent', 'When it reaches (% of budget)', { money: false }),
      )}
      {alertSwitch('largeAlertsEnabled', 'Large charges', numberBox('largeChargeAmount', 'n-large', 'Any charge over'))}
      {alertSwitch('priceAlertsEnabled', 'A bill or subscription went up')}
      {alertSwitch(
        'lowBalanceAlertsEnabled',
        'Checking may run low',
        numberBox('lowBalanceAmount', 'n-lowbal', 'In the next two weeks, below'),
      )}
      {alertSwitch('subscriptionAlertsEnabled', 'New subscription found')}
      {alertSwitch('refundAlertsEnabled', 'Refund posted', numberBox('refundAlertAmount', 'n-refund', 'Of at least'))}
      {alertSwitch('paycheckAlertsEnabled', 'Paycheck is in, with what’s left to use')}
      {alertSwitch('digestEnabled', 'Sunday summary of my week', hourPicker('digestHour', 'n-hour', DIGEST_HOURS))}
      {alertSwitch(
        'reportEnabled',
        'Monthly report on the 1st, and your year in review in January',
        hourPicker('reportHour', 'n-report-hour', REPORT_HOURS),
      )}
    </form>
  );
}

// A number that saves when you leave its box, press return, or leave the screen or the app. An empty
// box isn't saved as 0.
function NumberBox({
  id,
  value,
  typed,
  money,
  onSave,
  onEdit,
}: {
  id: string;
  /** What is saved, or on its way. */
  value: number | null;
  /** What was typed last time, when it didn't save. */
  typed?: number;
  money: boolean;
  onSave: (value: number) => void;
  /** The text changed, so what was said about the last save no longer holds. */
  onEdit: () => void;
}) {
  const [text, setText] = useState(String(typed ?? value ?? ''));
  const [problem, setProblem] = useState(false);
  const commit = () => {
    const valid = isAmountText(text);
    setProblem(!valid);
    if (valid && Number(text) !== value) onSave(Number(text));
  };
  // Leaving with the cursor still in the box: nothing tells the box it lost it.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') latest.current();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      latest.current();
    };
  }, []);

  const input = (
    <input
      id={id}
      inputMode="numeric"
      value={text}
      aria-invalid={problem || undefined}
      aria-describedby={problem ? `${id}-problem` : undefined}
      onChange={(e) => {
        setText(e.target.value);
        setProblem(false);
        onEdit();
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
  return (
    <>
      {money ? (
        <div className="money-input">
          <span>$</span>
          {input}
        </div>
      ) : (
        input
      )}
      {problem && (
        <p id={`${id}-problem`} className="field-error" role="alert">
          This needs a number. It isn’t saved yet.
        </p>
      )}
    </>
  );
}
