-- What a month-end "raise budget" made the category's usual budget, so Undo takes the raise back only
-- while that is still the budget. NULL: not a raise, or one from before this, which changed only the
-- one month after; Undo still lowers just that month.
ALTER TABLE allocations ADD COLUMN raised_to REAL;
-- The first month ('YYYY-MM') that raise changed.
ALTER TABLE allocations ADD COLUMN raised_from TEXT;
