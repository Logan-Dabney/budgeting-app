-- Mine, yours and ours (issue #131). Whose an account is, is a label: everyone still sees it and
-- it counts the same. Who brought it into the app is kept too, because only they will be able to
-- keep it to themselves.

-- Whose it is; NULL: everyone's ("ours"), as every account so far. Someone removed leaves theirs as ours.
ALTER TABLE accounts ADD COLUMN person_id INTEGER REFERENCES people(id) ON DELETE SET NULL;

-- Who linked the bank, and who added each account. NULL: nobody in particular (the sample data, and
-- the one connection that holds every account entered by hand). RESTRICT: whoever removes a person
-- says who gets these, so none is left without anyone by accident.
ALTER TABLE items ADD COLUMN linked_by INTEGER REFERENCES people(id) ON DELETE RESTRICT;
ALTER TABLE accounts ADD COLUMN added_by INTEGER REFERENCES people(id) ON DELETE RESTRICT;

-- It wasn't kept before, so what is already here counts as the owner's.
UPDATE items SET linked_by = (SELECT id FROM people WHERE role = 'owner') WHERE kind != 'manual';
UPDATE accounts SET added_by = (SELECT id FROM people WHERE role = 'owner');

-- An alert for one person alone; NULL: for everyone.
ALTER TABLE alerts ADD COLUMN person_id INTEGER REFERENCES people(id) ON DELETE CASCADE;
