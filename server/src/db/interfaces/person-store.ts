// The people table: who may use the app, the owner first of all (made by the migration).
import type { Person } from '../../../../shared/types/people.ts';
import type { NewMemberRow, PersonRow } from '../types/person.ts';

export interface IReadonlyPersonStore {
  getPersonById(id: number): PersonRow | undefined;
  /** Ignoring case, as names are unique. */
  getPersonByName(name: string): PersonRow | undefined;
  /** Everyone, without their passcode hashes: the owner, then the members as they were added. */
  getPeopleOwnerFirst(): Person[];
  hasMembers(): boolean;
  /** The one who runs the server. There is always exactly one. */
  getOwner(): PersonRow;
}

export interface IPersonStore extends IReadonlyPersonStore {
  insertMember(member: NewMemberRow): PersonRow;
  setPersonName(id: number, name: string): void;
  /** Never touches the owner, whose passcode is APP_PASSCODE. */
  setMemberPasscodeHash(id: number, passcodeHash: string): void;
  /** Their sessions, Face ID keys and push subscriptions go too. Never deletes the owner. */
  deleteMember(id: number): void;
}
