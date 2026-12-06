// Talking to the server: the bearer token (passcode or Face ID session) and api().
import { store } from './storage.js';

const KEY = 'budget.passcode';
const FACE_ID_KEY = 'budget.faceid';

// What the app sends as its bearer token: the passcode, or a session token
// from a Face ID unlock. With Face ID on, it lives in memory only, so the
// app needs Face ID again after it's closed or left for a while.
let memoryToken = '';

export function faceIdOnThisDevice() {
  return store.get(FACE_ID_KEY) === '1';
}
export function setFaceIdOnThisDevice(on) {
  store.set(FACE_ID_KEY, on ? '1' : '');
  // Turning it on: stop keeping the passcode on the phone.
  if (on) {
    memoryToken = memoryToken || store.get(KEY);
    store.set(KEY, '');
  }
}

export function getPasscode() {
  return memoryToken || store.get(KEY);
}
export function setPasscode(value) {
  memoryToken = value || '';
  store.set(KEY, value && !faceIdOnThisDevice() ? value : '');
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
      Authorization: `Bearer ${getPasscode()}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // Signed out underneath us (e.g. the Face ID session ran out): show the lock screen.
  if (res.status === 401 && getPasscode()) window.dispatchEvent(new Event('budget:locked'));
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data;
}
