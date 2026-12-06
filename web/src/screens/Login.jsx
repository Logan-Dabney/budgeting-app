import { useEffect, useRef, useState } from 'react';
import { api, setPasscode } from '../api.js';
import { unlockWithFaceId } from '../faceid.js';

export default function Login({ onDone, faceId = false, autoFaceId = true, demoPasscode = '' }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [usePasscode, setUsePasscode] = useState(!faceId);
  const tried = useRef(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setPasscode(value);
    try {
      await api('/items');
      onDone();
    } catch (err) {
      setPasscode('');
      setError(err.status === 401 ? "That passcode didn't work." : err.message);
    } finally {
      setBusy(false);
    }
  };

  const faceIdUnlock = async () => {
    setBusy(true);
    setError('');
    try {
      await unlockWithFaceId();
      onDone();
    } catch (err) {
      setError(err.cancelled ? '' : err.message);
    } finally {
      setBusy(false);
    }
  };

  // Ask for Face ID straight away when the lock screen appears. Safari may
  // want a tap first; then the button below is there.
  useEffect(() => {
    if (!faceId || !autoFaceId || tried.current) return;
    tried.current = true;
    faceIdUnlock();
  }, [faceId, autoFaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="login">
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>Budget</h1>
      {faceId && !usePasscode ? (
        <div className="lock-actions">
          <button className="primary faceid-button" onClick={faceIdUnlock} disabled={busy}>
            <FaceIdGlyph />
            {busy ? 'Checking…' : 'Unlock with Face ID'}
          </button>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="link"
            onClick={() => {
              setError('');
              setUsePasscode(true);
            }}
          >
            Use passcode instead
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <label htmlFor="passcode">Passcode</label>
          <input
            id="passcode"
            type="password"
            autoComplete="current-password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
          {demoPasscode && (
            <p className="muted small">
              This is a demo with made-up data. The passcode is{' '}
              <button type="button" className="link" onClick={() => setValue(demoPasscode)}>
                {demoPasscode}
              </button>
              .
            </p>
          )}
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary" disabled={!value || busy}>
            {busy ? 'Checking…' : 'Unlock'}
          </button>
          {faceId && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setError('');
                setUsePasscode(false);
              }}
            >
              Use Face ID instead
            </button>
          )}
        </form>
      )}
    </div>
  );
}

export function FaceIdGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="faceid-glyph">
      <path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9.5 16a4 4 0 005 0" />
    </svg>
  );
}
