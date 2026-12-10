import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

// A form's default button: the one Enter presses.
const defaultButton = (form: HTMLFormElement) =>
  form.querySelector<HTMLButtonElement | HTMLInputElement>(
    'button:not([type]), button[type="submit"], input[type="submit"]',
  );

// actions: extra buttons beside Done (a ⋯ menu).
//
// Done never throws away what you typed. The sheet notes each <form> inside it that you
// change, and forgets it once that form is submitted. With one changed form, Done submits it,
// so it saves the same way its Save button does (and stays open if the form isn't valid).
// Otherwise, and on a tap outside or Escape, the sheet asks before discarding. Fields outside
// a <form> save on their own and don't count.
export function Sheet({
  title,
  onClose,
  actions,
  children,
}: {
  title: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const edited = useRef(new Set<HTMLFormElement>());
  const [confirming, setConfirming] = useState(false);

  // Forms that are still on screen and hold changes.
  const changedForms = () => [...edited.current].filter((f) => f.isConnected);

  const noteEdit = (e: FormEvent) => {
    const form = (e.target as HTMLElement).closest('form');
    if (form) edited.current.add(form);
  };
  const noteSubmit = (e: FormEvent) => {
    edited.current.delete(e.target as HTMLFormElement);
  };

  // Tap outside or Escape: close, unless that would lose changes.
  const dismiss = () => {
    if (changedForms().length) setConfirming(true);
    else onClose();
  };

  const done = () => {
    const forms = changedForms();
    if (!forms.length) return onClose();
    const button = forms.length === 1 ? defaultButton(forms[0]) : null;
    if (button && !button.disabled) forms[0].requestSubmit();
    else setConfirming(true);
  };

  const discard = () => {
    edited.current.clear();
    setConfirming(false);
    onClose();
  };

  const onEscape = useEffectEvent(dismiss);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onEscape();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="sheet-backdrop" onClick={dismiss}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onInput={noteEdit}
        onChange={noteEdit}
        onSubmit={noteSubmit}
      >
        <div className={confirming ? 'sheet-head confirm' : 'sheet-head'}>
          {confirming ? (
            <>
              <h2 role="alert">Discard changes?</h2>
              <div className="sheet-actions">
                <button className="link" onClick={() => setConfirming(false)}>
                  Keep editing
                </button>
                <button className="link danger" onClick={discard}>
                  Discard
                </button>
              </div>
            </>
          ) : (
            <>
              <h2>{title}</h2>
              <div className="sheet-actions">
                {actions}
                <button className="link" onClick={done}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
