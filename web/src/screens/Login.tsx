import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { signIn } from '../api/auth.ts';
import { ApiError } from '../api/client.ts';
import { FaceIdGlyph } from '../components/FaceIdGlyph.tsx';
import { faceIdCancelled, unlockWithFaceId } from '../api/faceid.ts';
import { toError } from '../utils/errors.ts';

export default function Login({
  onDone,
  faceId = false,
  autoFaceId = true,
  demoPasscode = '',
  notice = '',
}: {
  onDone: () => void;
  faceId?: boolean;
  autoFaceId?: boolean;
  demoPasscode?: string;
  // Why you're seeing the lock screen, e.g. the session ended.
  notice?: string;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [usePasscode, setUsePasscode] = useState(!faceId);
  const tried = useRef(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(value);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "That passcode didn't work." : toError(err).message);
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
      setError(faceIdCancelled(err) ? '' : toError(err).message);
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
      {notice && (
        <p className="muted small" role="status">
          {notice}
        </p>
      )}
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
