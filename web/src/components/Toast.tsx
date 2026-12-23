import { useEffect, useEffectEvent } from 'react';
import { TOAST_MS } from '../constants.ts';

export type ToastAction = { label: string; onSelect: () => void };

// A short message pinned above the tab bar, where you'll see it wherever you scrolled to, with
// an optional action such as Undo. It closes itself after `ms`, and starts that wait again
// when the message changes. onClose runs once, however it closes (time up or ✕), but not after
// the action, which closes it on its own.
export function Toast({
  message,
  action,
  ms = TOAST_MS,
  onClose,
}: {
  message: string;
  action?: ToastAction;
  ms?: number;
  onClose: () => void;
}) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const timer = setTimeout(close, ms);
    return () => clearTimeout(timer);
  }, [message, ms]);
  return (
    <div className="toast" role="status">
      <span>{message}</span>
      {action && (
        <button type="button" className="link" onClick={action.onSelect}>
          {action.label}
        </button>
      )}
      <button type="button" className="toast-close" aria-label="Close message" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}
