import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';

// What Tab can land on.
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

// What a form holds right now: its field values and its picked radio buttons.
const formValues = (form: HTMLFormElement) =>
  JSON.stringify([
    [...form.elements].map((el) =>
      el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
        ? el.checked
        : 'value' in el
          ? el.value
          : null,
    ),
    [...form.querySelectorAll('[role="radio"][aria-checked="true"]')].map((el) => el.textContent),
  ]);

// A form's default button: the one Enter presses.
const defaultButton = (form: HTMLFormElement) =>
  form.querySelector<HTMLButtonElement | HTMLInputElement>(
    'button:not([type]), button[type="submit"], input[type="submit"]',
  );

// actions: extra buttons beside Done (a ⋯ menu).
//
// Done never throws away what you typed. The sheet remembers what each <form> inside it held
// when it appeared. With one changed form, Done submits it, so it saves the way its Save
// button does (and stays open if the form isn't valid). With more than one, or a form that
// can't be saved yet, and on a tap outside or Escape, it asks before discarding. A form whose
// last submit left an error showing in the sheet still counts as changed; one that saved and
// stayed open doesn't. Only fields inside a <form> count: give a sheet's fields a form to
// cover them.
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
  const sheet = useRef<HTMLDivElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const opened = useRef(new WeakMap<HTMLFormElement, string>());
  const submitted = useRef(new WeakMap<HTMLFormElement, string>());
  const [confirming, setConfirming] = useState(false);
  const wasConfirming = useRef(false);

  // Note each form's values as it first appears (the sheet can swap views, e.g. to Edit).
  useLayoutEffect(() => {
    sheet.current?.querySelectorAll('form').forEach((f) => {
      if (!opened.current.has(f)) opened.current.set(f, formValues(f));
    });
  });

  // Opening moves focus into the sheet, and closing hands it back, so keyboard and VoiceOver
  // users start where the sheet is and return to what opened it.
  useEffect(() => {
    const before = document.activeElement;
    sheet.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  // Tab and Shift+Tab go round the sheet's own buttons and fields, never to the page behind it.
  const keepFocusIn = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !sheet.current) return;
    const stops = [...sheet.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
    if (!stops.length) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === sheet.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Focus follows the prompt, so keyboard and VoiceOver users stay in the sheet.
  useEffect(() => {
    if (confirming) keepEditing.current?.focus();
    else if (wasConfirming.current) doneButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const changedForms = () => {
    const root = sheet.current;
    if (!root) return [];
    const failed = [...root.querySelectorAll('[role="alert"]')].some((el) => !el.closest('.sheet-head'));
    return [...root.querySelectorAll('form')].filter((f) => {
      const now = formValues(f);
      if (now === opened.current.get(f)) return false;
      // Already submitted as it is: still unsaved only if the sheet shows an error.
      return now !== submitted.current.get(f) || failed;
    });
  };

  // Tap outside or Escape: close, unless that would lose changes.
  const dismiss = () => {
    if (confirming) setConfirming(false);
    else if (changedForms().length) setConfirming(true);
    else onClose();
  };

  const done = () => {
    const forms = changedForms();
    if (!forms.length) return onClose();
    const button = forms.length === 1 ? defaultButton(forms[0]) : null;
    if (button && !button.disabled) forms[0].requestSubmit();
    else setConfirming(true);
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
        ref={sheet}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={keepFocusIn}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          const form = e.target as HTMLFormElement;
          submitted.current.set(form, formValues(form));
        }}
      >
        <div className={confirming ? 'sheet-head confirm' : 'sheet-head'}>
          {confirming ? (
            <>
              <h2 role="alert">Discard changes?</h2>
              <div className="sheet-actions">
                <button ref={keepEditing} className="link" onClick={() => setConfirming(false)}>
                  Keep editing
                </button>
                <button className="link danger" onClick={onClose}>
                  Discard
                </button>
              </div>
            </>
          ) : (
            <>
              <h2>{title}</h2>
              <div className="sheet-actions">
                {actions}
                <button ref={doneButton} className="link" onClick={done}>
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
