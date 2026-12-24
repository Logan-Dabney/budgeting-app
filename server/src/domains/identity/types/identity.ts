// The shapes IdentityService takes (../interfaces/identity-service.ts).

/** What checking and saving passcodes needs from the settings. */
export type IdentityConfig = {
  /** The owner's passcode. */
  appPasscode: string;
  encryptionKey: Buffer;
  demo?: boolean;
};

/** A sign-in with a passcode. No name means the owner: scripts and older app versions send none. */
export type PasscodeSignIn = { name?: unknown; passcode: string; lasting?: boolean };

/** A new passcode for a member, as the owner's form sends it: not checked yet. */
export type NewMemberPasscode = {
  newPasscode: unknown;
  /** The owner's passcode, typed again. */
  ownerPasscode: unknown;
};

/** Someone to add, as the owner's form sends it: not checked yet. */
export type NewMember = {
  name: unknown;
  startingPasscode: unknown;
  /** The owner's own name, needed until it has been given once. */
  ownerName?: unknown;
  /** The owner's passcode, typed again. */
  ownerPasscode: unknown;
};
