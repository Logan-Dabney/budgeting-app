// The people table. Statements run inside whatever transaction the caller has open.
import type { IReadonlyPersonStore } from '../interfaces/person-store.ts';
import type { PersonRow } from '../types/person.ts';
import { BaseStore } from './base-store.ts';

export class PersonStore extends BaseStore implements IReadonlyPersonStore {
  #byId = this.db.prepare<[id: number], PersonRow>('SELECT * FROM people WHERE id = ?');
  #owner = this.db.prepare<[], PersonRow>("SELECT * FROM people WHERE role = 'owner'");

  getPersonById(id: number): PersonRow | undefined {
    return this.#byId.get(id);
  }

  getOwner(): PersonRow {
    return this.#owner.getOrThrow();
  }
}
