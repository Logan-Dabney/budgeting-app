// Who may use the app: the owner, who runs the server and signs in with APP_PASSCODE, and the
// members they add, each with a passcode of their own. Everyone shares the same money.
//
// Every passcode the server checks is checked here, so one count of wrong ones per person covers
// all the places it can be typed (domains/auth/lockout.ts).
import { DEFAULT_OWNER_NAME, MAX_PERSON_NAME_LENGTH, MIN_PASSCODE_LENGTH } from '../../config/constants.ts';
import { isSameSecret } from '../../utils/crypto.ts';
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import { plainText } from '../../utils/values.ts';
import { createPasscodeLock } from '../auth/lockout.ts';
import { hashPasscode, isPasscodeOfHash } from './passcode-hash.ts';
import { PasscodeError } from './passcode-error.ts';
import type { Person } from '../../../../shared/types/people.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IPersonStore } from '../../db/interfaces/person-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { PersonRow } from '../../db/types/person.ts';
import type { ILinkService } from '../accounts/interfaces/link-service.ts';
import type { IAlertService } from '../alerts/interfaces/alert-service.ts';
import type { IPushService } from '../alerts/interfaces/push-service.ts';
import type { IPasskeyService } from '../auth/interfaces/passkey-service.ts';
import type { LockoutKey, PasscodeLock } from '../auth/lockout.ts';
import type { NewSession, SignedInPerson } from '../auth/types/passkey.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IIdentityService } from './interfaces/identity-service.ts';
import type { IdentityConfig, NewMember, NewMemberPasscode, PasscodeSignIn } from './types/identity.ts';

const toSignedInPerson = ({ id, name, role }: PersonRow): SignedInPerson => ({ id, name, role });

// The same letters can be typed as different characters (é in one or two); NFC makes them one.
const readName = (value: unknown): string | null => plainText(value, 200)?.normalize('NFC') ?? null;

// Names are the same whatever their case, in any alphabet (the database only ignores it for A to Z).
const isSameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function requireName(value: unknown, whose: string): string {
  const name = readName(value);
  if (!name) throw badRequest(`Enter ${whose} name.`);
  if (name.length > MAX_PERSON_NAME_LENGTH)
    throw badRequest(`A name can have at most ${MAX_PERSON_NAME_LENGTH} characters.`);
  return name;
}

function requireNewPasscode(value: unknown): string {
  if (typeof value !== 'string' || value.length < MIN_PASSCODE_LENGTH)
    throw badRequest(`A passcode needs at least ${MIN_PASSCODE_LENGTH} characters.`);
  return value;
}

function requireTypedPasscode(value: unknown): string {
  // Not a guess (a passcode is never empty), so it doesn't count toward the lockout.
  if (typeof value !== 'string' || !value) throw badRequest('Enter your passcode.');
  return value;
}

export class IdentityService implements IIdentityService {
  #personStore: IPersonStore;
  #linkStore: ILinkStore;
  #linkService: ILinkService;
  #accountStore: IAccountStore;
  #alertService: IAlertService;
  #pushService: IPushService;
  #passkeyService: IPasskeyService;
  #transactionRunner: ITransactionRunner;
  #logService: ILogService;
  #config: IdentityConfig;
  #dateService: IReadonlyDateService;
  #lock: PasscodeLock;
  #lastHashing: Promise<unknown> = Promise.resolve();

  constructor({
    personStore,
    linkStore,
    linkService,
    accountStore,
    alertService,
    pushService,
    passkeyService,
    transactionRunner,
    logService,
    config,
    dateService,
  }: {
    personStore: IPersonStore;
    linkStore: ILinkStore;
    linkService: ILinkService;
    accountStore: IAccountStore;
    alertService: IAlertService;
    pushService: IPushService;
    passkeyService: IPasskeyService;
    transactionRunner: ITransactionRunner;
    logService: ILogService;
    config: IdentityConfig;
    dateService: IReadonlyDateService;
  }) {
    this.#personStore = personStore;
    this.#linkStore = linkStore;
    this.#linkService = linkService;
    this.#accountStore = accountStore;
    this.#alertService = alertService;
    this.#pushService = pushService;
    this.#dateService = dateService;
    this.#passkeyService = passkeyService;
    this.#transactionRunner = transactionRunner;
    this.#logService = logService;
    this.#config = config;
    this.#lock = createPasscodeLock({
      now: () => dateService.getNow().getTime(),
      log: (message) => logService.logWarning(message),
    });
  }

  // ---- Checking passcodes ------------------------------------------------------------

  signIn({ name, passcode, lasting = false }: PasscodeSignIn): Promise<NewSession> {
    const person =
      name === undefined || name === null ? this.#personStore.getOwner() : this.#findByName(requireName(name, 'your'));
    return this.#withPasscode(person, passcode, ({ id }) =>
      this.#passkeyService.createPasscodeSession(id, { lasting }),
    );
  }

  #findByName(name: string): PersonRow | undefined {
    const match = this.#personStore.getPeopleOwnerFirst().find((person) => isSameName(person.name, name));
    return match && this.#personStore.getPersonById(match.id);
  }

  checkOwnerPasscode(passcode: string): Promise<SignedInPerson> {
    return this.#withPasscode(this.#personStore.getOwner(), passcode, toSignedInPerson);
  }

  checkPasscode(personId: number, passcode: string): Promise<SignedInPerson> {
    return this.#withPasscode(this.#personStore.getPersonById(personId), passcode, toSignedInPerson);
  }

  /** Runs `onRight` once `passcode` is known to be this person's; throws PasscodeError otherwise. */
  async #withPasscode<T>(
    person: PersonRow | undefined,
    passcode: string,
    onRight: (person: PersonRow) => T | Promise<T>,
  ): Promise<T> {
    // All names that aren't anyone's share one count, so made-up ones can't fill the memory.
    if (!person) return this.#refuse('unknown');
    if (person.role === 'owner') {
      this.#refuseWhileLocked(person.id);
      if (!isSameSecret(passcode, this.#config.appPasscode)) return this.#refuse(person.id);
      this.#lock.clearMisses(person.id);
      return onRight(person);
    }
    return this.#oneAtATime(async () => {
      // Inside the queue, so guesses sent all at once each see the ones before them counted.
      this.#refuseWhileLocked(person.id);
      const hash = this.#personStore.getPersonById(person.id)?.passcode_hash;
      if (!hash || !(await isPasscodeOfHash(passcode, hash, this.#config.encryptionKey)))
        return this.#refuse(person.id);
      // That took a moment: they may have been removed meanwhile.
      const now = this.#personStore.getPersonById(person.id);
      if (now?.passcode_hash !== hash) throw new PasscodeError();
      this.#lock.clearMisses(person.id);
      return onRight(now);
    });
  }

  #refuseWhileLocked(key: LockoutKey): void {
    const retryAfter = this.#lock.getRetryAfter(key);
    if (retryAfter !== undefined) throw new PasscodeError({ retryAfter });
  }

  #refuse(key: LockoutKey): never {
    this.#refuseWhileLocked(key);
    this.#lock.countMiss(key);
    throw new PasscodeError();
  }

  // Hashing takes 128 MB and a third of a second, so only one runs at a time. The owner's
  // passcode isn't hashed and never waits here.
  #oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#lastHashing.then(work);
    this.#lastHashing = result.catch(() => {});
    return result;
  }

  // ---- People --------------------------------------------------------------------------

  async addMember({ name, startingPasscode, ownerName, ownerPasscode }: NewMember): Promise<Person> {
    if (this.#config.demo)
      throw new HttpError(403, 'Adding people is off in demo mode, because everyone knows its passcode.');
    // What can't be saved is refused first, so nobody types a passcode for nothing.
    const memberName = requireName(name, 'their');
    const newPasscode = requireNewPasscode(startingPasscode);
    const owner = this.#personStore.getOwner();
    const newOwnerName =
      ownerName != null || owner.name === DEFAULT_OWNER_NAME ? requireName(ownerName, 'your own') : owner.name;
    const checkNames = () => {
      if (this.#findByName(memberName)?.role === 'member') throw badRequest('Someone already has that name.');
      if (this.#findByName(newOwnerName)?.role === 'member') throw badRequest('Someone already has your name.');
      if (isSameName(memberName, newOwnerName)) throw badRequest('Pick a name different from yours.');
    };
    checkNames();
    await this.#checkOwnersConfirmation(ownerPasscode, newPasscode);
    const passcodeHash = await this.#oneAtATime(() => hashPasscode(newPasscode, this.#config.encryptionKey));
    const member = this.#transactionRunner.runInTransaction(() => {
      checkNames(); // again: hashing took a moment
      this.#personStore.setPersonName(owner.id, newOwnerName);
      return this.#personStore.insertMember({ name: memberName, passcode_hash: passcodeHash });
    });
    this.#logService.logInfo('Someone was added to the app');
    return { id: member.id, name: member.name, role: member.role, created_at: member.created_at };
  }

  // The owner's passcode, typed again, before a member gets `newPasscode`: one that isn't the owner's too.
  async #checkOwnersConfirmation(ownerPasscode: unknown, newPasscode: string): Promise<void> {
    await this.#withPasscode(this.#personStore.getOwner(), requireTypedPasscode(ownerPasscode), () => {});
    if (isSameSecret(newPasscode, this.#config.appPasscode)) throw badRequest('Pick a passcode different from yours.');
  }

  async setMemberPasscode(personId: number, { newPasscode, ownerPasscode }: NewMemberPasscode): Promise<void> {
    const person = this.#personStore.getPersonById(personId);
    if (!person) throw notFound();
    if (person.role === 'owner')
      throw badRequest('Your passcode is APP_PASSCODE in server/.env. Change it there and restart the server.');
    const passcode = requireNewPasscode(newPasscode);
    await this.#checkOwnersConfirmation(ownerPasscode, passcode);
    // Saved before the next passcode is checked, so nobody gets in with the old one after this.
    const { phones, raised } = await this.#oneAtATime(async () => {
      const passcodeHash = await hashPasscode(passcode, this.#config.encryptionKey);
      if (!this.#personStore.getPersonById(personId)) throw notFound(); // removed while that ran
      return this.#transactionRunner.runInTransaction(() => {
        this.#personStore.setMemberPasscodeHash(personId, passcodeHash);
        this.#passkeyService.endAllSignIns(personId);
        // Their phones go now, not after the last push: a lost one mustn't go on showing what comes in.
        const phones = this.#pushService.unsubscribeAllPhones(personId);
        const raised = this.#alertService.addAlerts([
          {
            key: `passcode:${personId}:${this.#dateService.getNow().getTime()}`,
            kind: 'passcode',
            title: 'Your passcode was changed',
            body: `${this.#personStore.getOwner().name} set a new one for you. You were signed out everywhere. Turn Face ID and notifications on again in Settings.`,
            person_id: personId,
          },
        ]);
        return { phones, raised };
      });
    });
    this.#lock.clearMisses(personId);
    this.#logService.logInfo("The owner set a member's passcode");
    // The last thing their phones hear. Not waited for: the passcode is set, however slow the push service is.
    void this.#pushService.sendAlertsTo(phones, raised);
  }

  removeMember(personId: number): void {
    const person = this.#personStore.getPersonById(personId);
    if (!person) throw notFound();
    if (person.role === 'owner') throw badRequest("The owner can't be removed.");
    const ended = this.#transactionRunner.runInTransaction(() => {
      const { id: ownerId } = this.#personStore.getOwner();
      const links = this.#linkService.deletePrivateAccountsOf(personId);
      this.#linkStore.reassignLinks(personId, ownerId);
      this.#accountStore.reassignAddedAccounts(personId, ownerId);
      // Their sessions, Face ID keys and phones go with the row, and their accounts become everyone's (foreign keys).
      this.#personStore.deleteMember(personId);
      return links;
    });
    this.#logService.logInfo('Someone was removed from the app');
    // Not waited for: they are gone here, however slow Plaid is.
    void this.#linkService.endConnections(ended);
  }

  async changePasscode(
    personId: number,
    token: string,
    { current, next }: { current: unknown; next: unknown },
  ): Promise<void> {
    const person = this.#personStore.getPersonById(personId);
    if (person?.role === 'owner')
      throw badRequest('Your passcode is APP_PASSCODE in server/.env. Change it there and restart the server.');
    const currentPasscode = requireTypedPasscode(current);
    const newPasscode = requireNewPasscode(next);
    await this.#withPasscode(person, currentPasscode, async () => {
      const passcodeHash = await hashPasscode(newPasscode, this.#config.encryptionKey);
      if (!this.#personStore.getPersonById(personId)) throw new PasscodeError(); // removed while that ran
      this.#transactionRunner.runInTransaction(() => {
        this.#personStore.setMemberPasscodeHash(personId, passcodeHash);
        this.#passkeyService.endOtherSessions(personId, token);
      });
    });
    this.#logService.logInfo('A member changed their passcode');
  }
}
