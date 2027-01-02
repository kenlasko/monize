import { BadRequestException, ConflictException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  lockAccountsForBalanceWrite,
  lockTransactionRows,
} from "../common/db/locks";
import { returnedRows } from "../common/db/query-result";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import {
  allowedDuplicateActions,
  daysApart,
  loadDuplicateCandidates,
  matchPossibleDuplicates,
  mergeIntoExisting,
  mergeMovesDate,
  toDuplicateExistingView,
  type DuplicateAction,
  type DuplicateCandidate,
  type DuplicateDestination,
  type DuplicateIncomingRow,
} from "../import-preview/possible-duplicates";
import { tr } from "../i18n/translate";
import type {
  AccountMappingDto,
  CategoryMappingDto,
  ImportDuplicateDecisionDto,
  ImportDuplicateRowDto,
} from "./dto/import.dto";
import {
  holdKey,
  isSameBankRow,
  ofxExternalId,
  type HeldBankRow,
} from "./ofx-external-id";
import type { QifTransaction } from "./qif-parser";

/**
 * Possible duplicates of a file import (docs/specs/import-duplicate-review.md
 * section 5): a row of a non-investment file that looks like a transaction
 * already in the destination account. The check route and the import pair the
 * rows through these functions, the import inside its own transaction.
 *
 * A row is named by its position in the parsed file (`result.transactions`),
 * 0-based: the import re-parses the same content, so the position names the
 * same row.
 */

/**
 * A refused set of decisions: the file or the account changed since the check
 * (409), or a decision the pair does not allow (400). Its own class so the
 * import reports it as it is rather than as "import failed".
 */
export class ImportDuplicatesChangedException extends ConflictException {}
export class ImportDuplicateDecisionRefusedException extends BadRequestException {}

/** What the import does with one paired row. */
export interface FileDuplicatePlan {
  existing: DuplicateCandidate;
  /** Null when nobody decided: the row is kept (spec section 3). */
  action: DuplicateAction | null;
}

/**
 * The categories a file row is a loan payment by: the processor writes a
 * non-split row in one of them as a transfer to the loan account
 * (`resolveTransactionTarget`), so the transfer check owns it too.
 */
export function loanCategoryNames(
  mappings: readonly Pick<
    CategoryMappingDto,
    "originalName" | "isLoanCategory"
  >[],
): Set<string> {
  return new Set(
    mappings.filter((m) => m.isLoanCategory).map((m) => m.originalName),
  );
}

/** What the file's names stand for, as far as its transfers go. */
export interface FileRowMappings {
  accountMappings: readonly Pick<
    AccountMappingDto,
    "originalName" | "accountId" | "createNew"
  >[];
  categoryMappings: readonly Pick<
    CategoryMappingDto,
    "originalName" | "isLoanCategory" | "loanAccountId"
  >[];
}

/** A transfer or a loan payment of the file. */
export interface TransferFileRow {
  /** Its position in the parsed file, 0-based. */
  row: number;
  /** The account the file says the money went to; null when it says none. */
  paysInto: string | null;
}

/** Whether the row is one imported before, recognized by its bank id. */
export function isHeldFileRow(
  heldExternalIds: ReadonlyMap<string, HeldBankRow>,
  row: QifTransaction,
): boolean {
  const key = ofxExternalId(row.fitId);
  const holder = key === null ? undefined : heldExternalIds.get(key);
  return holder !== undefined && isSameBankRow(holder, row);
}

/**
 * The transfers and loan payments the import would record: not void, not
 * imported before, and naming no account still to be created.
 */
export function transferFileRows(
  rows: readonly QifTransaction[],
  heldExternalIds: ReadonlyMap<string, HeldBankRow>,
  { accountMappings, categoryMappings }: FileRowMappings,
): TransferFileRow[] {
  const loans = new Map(
    categoryMappings
      .filter((mapping) => mapping.isLoanCategory)
      .map((mapping) => [mapping.originalName, mapping.loanAccountId ?? null]),
  );
  const accounts = new Map(
    accountMappings.map((mapping) => [
      mapping.originalName.toLowerCase(),
      mapping,
    ]),
  );
  return rows.flatMap((row, position) => {
    if (row.void || isHeldFileRow(heldExternalIds, row)) return [];
    if (row.isTransfer) {
      const named = accounts.get((row.transferAccount ?? "").toLowerCase());
      // Nothing can be recorded with an account that does not exist yet.
      if (named?.createNew) return [];
      return [{ row: position, paysInto: named?.accountId ?? null }];
    }
    const loan = row.splits?.length ? undefined : loans.get(row.category);
    return loan ? [{ row: position, paysInto: loan }] : [];
  });
}

/**
 * The rows that are compared: every row except a transfer or a loan payment
 * (the transfer check owns those), a void row (it moves no balance), and a row
 * whose bank id the account already holds on a row of the same date and
 * amount (skipped as already imported). Also answers the held bank ids of
 * every such row, a transfer's too: the transaction holding one stands for the
 * skipped row, so it pairs with no other row of the file.
 */
export function fileDuplicateIncoming(
  rows: readonly QifTransaction[],
  heldExternalIds: ReadonlyMap<string, HeldBankRow>,
  loanCategories: ReadonlySet<string> = new Set(),
): { incoming: DuplicateIncomingRow<number>[]; heldKeys: Set<string> } {
  const incoming: DuplicateIncomingRow<number>[] = [];
  const heldKeys = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const key = ofxExternalId(row.fitId);
    if (key !== null && isHeldFileRow(heldExternalIds, row)) {
      heldKeys.add(key);
      continue;
    }
    const isSplit = (row.splits?.length ?? 0) > 0;
    const isLoanPayment = !isSplit && loanCategories.has(row.category);
    if (row.isTransfer || isLoanPayment || row.void) continue;
    incoming.push({ ref: index, date: row.date, amount: row.amount });
  }
  return { incoming, heldKeys };
}

/**
 * The transfer legs the file's own transfer and loan-payment rows record, one
 * each: the same amount on the same day, as the import's transfer check reads
 * them. A row that names the other account takes no leg going elsewhere, and
 * takes its leg before a row that names none. Also answers the rows left with
 * no leg of their own.
 */
function legsRecordedOneToOne(
  rows: readonly QifTransaction[],
  transfers: readonly TransferFileRow[],
  candidates: readonly DuplicateCandidate[],
  accountType: DuplicateDestination["accountType"],
): { claimed: Set<string>; unmatched: TransferFileRow[] } {
  const claimed = new Set<string>();
  const unmatched: TransferFileRow[] = [];
  const namedFirst = [...new Set(transfers.map((row) => row.paysInto))].sort(
    (a, b) => Number(a === null) - Number(b === null),
  );
  for (const into of namedFirst) {
    const group = transfers.filter((row) => row.paysInto === into);
    const legs = candidates.filter(
      (leg) =>
        leg.isTransfer &&
        !claimed.has(leg.id) &&
        (into === null ||
          leg.transferAccountId === null ||
          leg.transferAccountId === into),
    );
    const found = matchPossibleDuplicates(
      group.map(({ row }) => ({
        ref: row,
        date: rows[row].date,
        amount: rows[row].amount,
      })),
      legs,
      accountType,
      0,
    );
    for (const leg of found.values()) claimed.add(leg.id);
    unmatched.push(...group.filter(({ row }) => !found.has(row)));
  }
  return { claimed, unmatched };
}

/**
 * The legs a row of a total records: Quicken writes the receiving side of the
 * lines a split sends to one account as one row, which the import then skips
 * (`isQuickenMergedSplitTransfer`). Read only when such a row could have one.
 */
async function legsRecordedAsTotals(
  m: EntityManager,
  userId: string,
  accountId: string,
  rows: readonly QifTransaction[],
  unmatched: readonly TransferFileRow[],
  free: readonly DuplicateCandidate[],
): Promise<string[]> {
  const totals = unmatched.filter(
    ({ row, paysInto }) =>
      paysInto !== null &&
      free.some(
        (leg) => leg.isTransfer && leg.transactionDate === rows[row].date,
      ),
  );
  if (totals.length === 0) return [];
  const legs = returnedRows<{
    id: string;
    d: string;
    amount: string;
    parent_id: string;
    into: string;
  }>(
    await m.query(
      `SELECT t.id,
              TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS d,
              t.amount::text AS amount,
              parent.id AS parent_id,
              parent.account_id AS into
         FROM transactions t
         JOIN transaction_splits s ON s.linked_transaction_id = t.id
         JOIN transactions parent ON parent.id = s.transaction_id
        WHERE t.user_id = $1
          AND t.account_id = $2
          AND t.is_transfer = true
          AND parent.is_split = true
          AND t.transaction_date = ANY($3::date[])`,
      [
        userId,
        accountId,
        [...new Set(totals.map(({ row }) => rows[row].date))],
      ],
    ),
  );
  const byParent = new Map<string, typeof legs>();
  for (const leg of legs) {
    byParent.set(leg.parent_id, [...(byParent.get(leg.parent_id) ?? []), leg]);
  }
  const claimed: string[] = [];
  const groups = [...byParent.values()].filter((group) => group.length >= 2);
  for (const { row, paysInto } of totals) {
    const { date, amount } = rows[row];
    const index = groups.findIndex(
      (group) =>
        group[0].d === date &&
        group[0].into === paysInto &&
        sumMoney(
          group.map((leg) => Number(leg.amount)),
          MONEY_SCALE,
        ) === roundMoney(amount, MONEY_SCALE),
    );
    if (index < 0) continue;
    claimed.push(...groups[index].map((leg) => leg.id));
    groups.splice(index, 1);
  }
  return claimed;
}

/**
 * Pair the file's rows with the account's transactions (spec section 2). A leg
 * one of the file's own transfer rows records pairs with no other row.
 */
export async function pairFileRows(
  m: EntityManager,
  userId: string,
  account: DuplicateDestination,
  rows: readonly QifTransaction[],
  heldExternalIds: ReadonlyMap<string, HeldBankRow>,
  mappings: FileRowMappings,
): Promise<Map<number, DuplicateCandidate>> {
  const { incoming, heldKeys } = fileDuplicateIncoming(
    rows,
    heldExternalIds,
    loanCategoryNames(mappings.categoryMappings),
  );
  if (incoming.length === 0) return new Map();
  const candidates = await loadDuplicateCandidates(
    m,
    userId,
    account,
    incoming,
    { excludeBankSynced: false },
  );
  const free = candidates.filter(
    (candidate) =>
      candidate.externalId === null || !heldKeys.has(candidate.externalId),
  );
  const { claimed, unmatched } = legsRecordedOneToOne(
    rows,
    transferFileRows(rows, heldExternalIds, mappings),
    free,
    account.accountType,
  );
  const inTotals = await legsRecordedAsTotals(
    m,
    userId,
    account.id,
    rows,
    unmatched,
    free.filter(({ id }) => !claimed.has(id)),
  );
  for (const id of inTotals) claimed.add(id);
  return matchPossibleDuplicates(
    incoming,
    free.filter(({ id }) => !claimed.has(id)),
    account.accountType,
  );
}

/** The check's answer for each pair, in file order. */
export function fileDuplicateRows(
  rows: readonly QifTransaction[],
  pairs: ReadonlyMap<number, DuplicateCandidate>,
  decimals: number,
): ImportDuplicateRowDto[] {
  return [...pairs.keys()]
    .sort((a, b) => a - b)
    .map((index) => {
      const row = rows[index];
      const existing = pairs.get(index) as DuplicateCandidate;
      return {
        row: index,
        transactionDate: row.date,
        amount: row.amount,
        payee: row.payee || null,
        memo: row.memo || null,
        referenceNumber: row.number || null,
        existingTransaction: toDuplicateExistingView(existing, decimals),
        duplicateActions: allowedDuplicateActions(existing),
      };
    });
}

/**
 * Hold the decisions to the pairs made now, before anything is written. The
 * existing transactions the decisions name are row-locked first and the rows
 * paired under that lock, so a pair no concurrent edit can move is what each
 * decision is checked against. A decision about a row that is not paired with
 * the transaction it names refuses the whole import (409); one the pair does
 * not allow, or a second one about the same row, is a 400. A pair without a
 * decision is planned with `action: null`.
 *
 * `takenBySchedule` are the rows a scheduled occurrence matched, with the days
 * to it (`ScheduledPostPlans.takenFromDuplicates`): such a row is no pair while
 * the occurrence is still dated nearer than the transaction it pairs with.
 */
export async function planFileDuplicates(
  m: EntityManager,
  userId: string,
  account: DuplicateDestination,
  rows: readonly QifTransaction[],
  heldExternalIds: ReadonlyMap<string, HeldBankRow>,
  decisions: readonly ImportDuplicateDecisionDto[],
  mappings: FileRowMappings,
  takenBySchedule: ReadonlyMap<number, number> = new Map(),
): Promise<Map<number, FileDuplicatePlan>> {
  const byRow = new Map<number, ImportDuplicateDecisionDto>();
  for (const decision of decisions) {
    if (byRow.has(decision.row)) {
      throw new ImportDuplicateDecisionRefusedException(
        tr(
          "errors.import.duplicateDecisionRepeated",
          "A row of the file can have only one decision about its possible duplicate.",
        ),
      );
    }
    byRow.set(decision.row, decision);
  }

  if (byRow.size > 0) {
    // Accounts before transactions (docs/concurrency-and-idempotency.md
    // section 5), the order the bank sync writer takes too.
    await lockAccountsForBalanceWrite(m, [account.id], userId);
    await lockTransactionRows(
      m,
      [...byRow.values()].map((decision) => decision.transactionId),
      userId,
    );
  }
  const pairs = await pairFileRows(
    m,
    userId,
    account,
    rows,
    heldExternalIds,
    mappings,
  );

  const plans = new Map<number, FileDuplicatePlan>();
  for (const [index, existing] of pairs) {
    const occurrenceDays = takenBySchedule.get(index);
    if (
      occurrenceDays !== undefined &&
      occurrenceDays < daysApart(rows[index].date, existing.transactionDate)
    ) {
      continue;
    }
    plans.set(index, { existing, action: null });
  }
  for (const [index, decision] of byRow) {
    const plan = plans.get(index);
    if (plan === undefined || plan.existing.id !== decision.transactionId) {
      throw new ImportDuplicatesChangedException(
        tr(
          "errors.import.duplicatesChanged",
          "The possible duplicates changed since they were checked. Nothing was imported; check again.",
        ),
      );
    }
    if (!allowedDuplicateActions(plan.existing).includes(decision.action)) {
      throw new ImportDuplicateDecisionRefusedException(
        tr(
          "errors.import.duplicateActionNotAllowed",
          "A reconciled transaction cannot be merged or replaced, and a transfer or a split cannot be replaced. Nothing was imported.",
        ),
      );
    }
    plan.action = decision.action;
  }
  return plans;
}

/**
 * Merge a file row into the existing transaction it pairs with: the row's date
 * (not for a transfer leg or a split parent), its check or reference number
 * when it has one, status Cleared, and its bank id when the existing row has
 * none and no row of the account holds it, so the next import of the same
 * statement recognizes the row. The id is stored only when the merge moves
 * the date: recognition needs the row's date and amount to be the file's
 * (`isSameBankRow`), so on a transfer leg or a split parent, which keep their
 * date, it would recognize nothing. Its payee, category, splits, tags and
 * memo stay.
 */
export async function mergeFileRow(
  m: EntityManager,
  userId: string,
  existing: DuplicateCandidate,
  row: QifTransaction,
  heldExternalIds: Map<string, HeldBankRow>,
): Promise<void> {
  const key = ofxExternalId(row.fitId);
  const externalId =
    key !== null &&
    existing.externalId === null &&
    !heldExternalIds.has(key) &&
    mergeMovesDate(existing)
      ? key
      : null;
  await mergeIntoExisting(m, userId, existing, {
    date: row.date,
    referenceNumber: row.number || null,
    externalId,
  });
  if (externalId !== null) holdKey(heldExternalIds, externalId, row);
}
