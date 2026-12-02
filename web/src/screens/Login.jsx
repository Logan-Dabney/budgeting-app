import { useState } from 'react';
import { api, setPasscode } from '../api.js';

export default function Login({ onDone }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="login">
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>Budget</h1>
      <form onSubmit={submit}>
        <label htmlFor="passcode">Passcode</label>
        <input id="passcode" type="password" autoComplete="current-password" value={value}
          onChange={(e) => setValue(e.target.value)} autoFocus />
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="primary" disabled={!value || busy}>{busy ? 'Checking…' : 'Unlock'}</button>
      </form>
    </div>
  );
}
