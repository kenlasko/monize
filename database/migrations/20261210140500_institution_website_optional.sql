-- Make institutions.website optional.
--
-- A financial institution can now be created without a website (the brand icon
-- is then simply not looked up). Relaxing NOT NULL is an expand-only change:
-- the previous release always writes a value and keeps working against it.

ALTER TABLE institutions ALTER COLUMN website DROP NOT NULL;
