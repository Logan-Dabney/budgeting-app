// The passkeys table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IPasskeyStore } from '../interfaces/passkey-store.ts';
import type { PasskeyRow, PasskeySummary, NewPasskey } from '../types/passkey.ts';
import { row, rows } from '../rows.ts';

export class PasskeyStore implements IPasskeyStore {
  #all: StatementSync;
  #summaries: StatementSync;
  #byId: StatementSync;
  #count: StatementSync;
  #insert: StatementSync;
  #markUsed: StatementSync;
  #delete: StatementSync;

  constructor(db: DatabaseSync) {
    this.#all = db.prepare('SELECT * FROM passkeys ORDER BY created_at');
    this.#summaries = db.prepare('SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at');
    this.#byId = db.prepare('SELECT * FROM passkeys WHERE id = ?');
    this.#count = db.prepare('SELECT COUNT(*) AS n FROM passkeys');
    this.#insert = db.prepare(
      `INSERT INTO passkeys (id, public_key, counter, transports, name)
        VALUES (:id, :public_key, :counter, :transports, :name)
        ON CONFLICT(id) DO NOTHING`,
    );
    this.#markUsed = db.prepare(
      "UPDATE passkeys SET counter = :counter, last_used_at = datetime('now') WHERE id = :id",
    );
    this.#delete = db.prepare('DELETE FROM passkeys WHERE id = ?');
  }

  getPasskeysOldestFirst(): PasskeyRow[] {
    return rows<PasskeyRow>(this.#all.all());
  }

  getPasskeySummariesOldestFirst(): PasskeySummary[] {
    return rows<PasskeySummary>(this.#summaries.all());
  }

  getPasskeyById(id: string): PasskeyRow | undefined {
    return row<PasskeyRow>(this.#byId.get(id));
  }

  countPasskeys(): number {
    return this.#count.get().n as number;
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
