-- Demo connections (ids starting with "demo-") made by `npm run demo` or DEMO_MODE
-- before this update hold an encrypted made-up token. Syncing now skips only
-- connections with no token, so blank theirs: they were never at Plaid, and
-- with a token left they would be sent to Plaid on every sync.
-- substr, not LIKE, so only the literal prefix "demo-" matches.
UPDATE items SET access_token_enc = '' WHERE substr(item_id, 1, 5) = 'demo-';
