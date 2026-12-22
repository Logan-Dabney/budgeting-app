// Sign-in sessions and Face ID (passkeys). PasskeyService (../passkey-service.ts) fills these;
// the routes (api/auth.ts, api/middleware/auth.ts) read the request and pass plain values.
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import type { PasskeySummary } from '../../../db/types/passkey.ts';
import type { NewSession } from '../types/passkey.ts';

export interface IReadonlyPasskeyService {
  /** Whether Face ID is set up (any key saved). */
  getPasskeyStatus(): { enabled: boolean };
  /** The saved Face ID keys, oldest first, without their public keys. */
  getPasskeys(): PasskeySummary[];
}

export interface IPasskeyService extends IReadonlyPasskeyService {
  /** Face ID sessions pass the key's id; passcode ones `passcode: true`, and `lasting` when the device keeps it. */
  createSession(passkeyId: string | null, options?: { passcode?: boolean; lasting?: boolean }): NewSession;
  /** True when `token` is a live session token; also keeps it alive (or ends it when it has expired). */
  checkSession(token: string): boolean;
  endSession(token: string): void;
  /** The passcode was just typed again in this session: for 10 minutes, sensitive settings can be saved. */
  openPasscodeWindow(token: string): void;
  isPasscodeWindowOpen(token: string): boolean;
  /** A challenge for Face ID to sign. `requestOrigin` is the request's Origin header. */
  getLoginOptions(requestOrigin: string | undefined): Promise<PublicKeyCredentialRequestOptionsJSON>;
  /** Checks Face ID's signed `response`; a new session when it checks out. */
  verifyLogin(requestOrigin: string | undefined, response: unknown): Promise<NewSession>;
  /** Options for adding a Face ID key on this device (for a caller already signed in). */
  getRegistrationOptions(requestOrigin: string | undefined): Promise<PublicKeyCredentialCreationOptionsJSON>;
  /** Checks the new key's signed `response` and saves it under `name`. */
  verifyRegistration(
    requestOrigin: string | undefined,
    response: unknown,
    name: unknown,
  ): Promise<{ id: string; name: string }>;
  /** False when there was no such key. Sessions opened with it end too. */
  deletePasskey(id: string): boolean;
}
