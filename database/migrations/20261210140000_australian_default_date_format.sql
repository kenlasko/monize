-- Dates default to the Australian arrangement (31/12/2024). Users on the
-- 'browser' sentinel followed the device locale, which is US on many setups,
-- so they move to DD/MM/YYYY; an explicit choice of any other format is kept.
ALTER TABLE user_preferences ALTER COLUMN date_format SET DEFAULT 'DD/MM/YYYY';
UPDATE user_preferences SET date_format = 'DD/MM/YYYY' WHERE date_format = 'browser';
