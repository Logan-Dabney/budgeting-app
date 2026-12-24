import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';

// What Tab can land on.
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

// The fields a form's changes are counted on: its inputs, selects and text areas (not its
// buttons) and its picker buttons (role="radio").
const formFields = (form: HTMLFormElement) => [
  ...[...form.elements].filter(
    (el) =>
      !(el instanceof HTMLButtonElement) &&
      !(el instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(el.type)),
  ),
  ...form.querySelectorAll('[role="radio"]'),
];

// What a field holds right now.
const fieldValue = (el: Element) =>
  el.getAttribute('role') === 'radio'
    ? String(el.getAttribute('aria-checked'))
    : el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
      ? String(el.checked)
      : 'value' in el
        ? String(el.value)
        : '';

// Whether any of a form's fields differs from the value `noted` holds for it. A field with no
// noted value (one that appeared later) is no change by itself.
const differs = (form: HTMLFormElement, noted: (el: Element) => string | undefined) =>
  formFields(form).some((el) => {
    const was = noted(el);
    return was !== undefined && was !== fieldValue(el);
  });

// A form's default button: the one Enter presses.
const defaultButton = (form: HTMLFormElement) =>
  form.querySelector<HTMLButtonElement | HTMLInputElement>(
    'button:not([type]), button[type="submit"], input[type="submit"]',
  );

// actions: extra buttons beside Done (a ⋯ menu).
//
// Done never throws away what you typed. The sheet remembers what each field inside a <form>
// held when it first appeared, and a form counts as changed when one of its fields now holds
// something else (a field that appears later, like a box ticked once a preview loads, is no
// change by itself). With one changed form, Done submits it, so it saves the way its Save
// button does (and stays open if the form isn't valid). With more than one, or a form that
// can't be saved yet, and on a tap outside or Escape, it asks before discarding. A form whose
// last submit left an error showing in that form still counts as changed; one that saved and
// stayed open doesn't. While a submitted form's Save is disabled (its save is running), Done
// and a tap outside wait. Only fields inside a <form> count: give a sheet's fields a form to
// cover them. A form that starts out filled in with something you picked, and isn't saved until you
// submit it, says so with data-unsaved.
export function Sheet({
  title,
  onClose,
  actions,
  closeLabel = 'Done',
  children,
}: {
  title: string;
  onClose: () => void;
  actions?: ReactNode;
  /** For a sheet that asks a question, where Done could mean yes. */
  closeLabel?: string;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  // Each field's value when it first appeared, and when its form was last submitted.
  const opened = useRef(new WeakMap<Element, string>());
  const submitted = useRef(new WeakMap<Element, string>());
  const submittedForms = useRef(new WeakSet<HTMLFormElement>());
  // Each form's fields when it first appeared (or was last submitted): one of them gone is a change.
  const fieldsAt = useRef(new WeakMap<HTMLFormElement, Element[]>());
  const [confirming, setConfirming] = useState(false);
  const wasConfirming = useRef(false);

  // Note each field's value as it first appears: when the sheet draws (it can swap views, e.g.
  // to Edit), and when a part inside it adds fields on its own (a new split part).
  const noteNewFields = () =>
    sheet.current?.querySelectorAll('form').forEach((f) => {
      if (!fieldsAt.current.has(f)) fieldsAt.current.set(f, formFields(f));
      formFields(f).forEach((el) => {
        if (!opened.current.has(el)) opened.current.set(el, fieldValue(el));
      });
    });
  useLayoutEffect(noteNewFields);
  useEffect(() => {
    const watch = new MutationObserver(noteNewFields);
    if (sheet.current) watch.observe(sheet.current, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);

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

  const forms = () => [...(sheet.current?.querySelectorAll('form') ?? [])];
  const lostField = (f: HTMLFormElement) => (fieldsAt.current.get(f) ?? []).some((el) => !f.contains(el));
  const changedSinceSubmit = (f: HTMLFormElement) =>
    lostField(f) || differs(f, (el) => submitted.current.get(el) ?? opened.current.get(el));
  const changedForms = () =>
    forms().filter((f) => {
      if (f.dataset.unsaved !== undefined) return true;
      if (!lostField(f) && !differs(f, (el) => opened.current.get(el))) return false;
      if (!submittedForms.current.has(f)) return true;
      // Already submitted as it is: still unsaved only if the form shows an error.
      return changedSinceSubmit(f) || f.querySelector('[role="alert"]') !== null;
    });
  // A form submitted as it is whose Save is disabled: its save is still running.
  const saving = () =>
    forms().some((f) => submittedForms.current.has(f) && defaultButton(f)?.disabled && !changedSinceSubmit(f));

  // Tap outside or Escape: close, unless that would lose changes or a save is running.
  const dismiss = () => {
    if (confirming) setConfirming(false);
    else if (saving()) return;
    else if (changedForms().length) setConfirming(true);
    else onClose();
  };

  const done = () => {
    if (saving()) return;
    const changed = changedForms();
    if (!changed.length) return onClose();
    const button = changed.length === 1 ? defaultButton(changed[0]) : null;
    if (button && !button.disabled) changed[0].requestSubmit();
    else setConfirming(true);
  };

  const onEscape = useEffectEvent(dismiss);
  // A layout effect, so the key already works when the sheet first shows.
  useLayoutEffect(() => {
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
          submittedForms.current.add(form);
          fieldsAt.current.set(form, formFields(form));
          formFields(form).forEach((el) => submitted.current.set(el, fieldValue(el)));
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
                  {closeLabel}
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
