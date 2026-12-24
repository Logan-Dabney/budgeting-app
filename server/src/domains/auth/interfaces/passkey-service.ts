// Sign-in sessions and Face ID (passkeys). PasskeyService (../passkey-service.ts) fills these;
// the routes (api/auth.ts, api/middleware/auth.ts) read the request and pass plain values.
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import type { PasskeySummary } from '../../../db/types/passkey.ts';
import type { SignInStatus } from '../../../../../shared/types/server.ts';
import type { NewSession, SignedInPerson } from '../types/passkey.ts';

export interface IReadonlyPasskeyService {
  /**
   * What the sign-in screen has to know: whether Face ID is set up (any key saved), and whether to
   * ask for a name, because there is more than one person.
   */
  getPasskeyStatus(): SignInStatus;
  /** A person's Face ID keys, oldest first, without their public keys. */
  getPasskeys(personId: number): PasskeySummary[];
}

export interface IPasskeyService extends IReadonlyPasskeyService {
  /** After the right passcode was typed; `lasting` when the device keeps it. */
  createPasscodeSession(personId: number, options?: { lasting?: boolean }): NewSession;
  /** Whose live session `token` is, if it is one; also keeps it alive (or ends it when it has expired). */
  checkSession(token: string): SignedInPerson | undefined;
  endSession(token: string): void;
  /** After `personId`'s passcode changed: ends all their sessions but `token`'s, however they signed in. */
  endOtherSessions(personId: number, token: string): void;
  /** Someone else set `personId`'s passcode: ends all their sessions and removes their Face ID keys. */
  endAllSignIns(personId: number): void;
  /** The passcode was just typed again in this session: for 10 minutes, sensitive settings can be saved. */
  openPasscodeWindow(token: string): void;
  isPasscodeWindowOpen(token: string): boolean;
  /** A challenge for Face ID to sign. `requestOrigin` is the request's Origin header. */
  getLoginOptions(requestOrigin: string | undefined): Promise<PublicKeyCredentialRequestOptionsJSON>;
  /** Checks Face ID's signed `response`; a new session when it checks out. */
  verifyLogin(requestOrigin: string | undefined, response: unknown): Promise<NewSession>;
  /** Options for adding a Face ID key for `personId` on this device (for a caller already signed in). */
  getRegistrationOptions(
    personId: number,
    requestOrigin: string | undefined,
  ): Promise<PublicKeyCredentialCreationOptionsJSON>;
  /** Checks the new key's signed `response` and saves it under `name`. The options must have been made for `personId` too. */
  verifyRegistration(
    personId: number,
    requestOrigin: string | undefined,
    response: unknown,
    name: unknown,
  ): Promise<{ id: string; name: string }>;
  /** False when `personId` has no such key. Sessions opened with it end too. */
  deletePasskey(personId: number, id: string): boolean;
}
