-- Your own details on a transaction (issue #133): a note, a name you choose over
-- the bank's, and hidden ("don't count this") for duplicates, charges refunded in
-- full and anything else that shouldn't touch the budget. A bank sync never
-- writes these; they follow a pending charge to its posted transaction.
ALTER TABLE transactions ADD COLUMN note TEXT;
ALTER TABLE transactions ADD COLUMN display_name TEXT;
ALTER TABLE transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
