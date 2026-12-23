import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { rememberedName, signIn } from '../api/auth.ts';
import { api, ApiError } from '../api/client.ts';
import { FaceIdGlyph } from '../components/FaceIdGlyph.tsx';
import { faceIdCancelled, unlockWithFaceId } from '../api/faceid.ts';
import { toError } from '../utils/errors.ts';
import type { SignInStatus } from '../../../shared/types/server.ts';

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
  const [name, setName] = useState(rememberedName);
  // Whether there is more than one person, so the passcode needs a name with it.
  const [askName, setAskName] = useState(false);
  // A phone that remembers a name keeps asking for it: someone who was removed would otherwise be
  // trying the owner's passcode.
  const [remembered] = useState(() => Boolean(name));
  const showName = askName || remembered;
  const nameField = useRef<HTMLInputElement>(null);
  const passcodeField = useRef<HTMLInputElement>(null);
  // The passcode has the cursor until the name is found to be needed; then the name comes first,
  // unless typing has started: the rest of the passcode would land in the name.
  useEffect(() => {
    if (showName && !nameField.current?.value && !passcodeField.current?.value) nameField.current?.focus();
  }, [showName]);
  const loadAskName = async (): Promise<boolean> => {
    const status: SignInStatus = await api('/passkey/status');
    setAskName(Boolean(status.askName));
    return Boolean(status.askName);
  };
  useEffect(() => {
    loadAskName().catch(() => {}); // asked again on Unlock
  }, []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [usePasscode, setUsePasscode] = useState(!faceId);
  const tried = useRef(false);

  const wrongText = async (): Promise<string> => {
    if (!showName) return "That passcode didn't work.";
    // With one person no name is needed, and after restoring an older backup the server may not
    // know the owner's.
    const needed = await loadAskName().catch(() => true);
    return needed
      ? "That name and passcode didn't work. If you can't get in, ask the person who runs this app."
      : "That name and passcode didn't work. If you run this app, clear the name and try again. If you don't, ask the person who does.";
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const typedName = name.trim();
      // Without one it would be a try at the owner's passcode. Asked each time: someone may have
      // been added since this screen opened.
      if (!typedName && (await loadAskName())) return setError('Enter your name too.');
      await signIn(value, typedName || undefined);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? await wrongText() : toError(err).message);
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
          {showName && (
            <>
              <label htmlFor="name">Name</label>
              <input
                id="name"
                ref={nameField}
                autoComplete="username"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </>
          )}
          <label htmlFor="passcode">Passcode</label>
          <input
            id="passcode"
            ref={passcodeField}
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
