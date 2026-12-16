-- Deleting a receipt photo can be undone for a few minutes (issue #152): a delete
-- first sets deleted_at, the photo stays out of every list and read, and Undo
-- clears it again. ReceiptService removes rows deleted more than
-- RECEIPT_UNDO_MINUTES ago. NULL: the photo is there.
ALTER TABLE receipts ADD COLUMN deleted_at TEXT;
