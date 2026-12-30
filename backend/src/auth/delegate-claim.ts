import * as bcrypt from "bcryptjs";
import { EntityManager } from "typeorm";
import { User } from "../users/entities/user.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  NO_PENDING_EMAIL_CHANGE,
  revokeStandingCredentials,
} from "./credential-revocation";
import { tokenHashesEqual } from "./crypto.util";
import { recordFailedLogin } from "./login-lockout";
import { isTwoFactorActive } from "./two-factor-state";

/** What a registrant offers as proof that they hold a delegate's password. */
export interface DelegateClaimProof {
  /** The new account's password, which may be the delegate password itself. */
  password: string;
  /** The delegate password typed into the dedicated prompt, if any. */
  currentPassword?: string | null;
}

/**
 * Whether `proof` opens `passwordHash`: either the new-account password is
 * the delegate password (the front end then skips the second prompt), or the
 * dedicated `currentPassword` is.
 */
export async function provesDelegatePassword(
  proof: DelegateClaimProof,
  passwordHash: string,
): Promise<boolean> {
  if (await bcrypt.compare(proof.password, passwordHash)) return true;
  const supplied = (proof.currentPassword ?? "").trim();
  return supplied.length > 0 && bcrypt.compare(supplied, passwordHash);
}

export type DelegateClaimOutcome =
  | { kind: "claimed"; user: User }
  | { kind: "notClaimable" }
  | { kind: "locked" }
  | { kind: "wrongPassword" }
  | { kind: "twoFactorActive" };

export interface DelegateClaimWrite {
  userId: string;
  /** The address the registrant claimed the row by. */
  email: string;
  /** The hash `proof` was verified against before this transaction. */
  verifiedHash: string;
  proof: DelegateClaimProof;
  /** The claimant's new password, already hashed outside the lock. */
  newPasswordHash: string;
  firstName?: string;
  lastName?: string;
  /** "A login that only exists to be delegated to", asked on `manager`. */
  isPureDelegate: (userId: string) => Promise<boolean>;
}

/**
 * The write half of a /register claim of a delegate-only login, on `manager`
 * (INV-DELEGATION-001, INV-AUTH-002).
 *
 * The claim proved the temporary password against a row it read unlocked,
 * which an owner's reset can rotate before the claim writes. So the write
 * locks the login `FOR NO KEY UPDATE` -- which conflicts with the reset's
 * UPDATE of the row, so a reset either committed before this read or waits
 * for the claim's commit -- and decides again from the locked row:
 * still claimable, not locked out, and the proof still opens the stored hash.
 * When the hash is the one already verified the bcrypt is not repeated; when
 * it changed, the proof is checked against the new one, and the old temporary
 * password fails it. NO KEY, not `FOR UPDATE`: a refresh-token insert's
 * `FOR KEY SHARE` on the login does not wait on it. After the login the claim
 * writes only that login's access tokens and trusted devices, in the order a
 * reset does, and it reads the delegations unlocked, so it cannot close a cycle
 * with a reset (which, where it locks, takes the delegation before the login)
 * or a link (`createDelegate`, the login only).
 *
 * The owner knew the old password, so what was issued on it ends in this same
 * transaction (`revokeStandingCredentials`, INV-AUTH-005). The caller ends the
 * refresh sessions and OAuth grants after the commit.
 *
 * The write is `update` of the columns a claim owns (CONC-008), never `save`
 * of the snapshot read before the lock, which would write the reset's hash
 * back over. A refusal whose point is a write -- the failed attempt the old
 * password counts as -- is made here and returned, not thrown, so the caller
 * throws after the commit and the count stands.
 */
export async function commitDelegateClaim(
  manager: EntityManager,
  claim: DelegateClaimWrite,
): Promise<DelegateClaimOutcome> {
  const users = manager.getRepository(User);
  const user = await users.findOne({
    where: { id: claim.userId },
    lock: { mode: "for_no_key_update" },
  });
  if (
    !user ||
    !user.passwordHash ||
    user.email !== claim.email ||
    user.authProvider !== "local" ||
    !(await claim.isPureDelegate(user.id))
  ) {
    return { kind: "notClaimable" };
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return { kind: "locked" };
  }
  if (
    !tokenHashesEqual(user.passwordHash, claim.verifiedHash) &&
    !(await provesDelegatePassword(claim.proof, user.passwordHash))
  ) {
    await recordFailedLogin(manager, user.id);
    return { kind: "wrongPassword" };
  }
  // A second factor is not proven by the password alone; claiming would
  // issue tokens without it, so a 2FA delegate signs in instead.
  const preferences = await manager
    .getRepository(UserPreference)
    .findOne({ where: { userId: user.id } });
  if (isTwoFactorActive(preferences, user)) {
    return { kind: "twoFactorActive" };
  }

  const columns: Partial<User> = {
    passwordHash: claim.newPasswordHash,
    mustChangePassword: false,
    resetToken: null,
    resetTokenExpiry: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    // The row was provisioned by an account owner for this email and the
    // claimant proved they hold the password the owner gave them, so the
    // address is already trusted: no email-verification step.
    emailVerified: true,
    // Promote out of the owner-managed delegate state: the user claims the
    // row as their own account from here on, shows up in admin User
    // Management and sees a "self" context in the delegate banner.
    isDelegateOnly: false,
    ...(claim.firstName ? { firstName: claim.firstName } : {}),
    ...(claim.lastName ? { lastName: claim.lastName } : {}),
  };
  await users.update({ id: user.id }, columns);
  await revokeStandingCredentials(manager, user.id);
  Object.assign(user, columns, NO_PENDING_EMAIL_CHANGE);
  return { kind: "claimed", user };
}
