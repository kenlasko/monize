import { createHash } from "node:crypto";
import type { KmyTransaction } from "../model/kmy-raw";
import type { Rational } from "../model/kmy-rational";

/**
 * The source hash of a KMyMoney transaction (sync spec 4.4): SHA-256 of a
 * canonical form of the raw transaction, after `applyKmyFileFixes` and
 * `applyKmyNameFixes`, so that what is hashed is what is mapped.
 *
 * The canonical form is frozen per version. A release that changes it adds a
 * version and keeps this one, so stored version 1 hashes stay comparable; a
 * version this file cannot compute returns null, which the classifier reads as
 * "changed" (sync spec 4.4, section 10).
 */

/** The canonical form this release writes. */
export const KMY_SYNC_HASH_VERSION = 1;

/** A rational as its canonical `num/den` text (the type keeps it reduced). */
function rationalText(value: Rational): string {
  return `${value.num.toString()}/${value.den.toString()}`;
}

/**
 * Version 1: UTF-8 JSON of `[postDate, memo, commodity, [split...]]`, each
 * split `[account, payee, value, shares, price, action, reconcileFlag,
 * reconcileDate, memo, number, sortedTagIds]`, splits in document order, absent
 * values as null. `entrydate`, `bankid`, cost centers, KVPs and split ids are
 * not hashed.
 */
function canonicalV1(transaction: KmyTransaction): string {
  return JSON.stringify([
    transaction.postDate ?? null,
    transaction.memo,
    transaction.commodity ?? null,
    transaction.splits.map((split) => [
      split.account,
      split.payee ?? null,
      rationalText(split.value),
      rationalText(split.shares),
      rationalText(split.price),
      split.action,
      split.reconcileFlag,
      split.reconcileDate ?? null,
      split.memo,
      split.number,
      [...split.tags].sort(),
    ]),
  ]);
}

/** Every canonical form this release can compute, by version. */
const CANONICAL_FORMS: ReadonlyMap<
  number,
  (transaction: KmyTransaction) => string
> = new Map([[1, canonicalV1]]);

/**
 * The hex SHA-256 of `transaction`'s canonical form at `version`, or null when
 * this release cannot compute that version.
 */
export function kmySourceHash(
  transaction: KmyTransaction,
  version: number = KMY_SYNC_HASH_VERSION,
): string | null {
  const canonical = CANONICAL_FORMS.get(version);
  if (canonical === undefined) {
    return null;
  }
  return createHash("sha256")
    .update(canonical(transaction), "utf8")
    .digest("hex");
}
