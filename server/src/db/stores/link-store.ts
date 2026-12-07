// The items table. Statements run inside whatever transaction the caller has open.
// Tokens are saved and returned as given: already encrypted (see interfaces/link-store.ts).
import type { DatabaseSync } from 'node:sqlite';
import type { ILinkStore } from '../interfaces/link-store.ts';
import type { LinkRow, LinkSummary, NewLink } from '../types/link.ts';
import { Statement } from '../statement.ts';

export class LinkStore implements ILinkStore {
  #byId: Statement<[itemId: string], LinkRow>;
  #any: Statement;
  #withIdPrefix: Statement<{ prefix: string }>;
  #plaidOldestFirst: Statement<[], LinkSummary>;
  #syncable: Statement<[], LinkRow>;
  #upsert: Statement<NewLink>;
  #insertManual: Statement<[itemId: string]>;
  #setCursor: Statement<{ item_id: string; cursor: string | null }>;
  #markSynced: Statement<[itemId: string]>;
  #setError: Statement<{ item_id: string; message: string }>;
  #delete: Statement<[itemId: string]>;
  #deleteByIdPrefix: Statement<{ prefix: string }>;

  constructor(db: DatabaseSync) {
    this.#byId = new Statement(db, 'SELECT * FROM items WHERE item_id = ?');
    this.#any = new Statement(db, 'SELECT 1 FROM items LIMIT 1');
    // substr, not LIKE: a prefix holding % or _ must match only itself.
    this.#withIdPrefix = new Statement(
      db,
      'SELECT 1 FROM items WHERE substr(item_id, 1, length(:prefix)) = :prefix LIMIT 1',
    );
    this.#plaidOldestFirst = new Statement(
      db,
      `
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at FROM items
      WHERE kind != 'manual' ORDER BY created_at`,
    );
    this.#syncable = new Statement(db, "SELECT * FROM items WHERE kind != 'manual' AND access_token_enc != ''");
    this.#upsert = new Statement(
      db,
      `
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind)
      VALUES (:item_id, :access_token_enc, :institution_id, :institution_name, :kind)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc`,
    );
    this.#insertManual = new Statement(
      db,
      `INSERT OR IGNORE INTO items (item_id, access_token_enc, institution_name, kind)
      VALUES (?, '', 'Added by you', 'manual')`,
    );
    this.#setCursor = new Statement(
      db,
      "UPDATE items SET cursor = :cursor, last_synced_at = datetime('now'), last_error = NULL WHERE item_id = :item_id",
    );
    this.#markSynced = new Statement(
      db,
      "UPDATE items SET last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?",
    );
    this.#setError = new Statement(db, 'UPDATE items SET last_error = :message WHERE item_id = :item_id');
    this.#delete = new Statement(db, 'DELETE FROM items WHERE item_id = ?');
    this.#deleteByIdPrefix = new Statement(db, 'DELETE FROM items WHERE substr(item_id, 1, length(:prefix)) = :prefix');
  }

  getLinkById(itemId: string): LinkRow | undefined {
    return this.#byId.get(itemId);
  }

  hasAnyLink(): boolean {
    return Boolean(this.#any.get());
  }

  hasLinkWithIdPrefix(prefix: string): boolean {
    return Boolean(this.#withIdPrefix.get({ prefix }));
  }

  getPlaidLinksOldestFirst(): LinkSummary[] {
    return this.#plaidOldestFirst.all();
  }

  getSyncableLinks(): LinkRow[] {
    return this.#syncable.all();
  }

  upsertLink(link: NewLink): void {
    this.#upsert.run({
      item_id: link.item_id,
      access_token_enc: link.access_token_enc,
      institution_id: link.institution_id,
      institution_name: link.institution_name,
      kind: link.kind,
    });
  }

  insertManualLinkIfMissing(itemId: string): void {
    this.#insertManual.run(itemId);
  }

  setLinkCursor(itemId: string, cursor: string | null): void {
    this.#setCursor.run({ item_id: itemId, cursor });
  }

  markLinkSynced(itemId: string): void {
    this.#markSynced.run(itemId);
  }

  setLinkError(itemId: string, message: string): void {
    this.#setError.run({ item_id: itemId, message });
  }

  deleteLink(itemId: string): void {
    this.#delete.run(itemId);
  }

  deleteLinksByIdPrefix(prefix: string): number {
    if (!prefix) throw new Error('deleteLinksByIdPrefix needs a prefix');
    return Number(this.#deleteByIdPrefix.run({ prefix }).changes);
  }
}
