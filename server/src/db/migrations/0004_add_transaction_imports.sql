-- Importing transactions from bank files (issue #139). Adds two empty columns and
-- changes no existing row.

-- Where an imported transaction came from: 'csv' or 'ofx' (OFX and QFX files).
-- NULL for one a bank sync brought in, which is every transaction before this.
ALTER TABLE transactions ADD COLUMN import_source TEXT;

-- How this account's CSV files lay out their columns (JSON), saved after an import
-- so the next file from the same bank needs no setup.
ALTER TABLE accounts ADD COLUMN import_column_map TEXT;
