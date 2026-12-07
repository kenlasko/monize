import * as bcrypt from "bcryptjs";
import { randomBytes } from "crypto";

/**
 * The bcrypt cost a local password is hashed at (registration, reset, a
 * delegate claim). The decoy below is hashed at the same cost, so a sign-in
 * with no account to check costs what a wrong password on a new one does.
 */
export const PASSWORD_HASH_ROUNDS = 12;

let pendingDecoy: Promise<string> | null = null;

/**
 * A hash of a random secret nobody holds, made once per process. A comparison
 * against it is the work a real check would do and can never succeed.
 */
export function decoyPasswordHash(): Promise<string> {
  if (!pendingDecoy) {
    pendingDecoy = bcrypt.hash(
      randomBytes(32).toString("hex"),
      PASSWORD_HASH_ROUNDS,
    );
    // A failed hash must not pin every later decoy check to the rejection.
    // The memo cannot have been replaced before this runs: a new one is made
    // only once it is empty, so clearing it needs no identity check.
    pendingDecoy.catch(() => {
      pendingDecoy = null;
    });
  }
  return pendingDecoy;
}

/**
 * Whether `password` opens `passwordHash`, spending one bcrypt comparison
 * whatever the account state (issue #2885). With no hash (no account, or an
 * SSO-only one) the comparison runs against the decoy and the answer is
 * `false`, so a rejected sign-in takes as long whether or not the address
 * belongs to an account. A caller refusing an account for another reason
 * (SSO-only password login, a lockout) calls this with the account's own hash
 * and discards the answer, which is the comparison a wrong password costs.
 */
export async function verifyPassword(
  password: string,
  passwordHash: string | null | undefined,
): Promise<boolean> {
  if (!passwordHash) {
    await bcrypt.compare(password, await decoyPasswordHash());
    return false;
  }
  return bcrypt.compare(password, passwordHash);
}
