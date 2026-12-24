import { useContext } from 'react';
import { PersonContext } from '../hooks/usePerson.ts';

export function ErrorNote({ error, onRetry }: { error: { message: string } | null; onRetry?: () => void }) {
  const person = useContext(PersonContext);
  if (!error) return null;
  // The server says where to fix it, which a member can't open.
  const ownersToFix = person?.role === 'member' && error.message.includes('Settings > Keys and services');
  return (
    <div className="note error" role="alert">
      <span>
        {error.message}
        {ownersToFix && ' Only the person who runs this app can open that.'}
      </span>
      {onRetry && (
        // Not a submit button: a sheet's own button would press it in a form (Sheet.tsx).
        <button type="button" className="link" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
