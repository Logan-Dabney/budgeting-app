-- Budget rollover per category (issue #134): money a category doesn't spend carries into
-- next month's budget, and overspending comes out of it.
--
-- The month ('YYYY-MM') rollover was turned on, or NULL when it's off. The carry is
-- worked out from this month on (never stored), so turning it on doesn't pull in years
-- of history, and editing an old transaction fixes every later month.
ALTER TABLE categories ADD COLUMN rollover_since TEXT;
