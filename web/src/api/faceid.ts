// Face ID unlock in the browser: passkeys (WebAuthn) via @simplewebauthn/browser.
import { startRegistration, startAuthentication, platformAuthenticatorIsAvailable } from '@simplewebauthn/browser';
import { api, getToken, setToken, setFaceIdOnThisDevice, ApiError } from './client.ts';
import { store } from '../utils/storage.ts';
import type { ServerInfo } from '../../../shared/types/server.ts';

// The id of this phone's Face ID key (its passkey), so turning Face ID off can remove it.
const KEY_ID = 'budget.faceid.key';

/** This phone's Face ID key id, once it has set one up or unlocked with one; '' if unknown. */
export const faceIdKeyOnThisDevice = () => store.get(KEY_ID);

// Leave the app for longer than this and it asks for Face ID again.
export const LOCK_AFTER_MS = 60 * 1000;

export async function faceIdSupported(): Promise<boolean> {
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

// iPhone shows "Face ID", other devices may use a fingerprint or PIN.
export const deviceName = () =>
  /iPhone/.test(navigator.userAgent)
    ? 'iPhone'
    : /iPad/.test(navigator.userAgent)
      ? 'iPad'
      : /Mac/.test(navigator.userAgent)
        ? 'Mac'
        : 'This device';

const friendly = (err: unknown) => {
  const name = typeof err === 'object' && err !== null && 'name' in err ? err.name : undefined;
  // The person cancelled the Face ID sheet, or it timed out.
  if (name === 'NotAllowedError') return Object.assign(new Error('Face ID was cancelled.'), { cancelled: true });
  // The server lists the keys it already has, and the phone refuses to make a second one.
  if (name === 'InvalidStateError')
    return new Error(
      'This phone already has a Face ID key. Remove it from "Devices that can unlock the app" below, then turn Face ID on again. If it isn’t listed there, it’s someone else’s, and they have to remove it.',
    );
  return err;
};

/** Whether an error from setUpFaceId or unlockWithFaceId means the person cancelled Face ID. */
export const faceIdCancelled = (err: unknown) => err instanceof Error && 'cancelled' in err && err.cancelled === true;

/** Registers a passkey for this device. You must be signed in, and enter the passcode again. */
export async function setUpFaceId(passcode: string) {
  const optionsJSON = await api('/passkey/register/options', { method: 'POST', body: { passcode } });
  let response;
  try {
    response = await startRegistration({ optionsJSON });
  } catch (err) {
    throw friendly(err);
  }
  const key = await api('/passkey/register/verify', { method: 'POST', body: { response, name: deviceName() } });
  store.set(KEY_ID, key.id);
  setFaceIdOnThisDevice(true);
}

/** Asks Face ID to unlock the app; on success the app is signed in. */
export async function unlockWithFaceId() {
  const optionsJSON = await api('/passkey/login/options', { method: 'POST' });
  let response;
  try {
    response = await startAuthentication({ optionsJSON });
  } catch (err) {
    throw friendly(err);
  }
  const { token } = await api('/passkey/login/verify', { method: 'POST', body: { response } });
  setToken(token);
  store.set(KEY_ID, response.id);
}

/**
 * Turns Face ID off on this phone: signs in with the passcode (remembered on the phone, as
 * without Face ID), then removes this phone's key so Face ID can be turned on again later.
 * Signs in as whoever is signed in now, under the name the server has for them. Returns what became of the key:
 * 'removed'; 'unknown' when this phone's isn't known (set up before keys were remembered); or
 * 'not-yours' when you have no such key: it's someone else's, or was removed from another device.
 * Throws ApiError 401 for a wrong passcode.
 */
export async function turnOffFaceId(passcode: string): Promise<'removed' | 'unknown' | 'not-yours'> {
  const { person }: ServerInfo = await api('/info');
  const { token } = await api('/login', { method: 'POST', body: { name: person.name, passcode, remember: true } });
  // In memory only until the key is gone: if removing it fails, Face ID stays fully on.
  // The passcode session outlives the key; only sessions opened with the key end with it.
  const before = getToken();
  setToken(token);
  const id = faceIdKeyOnThisDevice();
  let key: 'removed' | 'unknown' | 'not-yours' = 'unknown';
  if (id) {
    try {
      await api(`/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      store.set(KEY_ID, '');
      key = 'removed';
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) {
        // Face ID stays on: end the passcode session just opened, and keep the one from before.
        await api('/logout', { method: 'POST' }).catch(() => {});
        setToken(before);
        throw err;
      }
      key = 'not-yours';
    }
  }
  setFaceIdOnThisDevice(false);
  setToken(token, { remember: true });
  return key;
}

/** Forgets this phone's key id, after its key was removed from the list. */
export const forgetFaceIdKey = () => store.set(KEY_ID, '');

/** Locks the app or signs out: ends the session on the server and forgets it here. */
export async function lockNow() {
  try {
    await api('/logout', { method: 'POST' });
  } catch {
    /* offline: it runs out on its own */
  }
  setToken('');
}
