-- Sign in with a username, and let an account choose to have no password.
--
-- users.username is the sign-in name. Every existing account keeps signing in
-- with what it typed before: the backfill copies its email address into it.
-- An account with no email (an SSO sign-in that came without one) gets
-- "user-" plus the first eight characters of its id. Usernames are unique
-- without regard to case (the application stores them lower-cased).
--
-- users.email stays the address outgoing email goes to, and stays optional.
--
-- users.passwordless records that the holder chose to sign in without a
-- password. It is the only state in which a local account with no
-- password_hash may sign in; an invited account waiting to set its password
-- also has no hash, and stays unable to sign in.
--
-- Expand-only: the column is left nullable so the previous release, which does
-- not write it, keeps working against the new schema.

ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(255);

UPDATE users
   SET username = COALESCE(LOWER(TRIM(email)), 'user-' || LEFT(id::text, 8))
 WHERE username IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

ALTER TABLE users ADD COLUMN IF NOT EXISTS passwordless BOOLEAN NOT NULL DEFAULT false;
