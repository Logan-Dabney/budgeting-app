-- Checking the categories the app picks: the category a transaction had when you said it was right.
-- It is checked while this is still its category, so one the app moves later is to check again.
-- NULL: not checked. A deleted category leaves nothing behind.
ALTER TABLE transactions ADD COLUMN checked_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;

-- What is already here counts as checked, so the list starts empty. A pending charge waits until it posts.
UPDATE transactions SET checked_category_id = category_id WHERE pending = 0;
