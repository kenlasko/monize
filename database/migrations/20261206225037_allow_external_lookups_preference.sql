-- Internet lookups become opt-in.
--
-- user_preferences.allow_external_lookups says whether the server may go to
-- the internet for a value on this user's behalf: security quotes and price
-- history, exchange rates, bond and benchmark series, news thumbnails and
-- favicons. False by default, existing users included: until a user turns it
-- on in Settings the app works from the prices and rates entered by hand.
-- The gate is ExternalLookupPolicy (backend/src/provider-health/).
--
-- Rollout: a pod of the previous release ignores the column and keeps
-- fetching until it is replaced. Idempotent.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS allow_external_lookups BOOLEAN NOT NULL DEFAULT false;
