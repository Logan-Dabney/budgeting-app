import type { useOtherPhones } from '../hooks/useOtherPhones.ts';
import { ErrorNote } from './ErrorNote.tsx';

// Your other phones that get notifications, with a button to stop them: a lost phone, or one
// that turned out to be someone else's, can't be turned off from there. Shows nothing when there are none.
export function OtherPhones({ count, busy, turnedOff, error, turnOff }: ReturnType<typeof useOtherPhones>) {
  return (
    <>
      {count > 0 && (
        <div className="form">
          <p className="muted small">
            {count === 1 ? 'Another phone or browser gets' : `${count} other phones or browsers get`} your notifications
            too.
          </p>
          <button type="button" className="secondary" onClick={turnOff} disabled={busy}>
            {busy ? 'One moment…' : count === 1 ? 'Turn them off there' : 'Turn them off on those'}
          </button>
        </div>
      )}
      {turnedOff && !count && (
        <p className="note" role="status">
          Notifications are off on your other phones.
        </p>
      )}
      <ErrorNote error={error} />
    </>
  );
}
