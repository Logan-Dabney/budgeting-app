import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client.ts';
import { SIMPLEFIN_GUIDE_URL, SIMPLEFIN_URL } from '../constants.ts';
import { useWhose } from '../hooks/useWhose.ts';
import { useError } from '../hooks/useError.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';
import { WhoSeesPicker } from './WhoSeesPicker.tsx';

/** Links every bank in a SimpleFIN login with the setup token its site gives, or links it again. */
export function SimplefinLinkSheet({
  again,
  onClose,
  onLinked,
}: {
  /** SimpleFIN is linked already, and this renews its access. */
  again: boolean;
  onClose: () => void;
  /** message: how it went. */
  onLinked: (message: string) => void;
}) {
  const askWhoSees = useWhose().length > 0 && !again;
  const [token, setToken] = useState('');
  const [onlyMe, setOnlyMe] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await api('/link/simplefin', {
        method: 'POST',
        body: { setup_token: token.trim(), ...(askWhoSees && { only_me: onlyMe }) },
      });
      const { added, error: problem, skipped } = res.sync ?? {};
      // Counts come back when what SimpleFIN sent was saved, also when one of its banks failed.
      const linked =
        added == null
          ? `Linked, but nothing came in yet${problem || skipped ? `: ${problem || skipped}` : '.'}`
          : `${problem ? `Linked, with a problem: ${problem.replace(/\.$/, '')}.` : 'Linked.'} Check what each account is below: the app guessed from its name.`;
      onLinked(linked);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={again ? 'Link SimpleFIN again' : 'Link with SimpleFIN'} onClose={onClose}>
      <p>
        {again
          ? 'Your accounts and transactions stay. A new token only renews the access.'
          : 'SimpleFIN reaches many banks that Plaid can’t. It is a separate service with its own small fee, which its site shows.'}
      </p>
      <ol className="steps">
        <li>
          Sign in at{' '}
          <a href={SIMPLEFIN_URL} target="_blank" rel="noreferrer">
            SimpleFIN’s site
          </a>
          {again ? '.' : ' and connect your banks there.'}
        </li>
        <li>Create an app connection there and copy its setup token.</li>
        <li>Paste it here. A token works once.</li>
      </ol>
      {!again && (
        <p className="note warn">
          Leave out any bank you already linked with Plaid. Linked both ways, it counts twice.
        </p>
      )}
      <form className="form" onSubmit={save}>
        <label htmlFor="sf-token">Setup token</label>
        <textarea
          id="sf-token"
          rows={3}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        {askWhoSees && <WhoSeesPicker label="Who sees these banks?" onlyMe={onlyMe} onChange={setOnlyMe} />}
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || !token.trim()}>
          {saving ? 'Linking… this can take a minute' : 'Link'}
        </button>
      </form>
      <p className="muted small sheet-link">
        <a href={SIMPLEFIN_GUIDE_URL} target="_blank" rel="noreferrer">
          More about SimpleFIN
        </a>
      </p>
    </Sheet>
  );
}
