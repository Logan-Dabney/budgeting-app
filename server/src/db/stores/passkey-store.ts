// The passkeys table. Statements run inside whatever transaction the caller has open.
import type { IPasskeyStore } from '../interfaces/passkey-store.ts';
import type { PasskeyRow, PasskeySummary, NewPasskey } from '../types/passkey.ts';
import { BaseStore } from './base-store.ts';

export class PasskeyStore extends BaseStore implements IPasskeyStore {
  #all = this.db.prepare<[], PasskeyRow>('SELECT * FROM passkeys ORDER BY created_at');
  #summaries = this.db.prepare<[personId: number], PasskeySummary>(
    'SELECT id, name, created_at, last_used_at FROM passkeys WHERE person_id = ? ORDER BY created_at',
  );
  #byId = this.db.prepare<[id: string], PasskeyRow>('SELECT * FROM passkeys WHERE id = ?');
  #count = this.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM passkeys');
  #insert = this.db.prepare<NewPasskey>(`INSERT INTO passkeys (id, person_id, public_key, counter, transports, name)
        VALUES (:id, :person_id, :public_key, :counter, :transports, :name)
        ON CONFLICT(id) DO NOTHING`);
  #markUsed = this.db.prepare<{ id: string; counter: number }>(
    "UPDATE passkeys SET counter = :counter, last_used_at = datetime('now') WHERE id = :id",
  );
  #delete = this.db.prepare<{ id: string; personId: number }>(
    'DELETE FROM passkeys WHERE id = :id AND person_id = :personId',
  );
  #deleteOfPerson = this.db.prepare<[personId: number]>('DELETE FROM passkeys WHERE person_id = ?');

  getPasskeysOldestFirst(): PasskeyRow[] {
    return this.#all.all();
  }

  getPasskeySummariesOldestFirst(personId: number): PasskeySummary[] {
    return this.#summaries.all(personId);
  }

  getPasskeyById(id: string): PasskeyRow | undefined {
    return this.#byId.get(id);
  }

  countPasskeys(): number {
    return this.#count.getOrThrow().n;
  }

  insertPasskey(passkey: NewPasskey): void {
    this.#insert.run({
      id: passkey.id,
      person_id: passkey.person_id,
      public_key: passkey.public_key,
      counter: passkey.counter,
      transports: passkey.transports,
      name: passkey.name,
    });
  }

  markPasskeyUsed(id: string, counter: number): void {
    this.#markUsed.run({ id, counter });
  }

  deletePasskey(id: string, personId: number): number {
    return Number(this.#delete.run({ id, personId }).changes);
  }

  deletePasskeysOf(personId: number): void {
    this.#deleteOfPerson.run(personId);
  }
}
