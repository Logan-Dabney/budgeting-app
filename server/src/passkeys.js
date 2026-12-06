// Face ID (and Touch ID) unlock with passkeys (WebAuthn).
//
// The phone keeps a passkey for this server in iCloud Keychain. Unlocking the
// app asks Face ID to sign a one-time challenge; when the signature checks
// out, the server hands back a short-lived session token. The app keeps that
// token in memory only, so closing the app or leaving it for a while means
// Face ID again. The passcode still works as a fallback.
import { randomBytes, createHash, createHmac } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { HttpError } from './errors.js';
import { readCredentials } from './security.js';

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
 * from the browser's Origin header. Trusting that header is safe here because
 * the passkey itself is bound to the host name by the browser: a page on any
 * other site can't get Face ID to sign for this one.
 */
export function relyingParty(req, configuredOrigin) {
  const origin = configuredOrigin || req.get('origin');
  if (!origin) throw new HttpError(400, 'Face ID needs the Origin header');
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new HttpError(400, 'Bad origin');
  }
  if (configuredOrigin && req.get('origin') && req.get('origin') !== configuredOrigin) {
    throw new HttpError(403, 'Wrong origin');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !local) throw new HttpError(400, 'Face ID only works over https');
  return { origin: url.origin, rpID: url.hostname };
}

export function createPasskeys({ db, config, now = () => Date.now() }) {
  // challenge -> { kind: 'register' | 'login', expires }
  const challenges = new Map();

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
  const endOldPasscodeSessions = () =>
    db.prepare('DELETE FROM sessions WHERE passcode_mark IS NOT NULL AND passcode_mark <> ?').run(passcodeMark(config));
  endOldPasscodeSessions();

  const listKeys = () => db.prepare('SELECT * FROM passkeys ORDER BY created_at').all();

  /**
   * A new session token. Face ID sessions pass the key's id. Passcode sessions
   * pass `passcode: true`, and `lasting: true` when the device keeps it.
   */
  function createSession(passkeyId, { passcode = false, lasting = false } = {}) {
    const token = SESSION_PREFIX + randomBytes(32).toString('base64url');
    const t = now();
    db.prepare(
      `INSERT INTO sessions (token_hash, passkey_id, created_at, last_used_at, lasting, passcode_mark)
      VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(hashToken(token), passkeyId, t, t, lasting ? 1 : 0, passcode ? passcodeMark(config) : null);
    // Tidy up old sessions while we're here.
    db.prepare(
      `DELETE FROM sessions WHERE (lasting = 0 AND (last_used_at < ? OR created_at < ?))
      OR last_used_at < ? OR created_at < ?`,
    ).run(t - SESSION_IDLE_MS, t - SESSION_MAX_MS, t - LASTING_IDLE_MS, t - LASTING_MAX_MS);
    endOldPasscodeSessions();
    const idle = lasting ? LASTING_IDLE_MS : SESSION_IDLE_MS;
    return { token, expiresInSeconds: Math.round(idle / 1000) };
  }

  /** True when `token` is a live session token; also keeps it alive. */
  function checkSession(token) {
    if (!token || !token.startsWith(SESSION_PREFIX)) return false;
    const hash = hashToken(token);
    const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
    if (!row) return false;
    const t = now();
    const [idle, max] = row.lasting ? [LASTING_IDLE_MS, LASTING_MAX_MS] : [SESSION_IDLE_MS, SESSION_MAX_MS];
    const expired = t - row.last_used_at > idle || t - row.created_at > max;
    const passcodeChanged = row.passcode_mark != null && row.passcode_mark !== passcodeMark(config);
    if (expired || passcodeChanged) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return false;
    }
    db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').run(t, hash);
    return true;
  }

  function endSession(token) {
    if (token?.startsWith(SESSION_PREFIX))
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  // A failed check from the WebAuthn library becomes a plain 400 for the app;
  // the error handler (errors.js) sends it.
  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error('Face ID error:', err.message);
      throw new HttpError(400, "Face ID couldn't be checked. Try again.");
    }
  };

  // Routes anyone may call: they only ever hand out a session for a valid signature.
  function publicRoutes(app) {
    app.get('/api/passkey/status', (req, res) => {
      res.json({ enabled: db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n > 0 });
    });

    app.post(
      '/api/passkey/login/options',
      wrap(async (req, res) => {
        const { rpID } = relyingParty(req, config.appOrigin);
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
        res.json(options);
      }),
    );

    app.post(
      '/api/passkey/login/verify',
      wrap(async (req, res) => {
        const { origin, rpID } = relyingParty(req, config.appOrigin);
        const response = req.body?.response;
        const key = response?.id && db.prepare('SELECT * FROM passkeys WHERE id = ?').get(String(response.id));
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
        db.prepare("UPDATE passkeys SET counter = ?, last_used_at = datetime('now') WHERE id = ?").run(
          authenticationInfo.newCounter,
          key.id,
        );
        res.json(createSession(key.id));
      }),
    );
  }

  // Routes that need you to be signed in already (passcode or Face ID).
  function privateRoutes(app) {
    app.post(
      '/api/passkey/register/options',
      wrap(async (req, res) => {
        const { rpID } = relyingParty(req, config.appOrigin);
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
        res.json(options);
      }),
    );

    app.post(
      '/api/passkey/register/verify',
      wrap(async (req, res) => {
        const { origin, rpID } = relyingParty(req, config.appOrigin);
        const { verified, registrationInfo } = await verifyRegistrationResponse({
          response: req.body?.response,
          expectedChallenge: consume('register'),
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
        if (!verified) throw new HttpError(400, "Face ID couldn't be set up");
        const { credential } = registrationInfo;
        const name = String(req.body?.name || 'This device').slice(0, 60);
        db.prepare(
          `INSERT INTO passkeys (id, public_key, counter, transports, name) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
        ).run(
          credential.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          credential.counter,
          credential.transports ? JSON.stringify(credential.transports) : null,
          name,
        );
        res.json({ id: credential.id, name });
      }),
    );

    app.get('/api/passkeys', (req, res) => {
      res.json(db.prepare('SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at').all());
    });

    app.delete('/api/passkeys/:id', (req, res) => {
      const { changes } = db.prepare('DELETE FROM passkeys WHERE id = ?').run(req.params.id);
      if (!changes) return res.status(404).json({ error: 'Not found' });
      // Sessions opened with that key end too (sessions.passkey_id cascades).
      res.json({ removed: req.params.id });
    });

    // "Lock the app" or "Sign out": ends this session right away. The
    // /api/passkey/logout path is what app versions before 1.1 call.
    for (const path of ['/api/logout', '/api/passkey/logout']) {
      app.post(path, (req, res) => {
        endSession(readCredentials(req).value);
        res.json({ locked: true });
      });
    }
  }

  return { publicRoutes, privateRoutes, createSession, checkSession, endSession };
}
