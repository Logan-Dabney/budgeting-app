import { useEffect, useSyncExternalStore } from 'react';
import type { AppSettings } from '../types/settings.ts';
import { toError } from '../utils/errors.ts';

export type SettingKey = keyof AppSettings;

/** One setting on its way to the server. */
type Attempt = {
  /** The setting was changed again: the save after this one decides. */
  replaced: boolean;
  /** Something else was typed in its box meanwhile, so how this went no longer matters there. */
  retyped: boolean;
};

type Failure = { error: Error; value: AppSettings[SettingKey] };

type State = {
  /** What was changed here. It stands over the settings that were loaded. */
  changes: Partial<AppSettings>;
  /** What didn't save, until it's changed again. */
  failures: Partial<Record<SettingKey, Failure>>;
  saved: Partial<Record<SettingKey, boolean>>;
  /** The last save to finish worked. */
  justSaved: boolean;
};

// Kept outside the screen while the app is open: a save can fail after you've left Settings, and coming
// back has to say so.
let state: State = { changes: {}, failures: {}, saved: {}, justSaved: false };
const listeners = new Set<() => void>();
const attempts = new Map<SettingKey, Attempt>();
// What the server took since the settings were loaded, for a save that fails after one that worked.
let stored: Partial<AppSettings> = {};
// One save at a time, in order, so two quick taps can't arrive the wrong way round.
let queue: Promise<unknown> = Promise.resolve();
// How many Settings screens are open: without one, what was saved comes with the next load.
let open = 0;

const without = <T extends object>(from: T, key: keyof T): T => {
  const rest = { ...from };
  delete rest[key];
  return rest;
};

const update = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The setting's box holds something else now, so what was said about its last save no longer holds. */
const retype = (key: SettingKey) => {
  const attempt = attempts.get(key);
  if (attempt) attempt.retyped = true;
  update({ failures: without(state.failures, key), saved: without(state.saved, key) });
};

const save = <K extends SettingKey>(
  key: K,
  value: AppSettings[K],
  send: (body: Partial<AppSettings>) => Promise<void>,
) => {
  const before = attempts.get(key);
  if (before) before.replaced = true;
  const attempt: Attempt = { replaced: false, retyped: false };
  attempts.set(key, attempt);
  update({
    changes: { ...state.changes, [key]: value },
    failures: without(state.failures, key),
    saved: without(state.saved, key),
    justSaved: false,
  });
  queue = queue.then(async () => {
    let failure: Failure | null = null;
    try {
      await send({ [key]: value });
      if (open) stored = { ...stored, [key]: value };
    } catch (err) {
      failure = { error: new Error(`That didn’t save. ${toError(err).message}`), value };
    }
    if (attempt.replaced) return;
    attempts.delete(key);
    // One that failed goes back to what the server has.
    const back = key in stored ? { ...state.changes, [key]: stored[key] } : without(state.changes, key);
    update({
      changes: open && !failure ? state.changes : back,
      ...(!attempt.retyped &&
        (failure
          ? { failures: { ...state.failures, [key]: failure } }
          : { saved: { ...state.saved, [key]: true }, justSaved: true })),
    });
  });
};

/** Forgets what has been saved: the next visit loads it from the server. */
const forgetSaved = () => {
  stored = {};
  update({
    changes: Object.fromEntries(Object.entries(state.changes).filter(([key]) => attempts.has(key as SettingKey))),
    saved: {},
    justSaved: false,
  });
};

/** Alert settings that save one by one, and how each save went. For the card that shows them. */
export function useAlertSaves(send: (body: Partial<AppSettings>) => Promise<void>) {
  const now = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    open += 1;
    return () => {
      open -= 1;
      if (!open) forgetSaved();
    };
  }, []);
  return {
    ...now,
    hasFailed: Object.keys(now.failures).length > 0,
    save: <K extends SettingKey>(key: K, value: AppSettings[K]) => save(key, value, send),
    retype,
  };
}

export type AlertSaves = ReturnType<typeof useAlertSaves>;
