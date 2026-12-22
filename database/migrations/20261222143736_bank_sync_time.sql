-- Preference: the time of day the daily bank sync runs, in the owner's own
-- time zone (issue #3207, docs/specs/bank-sync.md section 8).
--
-- NULL (every existing user) keeps the built-in time, 05:17 UTC. The CHECK
-- keeps a value the schedule cannot read out of the table, a restored backup's
-- included: the daily job reads every user's row.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS bank_sync_time VARCHAR(5);

ALTER TABLE user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_bank_sync_time_check;
ALTER TABLE user_preferences
  ADD CONSTRAINT user_preferences_bank_sync_time_check
  CHECK (bank_sync_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
