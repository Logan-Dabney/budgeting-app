-- When each account came into the app (UTC), so net worth can say that a jump is an account you
-- added and not money you made. NULL: not known.
ALTER TABLE accounts ADD COLUMN added_at TEXT;

-- The accounts already here. A bank's came with its connection. SimpleFIN keeps the UTC day each
-- one was first seen: noon of that day, unless that is the day the connection was made. Accounts
-- entered by hand share one connection, made with the first of them, so theirs isn't known.
UPDATE accounts SET added_at = (
  SELECT CASE
    WHEN s.added_on IS NULL OR s.added_on = date(i.created_at) THEN i.created_at
    ELSE s.added_on || ' 12:00:00'
  END
  FROM items i LEFT JOIN simplefin_accounts s ON s.account_id = accounts.account_id
  WHERE i.item_id = accounts.item_id AND i.kind != 'manual'
);
