import { useState } from 'react';
import type { ReactNode } from 'react';
import { toError } from '../utils/errors.ts';
import { Toast } from './Toast.tsx';

/** Says what was done, with Undo when `undo` can take it back. */
export type SayDone = (message: string, undo?: () => Promise<unknown>) => void;

/** One message at a time with its Undo. Put `toast` on the screen; `onUndone` runs once it is taken back. */
export function useUndoToast(onUndone: () => void): { toast: ReactNode; say: SayDone } {
  const [shown, setShown] = useState<{ id: number; message: string; undo?: () => Promise<unknown> } | null>(null);
  const say: SayDone = (message, undo) => setShown((was) => ({ id: (was?.id ?? 0) + 1, message, undo }));
  const run = async (undo: () => Promise<unknown>) => {
    setShown(null); // a second tap can't undo it twice
    try {
      await undo();
      say('Put back as it was.');
    } catch (err) {
      say(`Couldn’t undo: ${toError(err).message}`);
    }
    onUndone();
  };
  const undo = shown?.undo;
  const toast = shown && (
    <Toast
      key={shown.id}
      message={shown.message}
      action={undo && { label: 'Undo', onSelect: () => run(undo) }}
      onClose={() => setShown(null)}
    />
  );
  return { toast, say };
}
