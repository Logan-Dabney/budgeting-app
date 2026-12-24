// The people table. Statements run inside whatever transaction the caller has open.
import type { Person } from '../../../../shared/types/people.ts';
import type { IPersonStore } from '../interfaces/person-store.ts';
import type { NewMemberRow, PersonRow } from '../types/person.ts';
import { BaseStore } from './base-store.ts';

export class PersonStore extends BaseStore implements IPersonStore {
  #byId = this.db.prepare<[id: number], PersonRow>('SELECT * FROM people WHERE id = ?');
  #owner = this.db.prepare<[], PersonRow>("SELECT * FROM people WHERE role = 'owner'");
  #ownerFirst = this.db.prepare<[], Person>(
    "SELECT id, name, role, created_at FROM people ORDER BY role = 'owner' DESC, id",
  );
  #anyMember = this.db.prepare("SELECT 1 FROM people WHERE role = 'member' LIMIT 1");
  #insertMember = this.db.prepare<NewMemberRow, PersonRow>(
    "INSERT INTO people (name, role, passcode_hash) VALUES (:name, 'member', :passcode_hash) RETURNING *",
  );
  #setName = this.db.prepare<{ id: number; name: string }>('UPDATE people SET name = :name WHERE id = :id');
  #setSplitWeight = this.db.prepare<{ id: number; weight: number }>(
    'UPDATE people SET split_weight = :weight WHERE id = :id',
  );
  #setMemberPasscodeHash = this.db.prepare<{ id: number; passcodeHash: string }>(
    "UPDATE people SET passcode_hash = :passcodeHash WHERE id = :id AND role = 'member'",
  );
  #deleteMember = this.db.prepare<[id: number]>("DELETE FROM people WHERE id = ? AND role = 'member'");

  getPersonById(id: number): PersonRow | undefined {
    return this.#byId.get(id);
  }

  getOwner(): PersonRow {
    return this.#owner.getOrThrow();
  }

  getPeopleOwnerFirst(): Person[] {
    return this.#ownerFirst.all();
  }

  hasMembers(): boolean {
    return Boolean(this.#anyMember.get());
  }

  insertMember(member: NewMemberRow): PersonRow {
    return this.#insertMember.getOrThrow({ name: member.name, passcode_hash: member.passcode_hash });
  }

  setPersonName(id: number, name: string): void {
    this.#setName.run({ id, name });
  }

  setSplitWeight(id: number, weight: number): void {
    this.#setSplitWeight.run({ id, weight });
  }

  setMemberPasscodeHash(id: number, passcodeHash: string): void {
    this.#setMemberPasscodeHash.run({ id, passcodeHash });
  }

  deleteMember(id: number): void {
    this.#deleteMember.run(id);
  }
}
