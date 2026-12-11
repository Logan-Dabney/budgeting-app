-- Fund-only auto-rules (issue #153): a rule may name only a sinking fund, with no
-- category, and then it leaves the category of what it catches alone. So a rule's
-- category_id may now be NULL. Changing a column needs the table rebuilt; every
-- existing rule is copied as it is.
CREATE TABLE rules_new (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL,
  -- NULL: a fund-only rule, which sets the fund and leaves the category alone.
  category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  starts_on TEXT,
  min_amount REAL,
  max_amount REAL,
  fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL,
  -- A rule with neither would do nothing. Deleting a fund deletes its fund-only rules
  -- first (FundService.deleteFund); any other delete that would leave one is refused.
  CHECK (category_id IS NOT NULL OR fund_id IS NOT NULL)
);
INSERT INTO rules_new (id, pattern, category_id, created_at, starts_on, min_amount, max_amount, fund_id)
  SELECT id, pattern, category_id, created_at, starts_on, min_amount, max_amount, fund_id FROM rules;
DROP TABLE rules;
ALTER TABLE rules_new RENAME TO rules;
