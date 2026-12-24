// The items table. Statements run inside whatever transaction the caller has open.
// Tokens are saved and returned as given: already encrypted (see interfaces/link-store.ts).
import type { ILinkStore } from '../interfaces/link-store.ts';
import type { LinkProvider, LinkRow, LinkSummary, NewLink } from '../types/link.ts';
import { IS_PRIVATE_LINK, SEES_LINK } from '../privacy-sql.ts';
import { BaseStore } from './base-store.ts';

export class LinkStore extends BaseStore implements ILinkStore {
  #byId = this.db.prepare<[itemId: string], LinkRow>('SELECT * FROM items WHERE item_id = ?');
  #any = this.db.prepare('SELECT 1 FROM items LIMIT 1');
  // substr, not LIKE: a prefix holding % or _ must match only itself.
  #withIdPrefix = this.db.prepare<{ prefix: string }>(
    'SELECT 1 FROM items WHERE substr(item_id, 1, length(:prefix)) = :prefix LIMIT 1',
  );
  #linkedOldestFirst = this.db.prepare<{ viewerId: number }, LinkSummary>(`
      SELECT i.item_id, i.institution_name, i.kind, i.last_synced_at, i.last_error, i.created_at, i.provider, i.linked_by
      FROM items i WHERE i.kind != 'manual' AND ${SEES_LINK} ORDER BY i.created_at`);
  #isPrivate = this.db.prepare<[itemId: string]>(`SELECT 1 FROM items i WHERE i.item_id = ? AND ${IS_PRIVATE_LINK}`);
  #syncable = this.db.prepare<{ provider: LinkProvider | null }, LinkRow>(`
      SELECT * FROM items WHERE kind != 'manual' AND access_token_enc != ''
        AND (:provider IS NULL OR provider = :provider)`);
  #upsert = this.db.prepare<Required<NewLink>>(`
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind, provider, linked_by,
        new_accounts_private)
      VALUES (:item_id, :access_token_enc, :institution_id, :institution_name, :kind, :provider, :linked_by,
        :new_accounts_private)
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
  // As its accounts now are, when they all are the same; with some of each it stays as it was.
  #setNewPrivate = this.db.prepare<[itemId: string]>(`
      UPDATE items SET new_accounts_private = (SELECT MIN(private_from IS NOT NULL) FROM accounts a WHERE a.item_id = items.item_id)
      WHERE item_id = ? AND linked_by IS NOT NULL AND kind != 'manual'
        AND (SELECT COUNT(DISTINCT private_from IS NOT NULL) FROM accounts a WHERE a.item_id = items.item_id) = 1`);
  #reassign = this.db.prepare<{ from: number; to: number }>(
    'UPDATE items SET linked_by = :to, new_accounts_private = 0 WHERE linked_by = :from',
  );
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

  getBankLinksOldestFirst(viewerId: number): LinkSummary[] {
    return this.#linkedOldestFirst.all({ viewerId });
  }

  isPrivateLink(itemId: string): boolean {
    return Boolean(this.#isPrivate.get(itemId));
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
      new_accounts_private: link.new_accounts_private ?? 0,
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

  matchNewAccountsToOld(itemId: string): void {
    this.#setNewPrivate.run(itemId);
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
