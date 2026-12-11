import { tokenHashesEqual } from "../../../auth/crypto.util";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import type { KmySyncDbGroup } from "./kmy-sync-fingerprint";
import {
  KmyMappedGroup,
  KmySyncUpdatePlan,
  planKmySyncUpdate,
} from "./kmy-sync-shape";

/**
 * The sync's truth table (docs/specs/kmymoney-sync.md 5.2), pure: the mapped
 * file and the stored keys in, one outcome per KMyMoney transaction and per
 * stored key out. The preview calls it over an unlocked read; the commit calls
 * it again under the locks of 6.2, and the commit's answer is the one written.
 */

export type KmySyncConflictReason =
  | "deletedInMonize"
  | "changedInMonize"
  | "reconciledInMonize"
  | "investmentChanged"
  | "shapeChanged";

/** A key as `kmy_sync_transactions` holds it, with its rows still linked. */
export interface KmySyncStoredKey {
  readonly id: string;
  readonly kmyTransactionId: string;
  readonly hashVersion: number;
  readonly sourceHash: string;
  readonly monizeFingerprint: string;
  readonly rowCount: number;
  readonly sourceDeletedAt: Date | null;
  /** `kmy_sync_transaction_rows` still linked (a deleted row cascades away). */
  readonly rowsPresent: number;
}

/** What Monize holds now for a key whose source hash differs (rows 5 to 9). */
export interface KmySyncMonizeGroup {
  readonly fingerprint: string;
  readonly group: KmySyncDbGroup;
}

export interface KmySyncClassifyInput {
  /** Sync key -> source hash, every transaction in the file. */
  readonly fileHashes: ReadonlyMap<string, string>;
  /** The version `fileHashes` were computed in. */
  readonly hashVersion: number;
  /** Non-empty mapped groups by sync key (`kmyMappedGroups`). */
  readonly mappedGroups: ReadonlyMap<string, KmyMappedGroup>;
  /** The sync file's stored keys, by sync key. */
  readonly stored: ReadonlyMap<string, KmySyncStoredKey>;
  /** The Monize side of every differing key `kmySyncDifferingKeys` named. */
  readonly monize: ReadonlyMap<string, KmySyncMonizeGroup>;
  /** Mapped account key -> Monize account id, for the shape (5.3). */
  readonly accountIdByKey: ReadonlyMap<string, string>;
}

export type KmySyncOutcome =
  | { readonly kind: "new"; readonly key: string }
  | {
      readonly kind: "unchanged";
      readonly key: string;
      readonly stored: KmySyncStoredKey;
      /** Row 2: the key comes back after a deletion was reported. */
      readonly clearDeleted: boolean;
    }
  | {
      readonly kind: "updated";
      readonly key: string;
      readonly stored: KmySyncStoredKey;
      readonly clearDeleted: boolean;
      readonly plan: KmySyncUpdatePlan;
    }
  | {
      readonly kind: "conflict";
      readonly key: string;
      readonly stored: KmySyncStoredKey;
      readonly clearDeleted: boolean;
      readonly reason: KmySyncConflictReason;
    }
  | {
      readonly kind: "deletedInKmy";
      readonly key: string;
      readonly stored: KmySyncStoredKey;
    };

export interface KmySyncCounts {
  readonly new: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly conflicts: number;
  readonly deletedInKmy: number;
}

export interface KmySyncClassification {
  /** Only outcomes that are a sync outcome; rows 11 and 12 are absent. */
  readonly outcomes: readonly KmySyncOutcome[];
  readonly counts: KmySyncCounts;
}

/** Whether a stored key's source hash differs from the file's (4.4). */
function hashDiffers(
  stored: KmySyncStoredKey,
  fileHash: string,
  hashVersion: number,
): boolean {
  // A stored version this release does not write cannot be compared: it is
  // treated as changed, and 5.3 only updates a row Monize has not touched.
  // One constant-time comparison of version and hash together, the codebase's
  // one way to compare hashes (tokenHashesEqual).
  return !tokenHashesEqual(
    `${stored.hashVersion}:${stored.sourceHash}`,
    `${hashVersion}:${fileHash}`,
  );
}

/**
 * The stored keys in the file whose source hash differs and whose rows are all
 * still there (5.2 rows 5 to 9): the only groups the commit locks and
 * fingerprints (5.1).
 */
export function kmySyncDifferingKeys(
  fileHashes: ReadonlyMap<string, string>,
  hashVersion: number,
  stored: ReadonlyMap<string, KmySyncStoredKey>,
): KmySyncStoredKey[] {
  return [...stored.values()].filter((key) => {
    const fileHash = fileHashes.get(key.kmyTransactionId);
    return (
      fileHash !== undefined &&
      hashDiffers(key, fileHash, hashVersion) &&
      key.rowsPresent >= key.rowCount
    );
  });
}

export function classifyKmySync(
  input: KmySyncClassifyInput,
): KmySyncClassification {
  const outcomes: KmySyncOutcome[] = [];

  for (const [key, fileHash] of input.fileHashes) {
    const stored = input.stored.get(key);
    if (!stored) {
      // Row 1, or row 12 when the mapper writes no row for it.
      if (input.mappedGroups.has(key)) {
        outcomes.push({ kind: "new", key });
      }
      continue;
    }
    // Row 2: decided with rows 3 to 9, and the deletion mark cleared.
    const clearDeleted = stored.sourceDeletedAt !== null;
    if (!hashDiffers(stored, fileHash, input.hashVersion)) {
      outcomes.push({ kind: "unchanged", key, stored, clearDeleted });
      continue;
    }
    if (stored.rowCount === 0 && !input.mappedGroups.has(key)) {
      // A folded opening balance, still folded: it is the account's opening
      // balance, whose difference is reported on its own (6.5).
      outcomes.push({ kind: "unchanged", key, stored, clearDeleted });
      continue;
    }
    const conflict = (reason: KmySyncConflictReason): KmySyncOutcome => ({
      kind: "conflict",
      key,
      stored,
      clearDeleted,
      reason,
    });
    if (stored.rowsPresent < stored.rowCount) {
      outcomes.push(conflict("deletedInMonize"));
      continue;
    }
    const monize = input.monize.get(key);
    if (
      !monize ||
      !tokenHashesEqual(monize.fingerprint, stored.monizeFingerprint)
    ) {
      outcomes.push(conflict("changedInMonize"));
      continue;
    }
    if (
      monize.group.transactions.some(
        (row) => row.status === TransactionStatus.RECONCILED,
      )
    ) {
      outcomes.push(conflict("reconciledInMonize"));
      continue;
    }
    const mapped = input.mappedGroups.get(key);
    if (
      monize.group.investments.length > 0 ||
      (mapped?.investments.length ?? 0) > 0
    ) {
      outcomes.push(conflict("investmentChanged"));
      continue;
    }
    const plan = planKmySyncUpdate(monize.group, mapped, input.accountIdByKey);
    if (plan === null) {
      outcomes.push(conflict("shapeChanged"));
      continue;
    }
    outcomes.push({ kind: "updated", key, stored, clearDeleted, plan });
  }

  for (const [key, stored] of input.stored) {
    // Row 10, reported once; row 11 is everything else.
    if (
      !input.fileHashes.has(key) &&
      stored.sourceDeletedAt === null &&
      stored.rowsPresent > 0
    ) {
      outcomes.push({ kind: "deletedInKmy", key, stored });
    }
  }

  return { outcomes, counts: countOutcomes(outcomes) };
}

export function countOutcomes(
  outcomes: readonly KmySyncOutcome[],
): KmySyncCounts {
  const count = (kind: KmySyncOutcome["kind"]) =>
    outcomes.filter((outcome) => outcome.kind === kind).length;
  return {
    new: count("new"),
    updated: count("updated"),
    unchanged: count("unchanged"),
    conflicts: count("conflict"),
    deletedInKmy: count("deletedInKmy"),
  };
}
