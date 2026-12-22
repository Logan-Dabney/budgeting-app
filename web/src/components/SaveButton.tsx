import { useEffect, useRef } from 'react';
import { ErrorNote } from './ErrorNote.tsx';

// A card's Save button, with its result right under it, scrolled into view so the floating
// tab bar doesn't cover it.
export function SaveButton({ saving, saved, error }: { saving: boolean; saved: boolean; error: Error | null }) {
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (saved || error) result.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [saved, error]);
  return (
    <>
      <button className="secondary" disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
      <div ref={result} className="save-result">
        {saved && (
          <p className="note" role="status">
            Saved.
          </p>
        )}
        <ErrorNote error={error} />
      </div>
    </>
  );
}
