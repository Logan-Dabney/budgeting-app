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
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { IPasskeyStore } from '../../db/interfaces/passkey-store.ts';
import type { ISessionStore } from '../../db/interfaces/session-store.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IPasskeyService } from './interfaces/passkey-service.ts';
import type { SignInStatus } from '../../../../shared/types/server.ts';
import type { PasskeySummary } from '../../db/types/passkey.ts';
import type { PersonRow } from '../../db/types/person.ts';
import type { PasskeyConfig, NewSession, SignedInPerson } from './types/passkey.ts';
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
// One fixed WebAuthn user handle for everyone. It is never read back (a key's row says whose it is),
// and a device holds one person's key: registering refuses one that has a key already.
const USER_ID = new TextEncoder().encode('budget-owner');

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

// Stored on passcode sessions, so a changed passcode signs that person's out. The owner's is
// APP_PASSCODE, keyed with the encryption key, so the database alone doesn't help guess it. A
// member's comes from the saved hash, never from the passcode, which this fast hash would give away.
const passcodeMark = (config: PasskeyConfig, person: PersonRow): string =>
  createHmac('sha256', config.encryptionKey)
    .update(person.role === 'owner' ? `passcode:${config.appPasscode}` : `passcode-hash:${person.passcode_hash}`)
    .digest('hex');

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
  #readonlyPersonStore: IReadonlyPersonStore;
  #passkeyStore: IPasskeyStore;
  #sessionStore: ISessionStore;
  #logService: ILogService;
  #dateService: IReadonlyDateService;
  #config: PasskeyConfig;
  // A register challenge is for the person whose session asked for it: nobody else's may finish it. A login challenge has no person yet (null).
  #challenges = new Map<string, { kind: ChallengeKind; personId: number | null; expires: number }>();

  // Session token hash -> when the passcode was typed again. In memory: a restart closes them all.
  #passcodeWindows = new Map<string, number>();

  constructor({
    readonlyPersonStore,
    passkeyStore,
    sessionStore,
    logService,
    dateService,
    config,
  }: {
    readonlyPersonStore: IReadonlyPersonStore;
    passkeyStore: IPasskeyStore;
    sessionStore: ISessionStore;
    logService: ILogService;
    dateService: IReadonlyDateService;
    config: PasskeyConfig;
  }) {
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#passkeyStore = passkeyStore;
    this.#sessionStore = sessionStore;
    this.#logService = logService;
    this.#dateService = dateService;
    this.#config = config;
    this.#endOldPasscodeSessions();
  }

  #remember(challenge: string, kind: ChallengeKind, personId: number | null): void {
    const challenges = this.#challenges;
    const t = this.#dateService.getNow().getTime();
    for (const [c, v] of challenges) if (v.expires < t) challenges.delete(c);
    // Keep the map small: an unauthenticated caller can ask for login challenges.
    // The map isn't empty here, so it has a first key.
    while (challenges.size >= MAX_PENDING_CHALLENGES) challenges.delete(challenges.keys().next().value!);
    challenges.set(challenge, { kind, personId, expires: t + CHALLENGE_TTL_MS });
  }

  // Each challenge works once, for the step and the person it was made for.
  #consume =
    (kind: ChallengeKind, personId: number | null) =>
    (challenge: string): boolean => {
      const entry = this.#challenges.get(challenge);
      this.#challenges.delete(challenge);
      return Boolean(
        entry &&
        entry.kind === kind &&
        entry.personId === personId &&
        entry.expires >= this.#dateService.getNow().getTime(),
      );
    };

  // The owner's sessions signed in with an earlier APP_PASSCODE end for good, so going back to
  // that passcode later doesn't bring them back. Only theirs: members have passcodes of their own.
  #endOldPasscodeSessions() {
    const owner = this.#readonlyPersonStore.getOwner();
    this.#sessionStore.deletePasscodeSessionsExcept(owner.id, passcodeMark(this.#config, owner));
  }

  #listKeys() {
    return this.#passkeyStore.getPasskeysOldestFirst();
  }

  createPasscodeSession(personId: number, { lasting = false }: { lasting?: boolean } = {}): NewSession {
    const person = this.#readonlyPersonStore.getPersonById(personId);
    if (!person) throw new HttpError(401, 'Unauthorized');
    return this.#createSession({ personId, lasting, passcodeMark: passcodeMark(this.#config, person) });
  }

  // A Face ID session has the key's id, a passcode one the passcode's mark.
  #createSession({
    personId,
    passkeyId = null,
    lasting = false,
    passcodeMark = null,
  }: {
    personId: number;
    passkeyId?: string | null;
    lasting?: boolean;
    passcodeMark?: string | null;
  }): NewSession {
    const sessions = this.#sessionStore;
    const token = SESSION_PREFIX + randomBytes(32).toString('base64url');
    const t = this.#dateService.getNow().getTime();
    sessions.insertSession({
      token_hash: hashToken(token),
      person_id: personId,
      passkey_id: passkeyId,
      created_at: t,
      last_used_at: t,
      lasting: lasting ? 1 : 0,
      passcode_mark: passcodeMark,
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

  /** Whose live session `token` is, if it is one; also keeps it alive. */
  checkSession(token: string): SignedInPerson | undefined {
    const sessions = this.#sessionStore;
    if (!token || !token.startsWith(SESSION_PREFIX)) return undefined;
    const hash = hashToken(token);
    const row = sessions.getSessionByHash(hash);
    if (!row) return undefined;
    // Always there: a person's sessions go when they do (foreign key).
    const person = this.#readonlyPersonStore.getPersonById(row.person_id);
    const t = this.#dateService.getNow().getTime();
    const [idle, max] = row.lasting ? [LASTING_IDLE_MS, LASTING_MAX_MS] : [SESSION_IDLE_MS, SESSION_MAX_MS];
    const expired = t - row.last_used_at > idle || t - row.created_at > max;
    const passcodeChanged =
      person && row.passcode_mark != null && row.passcode_mark !== passcodeMark(this.#config, person);
    if (!person || expired || passcodeChanged) {
      sessions.deleteSession(hash);
      return undefined;
    }
    sessions.setSessionLastUsedAt(hash, t);
    return { id: person.id, name: person.name, role: person.role };
  }

  endSession(token: string): void {
    if (!token?.startsWith(SESSION_PREFIX)) return;
    this.#sessionStore.deleteSession(hashToken(token));
    this.#passcodeWindows.delete(hashToken(token));
  }

  endOtherSessions(personId: number, token: string): void {
    const person = this.#readonlyPersonStore.getPersonById(personId);
    if (!person) return;
    this.#sessionStore.deleteSessionsExcept(personId, hashToken(token));
    this.#sessionStore.setSessionPasscodeMark(hashToken(token), passcodeMark(this.#config, person));
  }

  endAllSignIns(personId: number): void {
    this.#passkeyStore.deletePasskeysOf(personId);
    this.#sessionStore.deleteSessionsOf(personId);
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

  getPasskeyStatus(): SignInStatus {
    return { enabled: this.#passkeyStore.countPasskeys() > 0, askName: this.#readonlyPersonStore.hasMembers() };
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
      this.#remember(options.challenge, 'login', null);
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
        expectedChallenge: this.#consume('login', null),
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
      return this.#createSession({ personId: key.person_id, passkeyId: key.id });
    });
  }

  // ---- Only for callers already signed in (the routes check that first).

  /** Options for adding a Face ID key on this device. */
  getRegistrationOptions(
    personId: number,
    requestOrigin: string | undefined,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    return this.#faceIdCheck(async () => {
      const { rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const options = await generateRegistrationOptions({
        rpName: 'Budget',
        rpID,
        userID: USER_ID,
        userName: 'Budget',
        attestationType: 'none',
        // Everyone's keys: whoever can unlock a device could use any key on it.
        excludeCredentials: this.#listKeys().map((k) => ({ id: k.id })),
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
      });
      this.#remember(options.challenge, 'register', personId);
      return options;
    });
  }

  /** Checks the new key's signed `response` and saves it under `name`. */
  verifyRegistration(
    personId: number,
    requestOrigin: string | undefined,
    response: unknown,
    name: unknown,
  ): Promise<{ id: string; name: string }> {
    return this.#faceIdCheck(async () => {
      // Read first: a passcode set while the key is checked ended this sign-in, so the key isn't saved.
      const passcodeHash = this.#readonlyPersonStore.getPersonById(personId)?.passcode_hash;
      const { origin, rpID } = relyingParty(requestOrigin, this.#config.appOrigin);
      const { verified, registrationInfo } = await verifyRegistrationResponse({
        // As the app sent it: the library checks its shape (one it can't read is a 400, from #faceIdCheck).
        response: response as RegistrationResponseJSON,
        expectedChallenge: this.#consume('register', personId),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verified) throw new HttpError(400, "Face ID couldn't be set up");
      if (this.#readonlyPersonStore.getPersonById(personId)?.passcode_hash !== passcodeHash)
        throw new HttpError(401, 'Unauthorized');
      const { credential } = registrationInfo;
      const keyName = String(name || 'This device').slice(0, 60);
      this.#passkeyStore.insertPasskey({
        id: credential.id,
        person_id: personId,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ? JSON.stringify(credential.transports) : null,
        name: keyName,
      });
      return { id: credential.id, name: keyName };
    });
  }

  getPasskeys(personId: number): PasskeySummary[] {
    return this.#passkeyStore.getPasskeySummariesOldestFirst(personId);
  }

  /** Removes a person's Face ID key; false when there was none. Sessions opened with it end too (sessions.passkey_id cascades). */
  deletePasskey(personId: number, id: string): boolean {
    return Boolean(this.#passkeyStore.deletePasskey(id, personId));
  }
}
