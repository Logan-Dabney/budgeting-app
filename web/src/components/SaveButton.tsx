import { useEffect, useRef } from 'react';
import { ErrorNote } from './ErrorNote.tsx';

// A card's Save button, with its result right under it, scrolled into view so the floating
// tab bar doesn't cover it.
export function SaveButton({
  saving,
  saved,
  error,
  savedText = 'Saved.',
  disabled = false,
}: {
  saving: boolean;
  saved: boolean;
  error: Error | null;
  savedText?: string;
  disabled?: boolean;
}) {
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (saved || error) result.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [saved, error]);
  return (
    <>
      {/* aria-disabled while saving, so it keeps the focus (and gets it back from a sheet). */}
      <button
        className="secondary"
        disabled={disabled && !saving}
        aria-disabled={saving}
        onClick={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
      <div ref={result} className="save-result">
        {saved && (
          <p className="note" role="status">
            {savedText}
          </p>
        )}
        <ErrorNote error={error} />
      </div>
    </>
  );
}
