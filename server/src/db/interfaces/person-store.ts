// The people table: who may use the app, the owner first of all (made by the migration).
import type { PersonRow } from '../types/person.ts';

export interface IReadonlyPersonStore {
  getPersonById(id: number): PersonRow | undefined;
  /** The one who runs the server. There is always exactly one. */
  getOwner(): PersonRow;
}
