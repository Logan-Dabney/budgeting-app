// Talking to the server: the session token and api().
import { store } from '../utils/storage.ts';

const SESSION_KEY = 'budget.session';
const FACE_ID_KEY = 'budget.faceid';

// The session token from signing in with the passcode or Face ID. The
// passcode itself is only ever sent to /api/login. With Face ID on, the token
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
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// What to say when the server can't be reached at all (Safari says "Load failed").
export const OFFLINE_TEXT = "Can't reach your Budget server. Check your connection or Tailscale, then try again.";

/** fetch(), with a readable error when the server can't be reached. */
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(OFFLINE_TEXT);
  }
}

// A failed answer without a message of its own, like a proxy's 502 page.
export const failedText = (status: number) =>
  status >= 500 ? "The server isn't answering right now. Try again in a minute." : `Request failed (${status})`;

// Calls that check a passcode you typed. A 401 from them marked `passcode: true` means it
// was wrong; an unmarked one still means the session ended.
const PASSCODE_CHECKS = ['/login', '/passkey/register/options'];

// body goes as JSON; text (a file's contents, past the server's JSON size limit) as plain text.
export async function api(
  path: string,
  { method = 'GET', body, text }: { method?: string; body?: unknown; text?: string } = {},
) {
  const res = await reach(`/api${path}`, {
    method,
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
  if (!res.ok) throw new ApiError(res.status, data.error || failedText(res.status));
  return data;
}
