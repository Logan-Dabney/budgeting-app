import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

// A sheet that swaps what's in it (its main view for an editor, say) starts the new view at its top, with
// focus in the sheet: the button you tapped is gone. `ref` is anything inside the sheet.
export function useSheetTop(ref: RefObject<HTMLElement | null>, view: string) {
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    const sheet = ref.current?.closest<HTMLElement>('[role="dialog"]');
    if (!sheet) return;
    sheet.scrollTop = 0;
    sheet.focus();
  }, [ref, view]);
}
