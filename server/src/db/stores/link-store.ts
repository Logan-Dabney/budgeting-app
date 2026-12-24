// The items table. Statements run inside whatever transaction the caller has open.
// Tokens are saved and returned as given: already encrypted (see interfaces/link-store.ts).
import type { ILinkStore } from '../interfaces/link-store.ts';
import type { LinkProvider, LinkRow, LinkSummary, NewLink } from '../types/link.ts';
import { BaseStore } from './base-store.ts';

export class LinkStore extends BaseStore implements ILinkStore {
  #byId = this.db.prepare<[itemId: string], LinkRow>('SELECT * FROM items WHERE item_id = ?');
  #any = this.db.prepare('SELECT 1 FROM items LIMIT 1');
  // substr, not LIKE: a prefix holding % or _ must match only itself.
  #withIdPrefix = this.db.prepare<{ prefix: string }>(
    'SELECT 1 FROM items WHERE substr(item_id, 1, length(:prefix)) = :prefix LIMIT 1',
  );
  #linkedOldestFirst = this.db.prepare<[], LinkSummary>(`
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at, provider FROM items
      WHERE kind != 'manual' ORDER BY created_at`);
  #syncable = this.db.prepare<{ provider: LinkProvider | null }, LinkRow>(`
      SELECT * FROM items WHERE kind != 'manual' AND access_token_enc != ''
        AND (:provider IS NULL OR provider = :provider)`);
  #upsert = this.db.prepare<Required<NewLink>>(`
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind, provider, linked_by)
      VALUES (:item_id, :access_token_enc, :institution_id, :institution_name, :kind, :provider, :linked_by)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc, last_error = NULL`);
  #insertManual = this.db.prepare<
    [itemId: string]
  >(`INSERT OR IGNORE INTO items (item_id, access_token_enc, institution_name, kind)
      VALUES (?, '', 'Added by you', 'manual')`);
  #setCursor = this.db.prepare<{ item_id: string; cursor: string | null }>(
    "UPDATE items SET cursor = :cursor, last_synced_at = datetime('now'), last_error = NULL WHERE item_id = :item_id",
  );
  #markSynced = this.db.prepare<[itemId: string]>(
    "UPDATE items SET last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?",
  );
  #setError = this.db.prepare<{ item_id: string; message: string }>(
    'UPDATE items SET last_error = :message WHERE item_id = :item_id',
  );
  #reassign = this.db.prepare<{ from: number; to: number }>('UPDATE items SET linked_by = :to WHERE linked_by = :from');
  #delete = this.db.prepare<[itemId: string]>('DELETE FROM items WHERE item_id = ?');
  #deleteByIdPrefix = this.db.prepare<{ prefix: string }>(
    'DELETE FROM items WHERE substr(item_id, 1, length(:prefix)) = :prefix',
  );

  getLinkById(itemId: string): LinkRow | undefined {
    return this.#byId.get(itemId);
  }

  hasAnyLink(): boolean {
    return Boolean(this.#any.get());
  }

  hasLinkWithIdPrefix(prefix: string): boolean {
    return Boolean(this.#withIdPrefix.get({ prefix }));
  }

  getBankLinksOldestFirst(): LinkSummary[] {
    return this.#linkedOldestFirst.all();
  }

  getSyncableLinks(provider?: LinkProvider): LinkRow[] {
    return this.#syncable.all({ provider: provider ?? null });
  }

  upsertLink(link: NewLink): void {
    this.#upsert.run({
      item_id: link.item_id,
      access_token_enc: link.access_token_enc,
      institution_id: link.institution_id,
      institution_name: link.institution_name,
      kind: link.kind,
      provider: link.provider ?? 'plaid',
      linked_by: link.linked_by,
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

  reassignLinks(from: number, to: number): void {
    this.#reassign.run({ from, to });
  }

  deleteLink(itemId: string): void {
    this.#delete.run(itemId);
  }

  deleteLinksByIdPrefix(prefix: string): number {
    if (!prefix) throw new Error('deleteLinksByIdPrefix needs a prefix');
    return Number(this.#deleteByIdPrefix.run({ prefix }).changes);
  }
}
