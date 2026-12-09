-- Your own details on a transaction (issue #133). A bank sync never writes them,
-- and they follow a pending charge to its posted transaction.

-- Hidden ("don't count this") for duplicates, charges refunded in full and anything
-- else that shouldn't touch the budget. On the row, since every read that counts
-- money filters on it.
ALTER TABLE transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

-- Your note and the name you chose over the bank's. Only Activity and Ask's search
-- read them, and most transactions have neither, so a row exists only once you set
-- one. Kept by TransactionStore with the transaction it belongs to.
CREATE TABLE transaction_notes (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  note TEXT,
  display_name TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
