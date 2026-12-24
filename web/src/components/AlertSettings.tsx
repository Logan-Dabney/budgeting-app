import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { hourText } from '../utils/dates.ts';
import { isAmountText } from '../utils/format.ts';
import type { AppSettings } from '../types/settings.ts';
import type { AlertSaves, SettingKey } from '../hooks/useAlertSaves.ts';
import { ErrorNote } from './ErrorNote.tsx';

type SwitchKey = { [K in SettingKey]: true extends AppSettings[K] ? K : never }[SettingKey];
type NumberKey = { [K in SettingKey]: number extends AppSettings[K] ? K : never }[SettingKey];

const DIGEST_HOURS = [8, 9, 10, 12, 15, 17, 18, 19, 20, 21];
const REPORT_HOURS = [7, 8, 9, 10, 12, 15, 18];

// Which alerts to send, and when. Each choice saves as soon as it's made; a number saves when you
// leave its box, also by leaving the screen or the app.
export function AlertSettings({
  settings,
  saves,
}: {
  settings: AppSettings;
  /** Kept by the card, which also says when one failed while it's folded. */
  saves: AlertSaves;
}) {
  const { save, retype, failures, justSaved } = saves;
  const values = { ...settings, ...saves.changes };

  // The live region below says it to a screen reader.
  const saved = (key: SettingKey) =>
    saves.saved[key] && (
      <span className="row-saved" aria-hidden="true">
        Saved
      </span>
    );
  const failed = (key: SettingKey) => <ErrorNote error={failures[key]?.error ?? null} />;

  /** An alert's switch, and under it, while it's on or didn't save, the setting that goes with it. */
  const alertSwitch = (key: SwitchKey, label: string, detailKey?: SettingKey, detail?: ReactNode) => (
    <>
      <label className="check">
        <input type="checkbox" checked={values[key] ?? true} onChange={(e) => save(key, e.target.checked)} />
        {label}
        {saved(key)}
      </label>
      {failed(key)}
      {((values[key] ?? true) || (detailKey && failures[detailKey])) && detail}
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
        failed={failures[key]?.value}
        money={money}
        onSave={(n) => save(key, n)}
        onEdit={() => retype(key)}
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
        'budgetAlertPercent',
        numberBox('budgetAlertPercent', 'n-percent', 'When it reaches (% of budget)', { money: false }),
      )}
      {alertSwitch(
        'largeAlertsEnabled',
        'Large charges',
        'largeChargeAmount',
        numberBox('largeChargeAmount', 'n-large', 'Any charge over'),
      )}
      {alertSwitch('priceAlertsEnabled', 'A bill or subscription went up')}
      {alertSwitch(
        'lowBalanceAlertsEnabled',
        'Checking may run low',
        'lowBalanceAmount',
        numberBox('lowBalanceAmount', 'n-lowbal', 'In the next two weeks, below'),
      )}
      {alertSwitch('subscriptionAlertsEnabled', 'New subscription found')}
      {alertSwitch(
        'refundAlertsEnabled',
        'Refund posted',
        'refundAlertAmount',
        numberBox('refundAlertAmount', 'n-refund', 'Of at least'),
      )}
      {alertSwitch('paycheckAlertsEnabled', 'Paycheck is in, with what’s left to use')}
      {alertSwitch(
        'digestEnabled',
        'Sunday summary of my week',
        'digestHour',
        hourPicker('digestHour', 'n-hour', DIGEST_HOURS),
      )}
      {alertSwitch(
        'reportEnabled',
        'Monthly report on the 1st, and your year in review in January',
        'reportHour',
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
  failed,
  money,
  onSave,
  onEdit,
}: {
  id: string;
  /** What is saved, or on its way. */
  value: number | null;
  /** What was typed last time, when it didn't save. */
  failed?: AppSettings[SettingKey];
  money: boolean;
  onSave: (value: number) => void;
  /** The text changed, so what was said about the last save no longer holds. */
  onEdit: () => void;
}) {
  const [text, setText] = useState(String(failed ?? value ?? ''));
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
