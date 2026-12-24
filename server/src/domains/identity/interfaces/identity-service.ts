// Who may use the app: people, their roles and their passcodes. IdentityService
// (../identity-service.ts) fills this; sessions and Face ID are PasskeyService's (domains/auth/).
//
// Every method that takes a passcode throws PasscodeError (../passcode-error.ts) when it's wrong,
// or not checked because that person's sign-in is locked.
import type { Person } from '../../../../../shared/types/people.ts';
import type { NewSession, SignedInPerson } from '../../auth/types/passkey.ts';
import type { NewMember, NewMemberPasscode, PasscodeSignIn } from '../types/identity.ts';

export interface IIdentityService {
  /** Trades a name and passcode for a session. */
  signIn(signIn: PasscodeSignIn): Promise<NewSession>;
  /** Checks the owner's passcode (APP_PASSCODE), as scripts send it with each request. */
  checkOwnerPasscode(passcode: string): Promise<SignedInPerson>;
  /** Checks a signed-in person's own passcode, typed again. */
  checkPasscode(personId: number, passcode: string): Promise<SignedInPerson>;
  /** Adds a member, after checking the owner's passcode. 400 for a bad or taken name or a short passcode. */
  addMember(member: NewMember): Promise<Person>;
  /**
   * Sets a member's passcode for them, after checking the owner's: signs them out everywhere,
   * removes their Face ID keys, tells them (on their phones too), and then stops their notifications.
   */
  setMemberPasscode(personId: number, passcodes: NewMemberPasscode): Promise<void>;
  /**
   * Removes a member with their sessions, Face ID keys and phones with notifications. The money
   * stays: their accounts become everyone's, and count as added by the owner.
   */
  removeMember(personId: number): void;
  /** A member's new passcode. Signs out their other devices; the session `token` stays. */
  changePasscode(personId: number, token: string, passcodes: { current: unknown; next: unknown }): Promise<void>;
}
