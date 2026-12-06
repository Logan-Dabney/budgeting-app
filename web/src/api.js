const KEY = 'budget.passcode';
const FACE_ID_KEY = 'budget.faceid';

// What the app sends as its bearer token: the passcode, or a session token
// from a Face ID unlock. With Face ID on, it lives in memory only, so the
// app needs Face ID again after it's closed or left for a while.
let memoryToken = '';

const store = {
  get(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  },
  set(key, value) {
    try {
      value ? localStorage.setItem(key, value) : localStorage.removeItem(key);
    } catch {
      /* private mode */
    }
  },
};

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

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const fmt = (n) => money.format(n ?? 0);
export const fmt0 = (n) => money0.format(n ?? 0);

// "Today" in the server's time zone (TIMEZONE), so the app and the server
// agree on which month it is, even with the phone in another zone. The zone
// comes from /api/info and is kept for next time; until then, the phone's.
const TZ_KEY = 'budget.timezone';
export function setServerTimeZone(zone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    store.set(TZ_KEY, zone);
  } catch {
    /* not a zone this browser knows */
  }
}
export function localToday(now = new Date()) {
  const timeZone = store.get(TZ_KEY) || undefined;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
      now,
    );
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}
export function thisMonth(now) {
  return localToday(now).slice(0, 7);
}
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
export function dayLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
