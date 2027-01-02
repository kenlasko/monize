import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { MONEY_SCALE, roundMoney } from "../common/round.util";
import { tr } from "../i18n/translate";
import {
  allowedDuplicateActions,
  loadPairableTransactions,
  type DuplicateCandidate,
  type PairableTransaction,
} from "../import-preview/possible-duplicates";
import { BankSyncSelectionRefusedException } from "./bank-sync-selection";

/**
 * A bank row matched by hand to a transaction in the register
 * (docs/specs/import-duplicate-review.md section 4a). The matcher did not find
 * the pair, so `planFingerprint` does not cover it: the request names the
 * transaction and the version of it the person was shown, and the write checks
 * both here under its locks.
 */

/** What can be done with a pair picked by hand: nothing is imported or deleted. */
export const HAND_PICK_ACTIONS = ["merge", "keep"] as const;
export type HandPickAction = (typeof HAND_PICK_ACTIONS)[number];

export interface HandPickedPair {
  /** The bank row's external key. */
  key: string;
  /** The bank row's date as shown, which a merge gives the transaction. */
  bankDate: string;
  transactionId: string;
  /** The `version` the list gave for the transaction (`transactionVersion`). */
  version: string;
  action: HandPickAction;
}

/** A hand-picked pair that passed every check, with the transaction as it is now. */
export interface CheckedHandPick {
  action: HandPickAction;
  existing: DuplicateCandidate;
}

/** The code of a refusal whose `errors` name the bank rows to match again. */
export const HAND_PICK_CHANGED = "BANK_SYNC_HAND_PICK_CHANGED";

/**
 * The actions section 3 allows for a transaction, of the ones a hand pick
 * offers. One booked in Shared expenses can only be kept: a merge writes its
 * date and reference, which are changed there and nowhere else.
 */
export function handPickActions({
  transaction,
  sharedManaged,
}: PairableTransaction): HandPickAction[] {
  const allowed = allowedDuplicateActions(transaction);
  return HAND_PICK_ACTIONS.filter(
    (action) =>
      allowed.includes(action) && !(action === "merge" && sharedManaged),
  );
}

/**
 * What the person was shown, as one value: every write to the transaction moves
 * it (`updated_at`), and so does each fact a merge depends on, whoever wrote it.
 */
export function transactionVersion({
  transaction,
  updatedAtEpoch,
}: PairableTransaction): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        transaction.id,
        updatedAtEpoch,
        transaction.transactionDate,
        roundMoney(transaction.amount, MONEY_SCALE).toFixed(MONEY_SCALE),
        transaction.referenceNumber,
        transaction.status,
        transaction.isTransfer,
        transaction.isSplit,
        transaction.transferAccountId,
      ]),
    )
    .digest("hex");
}

/**
 * The hand-picked pairs, by the bank row's key, each checked against the
 * register as it is under the caller's locks (the bank account, the Monize
 * account, then the transactions themselves): the transaction is the user's, in
 * this account, not VOID, not a split child, not the cash leg of an investment
 * transaction, matched to no bank row, unchanged since it was shown, and open to
 * the action. One that fails refuses them all, before the first write.
 */
export async function checkHandPicks(
  m: EntityManager,
  userId: string,
  accountId: string,
  picks: readonly HandPickedPair[],
): Promise<Map<string, CheckedHandPick>> {
  const found = await loadPairableTransactions(
    m,
    userId,
    accountId,
    picks.map((pick) => pick.transactionId),
  );
  const checked = new Map<string, CheckedHandPick>();
  const changed: string[] = [];
  let refused = false;
  for (const { key, transactionId, version, action } of picks) {
    const now = found.get(transactionId);
    if (now === undefined || transactionVersion(now) !== version) {
      changed.push(key);
    } else {
      checked.set(key, { action, existing: now.transaction });
      refused ||= !handPickActions(now).includes(action);
    }
  }
  if (changed.length > 0) {
    throw new BankSyncSelectionRefusedException({
      message: tr(
        "errors.bankSync.handPickChanged",
        "A transaction you picked was changed, deleted or matched since you picked it. Nothing was imported; find a match for it again.",
      ),
      errorCode: HAND_PICK_CHANGED,
      errors: changed.map((key) => ({ key })),
    });
  }
  if (refused) {
    throw new BankSyncSelectionRefusedException(
      tr(
        "errors.bankSync.handPickNotMergeable",
        "A transaction that is reconciled or booked in Shared expenses cannot be merged. Nothing was imported; keep yours instead.",
      ),
    );
  }
  return checked;
}
