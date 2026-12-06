// Talking to the server: signing in, the session token, and api().
import { store } from './storage.js';

const SESSION_KEY = 'budget.session';
// App versions before 1.1 kept the passcode itself on the phone.
const OLD_PASSCODE_KEY = 'budget.passcode';
const FACE_ID_KEY = 'budget.faceid';

// The session token from signing in with the passcode or Face ID. The
// passcode itself is only ever sent to /api/login. With Face ID on, the token
// lives in memory only, so the app needs Face ID again after it's closed or
// left for a while; otherwise the phone keeps it (30 days without use).
let memoryToken = '';

export function faceIdOnThisDevice() {
  return store.get(FACE_ID_KEY) === '1';
}
export function setFaceIdOnThisDevice(on) {
  store.set(FACE_ID_KEY, on ? '1' : '');
  // Turning it on: stop keeping the sign-in on the phone.
  if (on) {
    memoryToken = memoryToken || store.get(SESSION_KEY);
    store.set(SESSION_KEY, '');
  }
}

export function getToken() {
  return memoryToken || store.get(SESSION_KEY);
}
export function setToken(value, { remember = false } = {}) {
  memoryToken = value || '';
  store.set(SESSION_KEY, value && remember ? value : '');
}
export const authHeader = () => ({ Authorization: `Session ${getToken()}` });

/** Trades the passcode for a session. Throws ApiError (401 wrong, 429 locked). */
export async function signIn(passcode) {
  const remember = !faceIdOnThisDevice();
  const { token } = await api('/login', { method: 'POST', body: { passcode, remember } });
  setToken(token, { remember });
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

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...authHeader(),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // Signed out underneath us (e.g. the Face ID session ran out): show the lock screen.
  if (res.status === 401 && getToken()) window.dispatchEvent(new Event('budget:locked'));
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data;
}
