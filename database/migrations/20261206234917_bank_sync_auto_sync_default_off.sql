-- A new bank connection's daily sync starts off.
--
-- bank_sync_connections.auto_sync was the one internet toggle that defaulted
-- to on. A connection created from now on starts with it off, and the user
-- turns it on on the connection's card. Existing connections keep what they
-- hold; the master internet switch (user_preferences.internet_access_enabled)
-- keeps them inert until it is turned on.
--
-- Rollout: changes only the default for new rows. Idempotent.

ALTER TABLE bank_sync_connections
  ALTER COLUMN auto_sync SET DEFAULT false;
