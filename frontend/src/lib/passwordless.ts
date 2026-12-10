import type { User } from '@/types/auth';

/**
 * Whether the account signs in with its username alone: a local account with
 * no password. The server's rule is `isPasswordlessAccount` in
 * `backend/src/users/username.util.ts`; an invited account that has not set
 * its first password cannot sign in, so it never reaches a screen that asks.
 * `hasPassword` is absent on a delegate's acting-context profile, which is
 * "unknown", so only an explicit `false` counts.
 */
export function isPasswordlessUser(
  user: Pick<User, 'authProvider' | 'hasPassword'> | null | undefined,
): boolean {
  return user?.authProvider === 'local' && user.hasPassword === false;
}
