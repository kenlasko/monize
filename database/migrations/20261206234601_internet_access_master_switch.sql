-- A master switch for everything that reaches the internet, off by default.
--
-- user_preferences.internet_access_enabled: while false, every internet
-- toggle of this user reads as off whatever it stores -- online price and
-- exchange rate lookups (allow_external_lookups), the payee contact lookup,
-- the automatic bank sync, the receipt mailbox poll, the daily AI insights
-- and the AI wording of the dashboard trivia. Turning it on restores each
-- toggle's own value. False for existing users too.
--
-- Rollout: a pod of the previous release ignores the column. Idempotent.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS internet_access_enabled BOOLEAN NOT NULL DEFAULT false;
