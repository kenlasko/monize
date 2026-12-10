import * as crypto from "crypto";
import type { User } from "./entities/user.entity";

/**
 * Sign-in names. A username is what the holder types to sign in; the email
 * address, when there is one, is only where outgoing email goes.
 *
 * Usernames are compared without regard to case: they are stored lower-cased
 * and `idx_users_username_lower` holds them unique on `LOWER(username)`.
 * Existing accounts were given their email address as their username, so the
 * allowed characters include everything an address uses.
 */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 255;
export const USERNAME_PATTERN = /^[A-Za-z0-9._@+-]+$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * The username an account gets when the path that creates it does not ask for
 * one (admin-created users, shared-access delegates, SSO sign-ins): its email
 * address, the same value the migration gave every existing account, or a
 * random `user-xxxxxxxx` when there is no address.
 */
export function defaultUsernameFor(email: string | null | undefined): string {
  if (email && email.trim().length > 0) return normalizeUsername(email);
  return `user-${crypto.randomBytes(4).toString("hex")}`;
}

/**
 * Whether this account signs in with its username alone. Only a local account
 * whose holder chose it: an invited account waiting to set its first password
 * also has no hash, and must not become an account anyone can open.
 */
export function isPasswordlessAccount(
  user: Pick<User, "authProvider" | "passwordless" | "passwordHash">,
): boolean {
  return (
    user.authProvider === "local" &&
    user.passwordless === true &&
    !user.passwordHash
  );
}
