// The passkeys table. Statements run inside whatever transaction the caller has open.
import type { IPasskeyStore } from '../interfaces/passkey-store.ts';
import type { PasskeyRow, PasskeySummary, NewPasskey } from '../types/passkey.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

export class PasskeyStore implements IPasskeyStore {
  #all: Statement<[], PasskeyRow>;
  #summaries: Statement<[], PasskeySummary>;
  #byId: Statement<[id: string], PasskeyRow>;
  #count: Statement<[], { n: number }>;
  #insert: Statement<NewPasskey>;
  #markUsed: Statement<{ id: string; counter: number }>;
  #delete: Statement<[id: string]>;

  constructor(db: Database) {
    this.#all = db.prepare('SELECT * FROM passkeys ORDER BY created_at');
    this.#summaries = db.prepare('SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at');
    this.#byId = db.prepare('SELECT * FROM passkeys WHERE id = ?');
    this.#count = db.prepare('SELECT COUNT(*) AS n FROM passkeys');
    this.#insert = db.prepare(`INSERT INTO passkeys (id, public_key, counter, transports, name)
        VALUES (:id, :public_key, :counter, :transports, :name)
        ON CONFLICT(id) DO NOTHING`);
    this.#markUsed = db.prepare(
      "UPDATE passkeys SET counter = :counter, last_used_at = datetime('now') WHERE id = :id",
    );
    this.#delete = db.prepare('DELETE FROM passkeys WHERE id = ?');
  }

  getPasskeysOldestFirst(): PasskeyRow[] {
    return this.#all.all();
  }

  getPasskeySummariesOldestFirst(): PasskeySummary[] {
    return this.#summaries.all();
  }

  getPasskeyById(id: string): PasskeyRow | undefined {
    return this.#byId.get(id);
  }

  countPasskeys(): number {
    return this.#count.get().n;
  }

  insertPasskey(passkey: NewPasskey): void {
    this.#insert.run({
      id: passkey.id,
      public_key: passkey.public_key,
      counter: passkey.counter,
      transports: passkey.transports,
      name: passkey.name,
    });
  }

  markPasskeyUsed(id: string, counter: number): void {
    this.#markUsed.run({ id, counter });
  }

  deletePasskey(id: string): number {
    return Number(this.#delete.run(id).changes);
  }
}
