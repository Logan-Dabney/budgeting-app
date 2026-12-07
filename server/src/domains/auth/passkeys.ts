// Face ID (and Touch ID) unlock with passkeys (WebAuthn), and sign-in sessions.
//
// The phone keeps a passkey for this server in iCloud Keychain. Unlocking the
// app asks Face ID to sign a one-time challenge; when the signature checks
// out, the server hands back a short-lived session token. The app keeps that
// token in memory only, so closing the app or leaving it for a while means
// Face ID again. The passcode still works as a fallback.
//
// Plain values in and out: the routes (api/auth.ts) read the request and
// pass the Origin header, the signed response or the token.
import { randomBytes, createHash, createHmac } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { HttpError } from '../../utils/http-errors.ts';
import type { IPasskeyStore } from '../../db/interfaces/passkey-store.ts';
import type { ISessionStore } from '../../db/interfaces/session-store.ts';

export const SESSION_PREFIX = 's_';
// Exactly the shape createSession makes: the prefix and 32 random bytes in base64url.
export const isSessionShaped = (token) => /^s_[A-Za-z0-9_-]{43}$/.test(token);
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CHALLENGES = 20;
// A session ends after 30 minutes without a request, or 12 hours at most.
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;
// A passcode sign-in that this device remembers: 30 days without use, 180 days at most.
export const LASTING_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
export const LASTING_MAX_MS = 180 * 24 * 60 * 60 * 1000;
// Single-user app: one fixed WebAuthn user handle.
const USER_ID = new TextEncoder().encode('budget-owner');

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// Stored on passcode sessions, so changing APP_PASSCODE signs them all out. Keyed
// with the encryption key, so the database alone doesn't help guess the passcode.
const passcodeMark = (config) =>
  createHmac('sha256', config.encryptionKey).update(`passcode:${config.appPasscode}`).digest('hex');

/**
 * Where the request came from, as WebAuthn needs it: the page's origin and the
 * "relying party ID" (its host name). APP_ORIGIN pins it; otherwise it comes
 * from the browser's Origin header (`requestOrigin`, undefined when not sent).
 * Trusting that header is safe here because the passkey itself is bound to
 * the host name by the browser: a page on any other site can't get Face ID to
 * sign for this one.
 */
export function relyingParty(requestOrigin, configuredOrigin) {
  const origin = configuredOrigin || requestOrigin;
  if (!origin) throw new HttpError(400, 'Face ID needs the Origin header');
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new HttpError(400, 'Bad origin');
  }
  if (configuredOrigin && requestOrigin && requestOrigin !== configuredOrigin) {
    throw new HttpError(403, 'Wrong origin');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !local) throw new HttpError(400, 'Face ID only works over https');
  return { origin: url.origin, rpID: url.hostname };
}

export function createPasskeys({
  data,
  config,
  now = () => Date.now(),
}: {
  /** Only the two sign-in stores, typed so the compiler checks every call on them. */
  data: { passkeys: IPasskeyStore; sessions: ISessionStore };
  config: { encryptionKey: Buffer; appPasscode: string; appOrigin?: string | null };
  now?: () => number;
}) {
  // challenge -> { kind: 'register' | 'login', expires }
  const challenges = new Map();
  const { passkeys, sessions } = data;

  function remember(challenge, kind) {
    const t = now();
    for (const [c, v] of challenges) if (v.expires < t) challenges.delete(c);
    // Keep the map small: an unauthenticated caller can ask for login challenges.
    while (challenges.size >= MAX_PENDING_CHALLENGES) challenges.delete(challenges.keys().next().value);
    challenges.set(challenge, { kind, expires: t + CHALLENGE_TTL_MS });
  }

  // Each challenge works once, for the step it was made for.
  const consume = (kind) => (challenge) => {
    const entry = challenges.get(challenge);
    challenges.delete(challenge);
    return Boolean(entry && entry.kind === kind && entry.expires >= now());
  };

  // Sessions signed in with an earlier passcode end for good, so going back to
  // that passcode later doesn't bring them back.
  const endOldPasscodeSessions = () => sessions.deletePasscodeSessionsExcept(passcodeMark(config));
  endOldPasscodeSessions();

  const listKeys = () => passkeys.getPasskeysOldestFirst();

  /**
   * A new session token. Face ID sessions pass the key's id. Passcode sessions
   * pass `passcode: true`, and `lasting: true` when the device keeps it.
   */
  function createSession(passkeyId, { passcode = false, lasting = false } = {}) {
    const token = SESSION_PREFIX + randomBytes(32).toString('base64url');
    const t = now();
    sessions.insertSession({
      token_hash: hashToken(token),
      passkey_id: passkeyId,
      created_at: t,
      last_used_at: t,
      lasting: lasting ? 1 : 0,
      passcode_mark: passcode ? passcodeMark(config) : null,
    });
    // Tidy up old sessions while we're here.
    sessions.deleteExpiredSessions({
      idleBefore: t - SESSION_IDLE_MS,
      maxBefore: t - SESSION_MAX_MS,
      lastingIdleBefore: t - LASTING_IDLE_MS,
      lastingMaxBefore: t - LASTING_MAX_MS,
    });
    endOldPasscodeSessions();
    const idle = lasting ? LASTING_IDLE_MS : SESSION_IDLE_MS;
    return { token, expiresInSeconds: Math.round(idle / 1000) };
  }

  /** True when `token` is a live session token; also keeps it alive. */
  function checkSession(token) {
    if (!token || !token.startsWith(SESSION_PREFIX)) return false;
    const hash = hashToken(token);
    const row = sessions.getSessionByHash(hash);
    if (!row) return false;
    const t = now();
    const [idle, max] = row.lasting ? [LASTING_IDLE_MS, LASTING_MAX_MS] : [SESSION_IDLE_MS, SESSION_MAX_MS];
    const expired = t - row.last_used_at > idle || t - row.created_at > max;
    const passcodeChanged = row.passcode_mark != null && row.passcode_mark !== passcodeMark(config);
    if (expired || passcodeChanged) {
      sessions.deleteSession(hash);
      return false;
    }
    sessions.setSessionLastUsedAt(hash, t);
    return true;
  }

  function endSession(token) {
    if (token?.startsWith(SESSION_PREFIX)) sessions.deleteSession(hashToken(token));
  }

  // A failed check from the WebAuthn library becomes a plain 400 for the app;
  // the error handler (api/middleware/errors.ts) sends it.
  async function faceIdCheck(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error('Face ID error:', err.message);
      throw new HttpError(400, "Face ID couldn't be checked. Try again.");
    }
  }

  // ---- Anyone may call these: they only ever hand out a session for a valid signature.

  const status = () => ({ enabled: passkeys.countPasskeys() > 0 });

  /** A challenge for Face ID to sign, for the keys that are set up. */
  const loginOptions = (requestOrigin) =>
    faceIdCheck(async () => {
      const { rpID } = relyingParty(requestOrigin, config.appOrigin);
      const keys = listKeys();
      if (!keys.length) throw new HttpError(404, 'Face ID is not set up');
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
        allowCredentials: keys.map((k) => ({
          id: k.id,
          transports: k.transports ? JSON.parse(k.transports) : undefined,
        })),
      });
      remember(options.challenge, 'login');
      return options;
    });

  /** Checks Face ID's signed `response`; a new session when it checks out. */
  const loginVerify = (requestOrigin, response) =>
    faceIdCheck(async () => {
      const { origin, rpID } = relyingParty(requestOrigin, config.appOrigin);
      const key = response?.id && passkeys.getPasskeyById(String(response.id));
      if (!key) throw new HttpError(401, "This Face ID key isn't registered. Use your passcode.");
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        response,
        expectedChallenge: consume('login'),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: key.id,
          publicKey: new Uint8Array(Buffer.from(key.public_key, 'base64url')),
          counter: key.counter,
        },
      });
      if (!verified) throw new HttpError(401, "Face ID didn't check out");
      passkeys.markPasskeyUsed(key.id, authenticationInfo.newCounter);
      return createSession(key.id);
    });

  // ---- Only for callers already signed in (the routes check that first).

  /** Options for adding a Face ID key on this device. */
  const registerOptions = (requestOrigin) =>
    faceIdCheck(async () => {
      const { rpID } = relyingParty(requestOrigin, config.appOrigin);
      const options = await generateRegistrationOptions({
        rpName: 'Budget',
        rpID,
        userID: USER_ID,
        userName: 'Budget',
        attestationType: 'none',
        excludeCredentials: listKeys().map((k) => ({ id: k.id })),
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
      });
      remember(options.challenge, 'register');
      return options;
    });

  /** Checks the new key's signed `response` and saves it under `name`. */
  const registerVerify = (requestOrigin, response, name) =>
    faceIdCheck(async () => {
      const { origin, rpID } = relyingParty(requestOrigin, config.appOrigin);
      const { verified, registrationInfo } = await verifyRegistrationResponse({
        response,
        expectedChallenge: consume('register'),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verified) throw new HttpError(400, "Face ID couldn't be set up");
      const { credential } = registrationInfo;
      const keyName = String(name || 'This device').slice(0, 60);
      passkeys.insertPasskey({
        id: credential.id,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ? JSON.stringify(credential.transports) : null,
        name: keyName,
      });
      return { id: credential.id, name: keyName };
    });

  const list = () => passkeys.getPasskeySummariesOldestFirst();

  /** Removes a Face ID key; false when there was none. Sessions opened with it end too (sessions.passkey_id cascades). */
  const remove = (id) => Boolean(passkeys.deletePasskey(id));

  return {
    createSession,
    checkSession,
    endSession,
    status,
    loginOptions,
    loginVerify,
    registerOptions,
    registerVerify,
    list,
    remove,
  };
}
