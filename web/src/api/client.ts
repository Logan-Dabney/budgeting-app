// Talking to the server: the session token and api().
import { store } from '../utils/storage.ts';
import { OFFLINE_TEXT, failedText } from '../utils/errors.ts';

const SESSION_KEY = 'budget.session';
const FACE_ID_KEY = 'budget.faceid';

// The session token from signing in with the passcode or Face ID. The passcode
// itself is only sent where it's typed: to sign in, set up Face ID or change keys. With Face ID on, the token
// lives in memory only, so the app needs Face ID again after it's closed or
// left for a while; otherwise the phone keeps it (30 days without use).
let memoryToken = '';

export function faceIdOnThisDevice(): boolean {
  return store.get(FACE_ID_KEY) === '1';
}
export function setFaceIdOnThisDevice(on: boolean) {
  store.set(FACE_ID_KEY, on ? '1' : '');
  // Turning it on: stop keeping the sign-in on the phone.
  if (on) {
    memoryToken = memoryToken || store.get(SESSION_KEY);
    store.set(SESSION_KEY, '');
  }
}

export function getToken(): string {
  return memoryToken || store.get(SESSION_KEY);
}
export function setToken(value: string, { remember = false }: { remember?: boolean } = {}) {
  memoryToken = value || '';
  store.set(SESSION_KEY, value && remember ? value : '');
}
export const authHeader = () => ({ Authorization: `Session ${getToken()}` });

export class ApiError extends Error {
  status: number;
  /** The whole answer, for a call whose refusal says more than its message. */
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** fetch(), with a readable error when the server can't be reached. */
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(OFFLINE_TEXT);
  }
}

// Calls that check a passcode you typed. A 401 from them marked `passcode: true` means it
// was wrong; an unmarked one still means the session ended.
const PASSCODE_CHECKS = ['/login', '/passkey/register/options', '/config', '/people', '/passcode'];

// body goes as JSON; text (a file's contents, past the server's JSON size limit) as plain text.
// keepalive lets the call finish when the app is closed right after it.
export async function api(
  path: string,
  {
    method = 'GET',
    body,
    text,
    keepalive,
  }: { method?: string; body?: unknown; text?: string; keepalive?: boolean } = {},
) {
  const res = await reach(`/api${path}`, {
    method,
    keepalive,
    headers: {
      ...authHeader(),
      ...(text !== undefined
        ? { 'Content-Type': 'text/plain' }
        : body !== undefined
          ? { 'Content-Type': 'application/json' }
          : {}),
    },
    body: text !== undefined ? text : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  // Signed out underneath us (e.g. the Face ID session ran out): show the lock screen.
  // On the calls that check a typed passcode, a 401 means the passcode was wrong instead.
  const wrongPasscode = data.passcode === true && PASSCODE_CHECKS.includes(path);
  if (res.status === 401 && getToken() && !wrongPasscode) window.dispatchEvent(new Event('budget:locked'));
  if (!res.ok) throw new ApiError(res.status, data.error || failedText(res.status), data);
  return data;
}
