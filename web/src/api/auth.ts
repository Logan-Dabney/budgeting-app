// Signing in with the passcode.
import { store } from '../utils/storage.ts';
import { api, setToken, faceIdOnThisDevice, ApiError } from './client.ts';

// App versions before 1.1 kept the passcode itself on the phone.
const OLD_PASSCODE_KEY = 'budget.passcode';
const NAME_KEY = 'budget.name';

/** The name last signed in with on this phone, when there is more than one person; '' if none. */
export const rememberedName = () => store.get(NAME_KEY);

/** Trades the passcode for a session. No name means the owner. Throws ApiError (401 wrong, 429 locked). */
export async function signIn(passcode: string, name?: string) {
  const remember = !faceIdOnThisDevice();
  const { token } = await api('/login', { method: 'POST', body: { name, passcode, remember } });
  setToken(token, { remember });
  if (name) store.set(NAME_KEY, name);
}

/** Once, after updating from an older version: trade the kept passcode for a session and forget it. */
export async function upgradeStoredPasscode() {
  const old = store.get(OLD_PASSCODE_KEY);
  if (!old) return;
  try {
    await signIn(old);
    store.set(OLD_PASSCODE_KEY, '');
  } catch (err) {
    // A wrong passcode is forgotten; offline, it's tried again next time.
    if (err instanceof ApiError && err.status === 401) store.set(OLD_PASSCODE_KEY, '');
  }
}
