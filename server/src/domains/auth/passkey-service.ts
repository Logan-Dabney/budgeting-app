// Face ID (and Touch ID) unlock with passkeys (WebAuthn), and sign-in sessions.
//
// The phone keeps a passkey for this server in iCloud Keychain. Unlocking the
// app asks Face ID to sign a one-time challenge; when the signature checks
// out, the server hands back a short-lived session token. The app keeps that
// token in memory only, so closing the app or leaving it for a while means
// Face ID again. The passcode still works as a fallback.
//
// Plain values in and out: the routes (api/auth.ts) read the request and
// pass the Origin header, the signed response or the token. PasskeyService is
// built once (wiring.ts), so its pending challenges are the server's.
import { randomBytes, createHash, createHmac } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { HttpError, errorMessage } from '../../utils/http-errors.ts';
import type { IPasskeyStore } from '../../db/interfaces/passkey-store.ts';
import type { ISessionStore } from '../../db/interfaces/session-store.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IPasskeyService } from './interfaces/passkey-service.ts';
import type { PasskeySummary } from '../../db/types/passkey.ts';
import type { PasskeyConfig, NewSession } from './types/passkey.ts';
import { isObject } from '../../utils/values.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

/** Which step a challenge was made for. */
type ChallengeKind = 'register' | 'login';

export const SESSION_PREFIX = 's_';
// Exactly the shape createSession makes: the prefix and 32 random bytes in base64url.
export const isSessionShaped = (token: string): boolean => /^s_[A-Za-z0-9_-]{43}$/.test(token);
/** How long after typing the passcode again a session may save sensitive settings. */
export const PASSCODE_WINDOW_MS = 10 * 60 * 1000;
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

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

// Stored on passcode sessions, so changing APP_PASSCODE signs them all out. Keyed
// with the encryption key, so the database alone doesn't help guess the passcode.
const passcodeMark = (config: PasskeyConfig): string =>
  createHmac('sha256', config.encryptionKey).update(`passcode:${config.appPasscode}`).digest('hex');

/**
 * Where the request came from, as WebAuthn needs it: the page's origin and the
 * "relying party ID" (its host name). APP_ORIGIN pins it; otherwise it comes
 * from the browser's Origin header (`requestOrigin`, undefined when not sent).
 * Trusting that header is safe here because the passkey itself is bound to
 * the host name by the browser: a page on any other site can't get Face ID to
 * sign for this one.
 */
export function relyingParty(
  requestOrigin: string | undefined,
  configuredOrigin: string | null | undefined,
): { origin: string; rpID: string } {
  const origin = configuredOrigin || requestOrigin;
  if (!origin) throw new HttpError(400, 'Face ID needs the Origin header');
  let url: URL;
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

export class PasskeyService implements IPasskeyService {
  #passkeyStore: IPasskeyStore;
  #sessionStore: ISessionStore;
  #logService: ILogService;
  #dateService: IReadonlyDateService;
  #config: PasskeyConfig;
  // challenge -> { kind: 'register' | 'login', expires }
  #challenges = new Map<string, { kind: ChallengeKind; expires: number }>();

  // Session token hash -> when the passcode was typed again. In memory: a restart closes them all.
  #passcodeWindows = new Map<string, number>();

  constructor({
    passkeyStore,
    sessionStore,
    logService,
    dateService,
    config,
  }: {
    passkeyStore: IPasskeyStore;
    sessionStore: ISessionStore;
    logService: ILogService;
    dateService: IReadonlyDateService;
    config: PasskeyConfig;
  }) {
    this.#passkeyStore = passkeyStore;
    this.#sessionStore = sessionStore;
    this.#logService = logService;
    this.#dateService = dateService;
    this.#config = config;
    this.#endOldPasscodeSessions();
  }

  #remember(challenge: string, kind: ChallengeKind): void {
    const challenges = this.#challenges;
    const t = this.#dateService.getNow().getTime();
    for (const [c, v] of challenges) if (v.expires < t) challenges.delete(c);
    // Keep the map small: an unauthenticated caller can ask for login challenges.
    // The map isn't empty here, so it has a first key.
    while (challenges.size >= MAX_PENDING_CHALLENGES) challenges.delete(challenges.keys().next().value!);
    challenges.set(challenge, { kind, expires: t + CHALLENGE_TTL_MS });
  }

  // Each challenge works once, for the step it was made for.
  #consume =
    (kind: ChallengeKind) =>
    (challenge: string): boolean => {
      const entry = this.#challenges.get(challenge);
      this.#challenges.delete(challenge);
      return Boolean(entry && entry.kind === kind && entry.expires >= this.#dateService.getNow().getTime());
    };

  // Sessions signed in with an earlier passcode end for good, so going back to
  // that passcode later doesn't bring them back.
  #endOldPasscodeSessions() {
    this.#sessionStore.deletePasscodeSessionsExcept(passcodeMark(this.#config));
  }

  #listKeys() {
    return this.#passkeyStore.getPasskeysOldestFirst();
  }

  /**
   * A new session token. Face ID sessions pass the key's id. Passcode sessions
   * pass `passcode: true`, and `lasting: true` when the device keeps it.
   */
  createSession(
    passkeyId: string | null,
    { passcode = false, lasting = false }: { passcode?: boolean; lasting?: boolean } = {},
  ): NewSession {
    const sessions = this.#sessionStore;
    const token = SESSION_PREFIX + randomBytes(32).toString('base64url');
    const t = this.#dateService.getNow().getTime();
    sessions.insertSession({
      token_hash: hashToken(token),
      passkey_id: passkeyId,
      created_at: t,
      last_used_at: t,
      lasting: lasting ? 1 : 0,
      passcode_mark: passcode ? passcodeMark(this.#config) : null,
    });
    // Tidy up old sessions while we're here.
    sessions.deleteExpiredSessions({
      idleBefore: t - SESSION_IDLE_MS,
      maxBefore: t - SESSION_MAX_MS,
      lastingIdleBefore: t - LASTING_IDLE_MS,
      lastingMaxBefore: t - LASTING_MAX_MS,
    });
    this.#endOldPasscodeSessions();
    const idle = lasting ? LASTING_IDLE_MS : SESSION_IDLE_MS;
    return { token, expiresInSeconds: Math.round(idle / 1000) };
  }

  /** True when `token` is a live session token; also keeps it alive. */
  checkSession(token: string): boolean {
    const sessions = this.#sessionStore;
    if (!token || !token.startsWith(SESSION_PREFIX)) return false;
    const hash = hashToken(token);
    const row = sessions.getSessionByHash(hash);
    if (!row) return false;
    const t = this.#dateService.getNow().getTime();
    const [idle, max] = row.lasting ? [LASTING_IDLE_MS, LASTING_MAX_MS] : [SESSION_IDLE_MS, SESSION_MAX_MS];
    const expired = t - row.last_used_at > idle || t - row.created_at > max;
    const passcodeChanged = row.passcode_mark != null && row.passcode_mark !== passcodeMark(this.#config);
    if (expired || passcodeChanged) {
      sessions.deleteSession(hash);
      return false;
    }
    sessions.setSessionLastUsedAt(hash, t);
    return true;
  }

  endSession(token: string): void {
    if (!token?.startsWith(SESSION_PREFIX)) return;
    this.#sessionStore.deleteSession(hashToken(token));
    this.#passcodeWindows.delete(hashToken(token));
  }

  openPasscodeWindow(token: string): void {
    const windows = this.#passcodeWindows;
    windows.set(hashToken(token), this.#dateService.getNow().getTime());
    for (const [hash, opened] of windows) if (!this.#isRecent(opened)) windows.delete(hash);
  }

  isPasscodeWindowOpen(token: string): boolean {
    const opened = this.#passcodeWindows.get(hashToken(token));
    if (opened === undefined) return false;
    if (this.#isRecent(opened)) return true;
    this.#passcodeWindows.delete(hashToken(token)); // so a clock set back later doesn't open it again
    return false;
  }

  // A clock that reads earlier than when it opened closes it.
  #isRecent(opened: number): boolean {
    const age = this.#dateService.getNow().getTime() - opened;
    return age >= 0 && age < PASSCODE_WINDOW_MS;
  }

  // A failed check from the WebAuthn library becomes a plain 400 for the app;
  // the error handler (api/middleware/errors.ts) sends it.
  async #faceIdCheck<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // The reason can hold text the caller made up, and signing in is open to anyone, so it isn't
      // kept in the file: a flood of made-up reasons would push out the rest.
      this.#logService.logWarning("Face ID couldn't be checked.");
      this.#logService.logInfo(`Why Face ID couldn't be checked: ${errorMessage(err)}`);
      throw new HttpError(400, "Face ID couldn't be checked. Try again.");
    }
  }

  // ---- Anyone may call these: they only ever hand out a session for a valid signature.

  getPasskeyStatus(): { enabled: boolean } {
    return { enabled: this.#passkeyStore.countPasskeys() > 0 };
  }

  /** A challenge for Face ID to sign, for the keys that are set up. */
  getLoginOptions(requestOrigin: string | undefined): Promise<PublicKeyCredentialRequestOptionsJSON> {
    return this.#faceIdCheck(async () => {
      const { rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const keys = this.#listKeys();
      if (!keys.length) throw new HttpError(404, 'Face ID is not set up');
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
        allowCredentials: keys.map((k) => ({
          id: k.id,
          transports: k.transports ? JSON.parse(k.transports) : undefined,
        })),
      });
      this.#remember(options.challenge, 'login');
      return options;
    });
  }

  /** Checks Face ID's signed `response`; a new session when it checks out. */
  verifyLogin(requestOrigin: string | undefined, response: unknown): Promise<NewSession> {
    return this.#faceIdCheck(async () => {
      const passkeys = this.#passkeyStore;
      const { origin, rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const id = isObject(response) ? response.id : undefined;
      const key = id ? passkeys.getPasskeyById(String(id)) : undefined;
      if (!key) throw new HttpError(401, "This Face ID key isn't registered. Use your passcode.");
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        // As the app sent it: the library checks its shape (one it can't read is a 400, from #faceIdCheck).
        response: response as AuthenticationResponseJSON,
        expectedChallenge: this.#consume('login'),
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
      return this.createSession(key.id);
    });
  }

  // ---- Only for callers already signed in (the routes check that first).

  /** Options for adding a Face ID key on this device. */
  getRegistrationOptions(requestOrigin: string | undefined): Promise<PublicKeyCredentialCreationOptionsJSON> {
    return this.#faceIdCheck(async () => {
      const { rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const options = await generateRegistrationOptions({
        rpName: 'Budget',
        rpID,
        userID: USER_ID,
        userName: 'Budget',
        attestationType: 'none',
        excludeCredentials: this.#listKeys().map((k) => ({ id: k.id })),
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
      });
      this.#remember(options.challenge, 'register');
      return options;
    });
  }

  /** Checks the new key's signed `response` and saves it under `name`. */
  verifyRegistration(
    requestOrigin: string | undefined,
    response: unknown,
    name: unknown,
  ): Promise<{ id: string; name: string }> {
    return this.#faceIdCheck(async () => {
      const { origin, rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const { verified, registrationInfo } = await verifyRegistrationResponse({
        // As the app sent it: the library checks its shape (one it can't read is a 400, from #faceIdCheck).
        response: response as RegistrationResponseJSON,
        expectedChallenge: this.#consume('register'),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verified) throw new HttpError(400, "Face ID couldn't be set up");
      const { credential } = registrationInfo;
      const keyName = String(name || 'This device').slice(0, 60);
      this.#passkeyStore.insertPasskey({
        id: credential.id,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ? JSON.stringify(credential.transports) : null,
        name: keyName,
      });
      return { id: credential.id, name: keyName };
    });
  }

  getPasskeys(): PasskeySummary[] {
    return this.#passkeyStore.getPasskeySummariesOldestFirst();
  }

  /** Removes a Face ID key; false when there was none. Sessions opened with it end too (sessions.passkey_id cascades). */
  deletePasskey(id: string): boolean {
    return Boolean(this.#passkeyStore.deletePasskey(id));
  }
}
