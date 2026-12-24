import { useState } from 'react';
import { store } from '../utils/storage.ts';

/** What you changed on one suggestion. */
type PlanEdit = { amount?: string; include?: boolean };
/** By suggestion (planEditKey). */
type PlanEdits = Record<string, PlanEdit>;

const storageKey = (month: string) => `budget.plan.${month}`;

const readEdits = (month: string): PlanEdits => {
  try {
    const saved: unknown = JSON.parse(store.get(storageKey(month)) || '{}');
    return saved && typeof saved === 'object' ? (saved as PlanEdits) : {};
  } catch {
    return {};
  }
};

export const planEditKey = (s: { type: string; target_id: number | string | null }) => `${s.type}:${s.target_id ?? ''}`;

/**
 * Your changes to a month's suggestions, kept on this phone, so leaving Month end doesn't lose them.
 * They stay after the plan is used too, so Undo brings your amounts back.
 */
export function usePlanEdits(month: string) {
  const [state, setState] = useState(() => ({ month, edits: readEdits(month) }));
  const edits = state.month === month ? state.edits : readEdits(month);
  const save = (next: PlanEdits) => {
    store.set(storageKey(month), Object.keys(next).length ? JSON.stringify(next) : '');
    setState({ month, edits: next });
  };
  return {
    edits,
    edit: (key: string, change: PlanEdit) => save({ ...edits, [key]: { ...edits[key], ...change } }),
    clearEdits: () => save({}),
  };
}
