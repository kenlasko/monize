import type { User } from "../users/entities/user.entity";
import { passwordChangeDue } from "./oidc/oidc-password-login";

/** What `toAuthState` reads; `passwordHash` is used there and goes no further. */
export const AUTH_STATE_COLUMNS = [
  "id",
  "isActive",
  "mustChangePassword",
  "role",
  "authProvider",
  "passwordHash",
] as const satisfies readonly (keyof User)[];

export type UserAuthStateRow = Pick<
  User,
  "id" | "isActive" | "mustChangePassword" | "role"
>;

/**
 * The account state every credential is checked against. `mustChangePassword`
 * is whether a change is due (`passwordChangeDue`), not the stored flag.
 */
export function toAuthState(
  user: Pick<User, (typeof AUTH_STATE_COLUMNS)[number]>,
  passwordLoginAllowed: boolean,
): UserAuthStateRow {
  return {
    id: user.id,
    isActive: user.isActive,
    role: user.role,
    mustChangePassword: passwordChangeDue(user, passwordLoginAllowed),
  };
}

export interface UserAuthState {
  isActive: boolean;
  mustChangePassword: boolean;
}

export type AuthDenialReason =
  "not_found" | "inactive" | "must_change_password";

export interface CheckUserAuthStateOptions {
  enforceMustChangePassword: boolean;
}

export function checkUserAuthState(
  user: UserAuthState | null | undefined,
  options: CheckUserAuthStateOptions,
): AuthDenialReason | null {
  if (!user) return "not_found";
  if (!user.isActive) return "inactive";
  if (options.enforceMustChangePassword && user.mustChangePassword) {
    return "must_change_password";
  }
  return null;
}
