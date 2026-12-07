// Face ID unlock in the browser: passkeys (WebAuthn) via @simplewebauthn/browser.
import { startRegistration, startAuthentication, platformAuthenticatorIsAvailable } from '@simplewebauthn/browser';
import { api, setToken, setFaceIdOnThisDevice } from './client.ts';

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
  if (name === 'InvalidStateError') return new Error('Face ID is already set up on this device.');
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
  await api('/passkey/register/verify', { method: 'POST', body: { response, name: deviceName() } });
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
}

/** Locks the app or signs out: ends the session on the server and forgets it here. */
export async function lockNow() {
  try {
    await api('/logout', { method: 'POST' });
  } catch {
    /* offline: it runs out on its own */
  }
  setToken('');
}
