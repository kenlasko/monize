import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import { ModuleRef } from "@nestjs/core";
import { DataSource, EntityManager, In, QueryFailedError } from "typeorm";
import { Cron } from "@nestjs/schedule";
import { BondPriceService } from "../bonds/bond-price.service";
import type { HoldingsService } from "../securities/holdings.service";
import {
  clearForeignSeries,
  restoredSeries,
} from "../bonds/bond-series-resolver";
import { beginBondWriteGuard } from "../bonds/bond-write-guard";
import { beginClosedLedgerGuard } from "../securities/closed-ledger-guard";
import { assertSecuritiesActiveIn } from "../securities/inactive-security.util";
import { findBondLinkProblem } from "../securities/bond-link.util";
import { ActionHistory } from "./entities/action-history.entity";
import { assertUndoCurrencyKind } from "./undo-currency-kind";
import {
  becameGic,
  clearPricesAfterEdit,
  lockPricedSecurity,
  type PriceRepair,
} from "../securities/price-edit-repair.util";
import {
  lockTradesForCurrencyChange,
  recordTradePriceCurrency,
} from "../securities/trade-price-currency.util";
import type { SecurityPriceService } from "../securities/security-price.service";
import { assertNoReferencesBeforeDelete } from "./undo-references";
import {
  BUDGET_BUCKET_COLUMNS,
  BUDGET_LINE_COLUMNS,
  BUDGET_LINE_MONTH_COLUMNS,
  restoreBudgetChildren,
} from "./budget-undo";
import {
  restoreSplitHistory,
  withCurrentSplitHistory,
} from "../securities/security-split-undo";
import {
  moveListedRows,
  movedRowsOf,
  restorePlanKindCategories,
} from "../categories/category-moved-rows";
import { redoPlanLinks } from "./plan-link-redo";
import { TermDepositsService } from "../term-deposits/term-deposits.service";
import { sameTermDepositTerms } from "../term-deposits/term-deposit-rules";
import { isGicSecurityType } from "../securities/security-enums";
import {
  clearUnfitBudgetMarks,
  clearUnfitTaxTreatments,
} from "../categories/category-classification";
import {
  clearedDescendantsOf,
  descendantTaxOf,
  restoreClearedDescendants,
  restoreCategoryTaxLines,
  restoreDescendantTax,
  taxLinesOfSnapshot,
  withLiveCategoryReferences,
  withoutTaxLineKeys,
} from "../categories/category-undo-snapshot";
import {
  restoreAccountIdInWidgetConfig,
  stripAccountIdsFromWidgetConfig,
} from "../users/widget-config-merge";
import { withPairedScheduleRecurrence } from "./undo-custom-recurrence";
import {
  RULE_RUN_ENTITY_TYPE,
  assertRuleRunRedoable,
  undoRuleRun,
} from "./rule-run-undo";
import {
  ScheduledPostingMoneyRemover,
  assertScheduledPostingRedoable,
  undoScheduledPosting,
} from "./scheduled-posting-undo";
import { SCHEDULED_POSTING_ENTITY_TYPE } from "../scheduled-transactions/scheduled-posting-history";
import { assertNoInvestmentCashLeg } from "../transactions/void-status-transition.util";
import {
  LegBalanceWriter,
  removeLockedTransactionLeg,
} from "../transactions/remove-transaction-leg";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import { assertReconciledRowsMutable } from "../transactions/reconciled-lock.util";
import {
  isCategoryPartnerRecord,
  lockRowsWithCategoryPartners,
  undoCategoryPartner,
} from "../transactions/transfer-category-partner";
import { Account } from "../accounts/entities/account.entity";
import {
  planMembershipsOf,
  restoreAccountPlanMemberships,
} from "../accounts/account-plan-memberships";
import { withResolvedMortgageTypeProperty } from "../accounts/legacy-mortgage-type.util";
import { withResolvedCategoryTypeProperty } from "../categories/legacy-income-flag.util";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { withLivePayeeAbbreviations } from "../payees/payee-abbreviations.util";
import {
  clearedPlanKindsOf,
  movePlanKindPayees,
} from "../payees/payee-plan-kinds";
import { Tag } from "../tags/entities/tag.entity";
import {
  restoreTaxLinesRequiringTag,
  stripTagFromSchedules,
} from "../tags/tag-references";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import {
  restorableIncomeCategoryId,
  restoreInvestmentCharges,
} from "../securities/investment-charge-lines";
import { returnedRows } from "../common/db/query-result";
import { Security } from "../securities/entities/security.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { Budget } from "../budgets/entities/budget.entity";
import { CustomReport } from "../reports/entities/custom-report.entity";
import { Institution } from "../institutions/entities/institution.entity";
import { InvestmentReport } from "../investment-reports/entities/investment-report.entity";
import { INSTITUTION_COLUMNS, undoInstitution } from "./institution-undo";
import { replayedSecurityEdit, undoInsertValue } from "./undo-jsonb-columns";
import {
  redoneScheduleDelete,
  undoScheduleDelete,
} from "./schedule-delete-undo";
import {
  ActionHistoryEntityType,
  isActionHistoryEntityType,
  undoNotSupportedFor,
} from "./action-history-entity-type";
import {
  acquireAdvisoryLock,
  LockScope,
  lockAbbreviationNamespace,
} from "../common/db/locks";
import { withSystemContext } from "../common/db/with-context";
import {
  runOutsideActiveScopedManager,
  withScopedDb,
} from "../common/db/scoped-db";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import {
  LockedTransactionRow,
  lockAccountsForBalanceWrite,
  lockCategoryOwnerShared,
  lockHoldingScope,
  lockTransactionRows,
} from "../common/db/locks";
import { lockUnchangedInvestmentRow } from "../securities/investment-row-lock.util";
import {
  assertOptionEventSecurity,
  findEmployeeExerciseGroup,
} from "../securities/employee-option-write";
import { beginGrantExerciseGuard } from "../securities/employee-option-over-exercise";
import { exerciseLegAccountIds } from "../securities/option-exercise-basis";
import { LEDGER_MOVEMENT_PREDICATE } from "../common/ledger-balance.sql";
import {
  MONEY_SCALE,
  moneyDecimalsFor,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { assertAmountPrecision } from "../common/amount-precision.util";
import {
  loadCurrencyPlaces,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { invalidatePortfolioSummary } from "../securities/portfolio-summary-memo";
import { NetWorthService } from "../net-worth/net-worth.service";
import {
  MovedAccountId,
  NO_ACCOUNT_MOVED,
  movedAccount,
} from "./moved-account";
import { todayYMD } from "../common/date-utils";

/**
 * A create whose snapshot links the row to a counterpart leg (a transfer leg,
 * or a split line with a linked leg) cannot be redone: the undo deleted the
 * leg, and re-inserting the row would point at a row that is gone.
 */
function assertTransactionCreateRedoable(action: ActionHistory): void {
  const after = action.afterData;
  const splits: unknown[] = Array.isArray(after?.splits) ? after.splits : [];
  const hasLegs =
    (after?.isTransfer === true && !!after?.linkedTransactionId) ||
    (splits as SplitSnapshot[]).some(isLegSplit);
  if (!hasLegs) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.redoCreateWithLegs",
      "This transaction created entries in other accounts, so it cannot be redone. Create it again instead",
    ),
    errorCode: "REDO_CREATE_WITH_LEGS",
  });
}

/**
 * Refuses, before anything is written, the undo of a transfer edit, status
 * change or delete. Those are recorded so that Undo stops at them instead of
 * reaching the transfer's creation and deleting both legs, but the entry holds
 * no snapshot of the two legs, their statuses, balances and FX, so it cannot
 * be reversed. The user edits the transfer back.
 */
function throwTransferChangeNotUndoable(): never {
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoTransferChangeNotSupported",
      "This change to a transfer (an edit, a status change or a delete) cannot be undone automatically. Edit the transfer to change it back, or enter it again if it was deleted.",
    ),
    errorCode: "UNDO_TRANSFER_CHANGE_NOT_SUPPORTED",
  });
}

/**
 * Account columns an undo or redo never writes back from a snapshot.
 *
 * `current_balance` is derived from the ledger: restoring the edit-time figure
 * erased every movement no action recorded since (the due-balance cron, a
 * bank sync, a grantee's posting), leaving chequing at 5,000.00 beside a
 * ledger of 4,800.00 (A26-H06). The rest are lifecycle and pairing state the
 * account edit does not change; close, reopen and pairing have their own
 * paths with their own checks.
 */
const ACCOUNT_UNDO_DERIVED_FIELDS = [
  "currentBalance",
  "isClosed",
  "closedDate",
  "linkedAccountId",
] as const;

/**
 * A loan's columns that `AccountsService.update` couples to its payment
 * template: a change to any of them reprices the template or relinks its
 * interest line in the same transaction (INV-LOAN-007, INV-LOAN-010). A
 * snapshot restore replays the column and not the coupling, so the bill kept
 * the other method's installment, or the template stopped being managed.
 */
const LOAN_TEMPLATE_FIELDS = [
  "mortgageType",
  "prepaymentMode",
  "amortizationMonths",
  "originalPrincipal",
  "paymentAmount",
  "paymentFrequency",
  "interestCategoryId",
  "sourceAccountId",
  "scheduledTransactionId",
  "paymentMatchingRuleId",
] as const;

/**
 * Refuses, before anything is written, the undo or redo of an account edit
 * that changed a template-coupled column of a loan with a schedule: the user
 * edits the loan back, which runs the reprice and relink.
 */
function assertAccountEditUndoable(action: ActionHistory): void {
  const before = action.beforeData ?? {};
  const after = action.afterData ?? {};
  if (!(before.scheduledTransactionId ?? after.scheduledTransactionId)) return;
  const changed = LOAN_TEMPLATE_FIELDS.some(
    (field) =>
      JSON.stringify(before[field] ?? null) !==
      JSON.stringify(after[field] ?? null),
  );
  if (!changed) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.loanEditNotUndoable",
      "This loan change cannot be undone automatically. Edit the loan to change it back.",
    ),
    errorCode: "LOAN_EDIT_NOT_UNDOABLE",
  });
}

/** One line of a split-line tag change's exact record (`SplitTagPlace`). */
interface SplitTagPlaceSnapshot {
  splitId: string;
  legId?: string | null;
  touched?: string[];
  line?: string[];
  leg?: string[];
}

interface SplitSnapshot {
  id?: string;
  kind?: string | null;
  categoryId?: string | null;
  transferAccountId?: string | null;
  linkedTransactionId?: string | null;
  amount?: number | string | null;
  /** What a transfer line's counterpart received; absent in older entries. */
  receivedAmount?: number | string | null;
  memo?: string | null;
  /** The line's own tags; absent in older entries, which leave them alone. */
  tagIds?: string[];
  /**
   * An investment line's figures, fees and taxes and income category
   * (`investmentLineSnapshot`); absent in older entries.
   */
  investment?: Record<string, unknown> | null;
}

function splitKindOf(split: SplitSnapshot): SplitKind {
  return (
    (split.kind as SplitKind | null | undefined) ??
    (split.transferAccountId ? SplitKind.TRANSFER : SplitKind.CATEGORY)
  );
}

/** A split line that moves money outside its own row (a leg in another account). */
function isLegSplit(split: SplitSnapshot): boolean {
  return (
    !!split.transferAccountId ||
    !!split.linkedTransactionId ||
    splitKindOf(split) !== SplitKind.CATEGORY
  );
}

/**
 * Whether two split snapshots hold the same lines by value, order aside. Ids
 * and linked leg ids are left out: an edit that resends the splits re-creates
 * both, and that is not a change the user made.
 *
 * A line's amount is compared at `decimals`, the parent currency's money
 * precision, so two BTC lines a satoshi apart differ; a received amount is in
 * the target's currency and is compared as stored, at the column scale.
 */
function splitsEqualByValue(a: unknown, b: unknown, decimals: number): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  // A transfer line's received amount is part of its value (an edit may
  // change only that), but only when both snapshots recorded it: an entry
  // written before snapshots carried it, or from a read that did not load the
  // counterpart, must not read as changed for lacking it.
  const recordsReceived = (list: SplitSnapshot[]) =>
    list.every(
      (s) =>
        !s.transferAccountId ||
        (s.receivedAmount !== undefined && s.receivedAmount !== null),
    );
  const compareReceived =
    recordsReceived(a as SplitSnapshot[]) &&
    recordsReceived(b as SplitSnapshot[]);
  // An investment line's own figures, under the same rule: an edit may change
  // only its fees and taxes or its income category, and leave its amount.
  const recordsInvestment = (list: SplitSnapshot[]) =>
    list.every(
      (s) => splitKindOf(s) !== SplitKind.INVESTMENT || !!s.investment,
    );
  const compareInvestment =
    recordsInvestment(a as SplitSnapshot[]) &&
    recordsInvestment(b as SplitSnapshot[]);
  const keys = (list: SplitSnapshot[]) =>
    list
      .map((s) =>
        JSON.stringify([
          splitKindOf(s),
          s.categoryId ?? null,
          s.transferAccountId ?? null,
          roundMoney(Number(s.amount), decimals),
          compareReceived && s.transferAccountId
            ? roundMoney(Number(s.receivedAmount), MONEY_SCALE)
            : null,
          s.memo || null,
          compareInvestment ? (s.investment ?? null) : null,
        ]),
      )
      .sort();
  return JSON.stringify(keys(a)) === JSON.stringify(keys(b));
}

/**
 * Refuses, before anything is written, the undo or redo of an edit that
 * changed split lines which move money to other accounts: the edit deleted
 * and re-created the counterpart legs, so the recorded lines name rows that
 * are gone. The user edits the transaction back instead.
 */
function assertSplitLegsUndoable(
  beforeSplits: unknown,
  afterSplits: unknown,
): void {
  const lists = [beforeSplits, afterSplits].map((list) =>
    Array.isArray(list) ? (list as SplitSnapshot[]) : [],
  );
  if (!lists.some((list) => list.some(isLegSplit))) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoSplitLegsChanged",
      "This edit changed split lines that move money to other accounts, so it cannot be undone automatically. Edit the transaction to change it back.",
    ),
    errorCode: "UNDO_SPLIT_LEGS_CHANGED",
  });
}

/** null and undefined are one value; a date compares as YYYY-MM-DD. */
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}(T|$)/;

function normalizedLegField(value: unknown): string | null {
  if (value == null) return null;
  const text = value instanceof Date ? value.toISOString() : String(value);
  // Only the date keys are cut: a payee name keeps every character.
  return DATE_LIKE.test(text) ? text.slice(0, 10) : text;
}

/**
 * Refuses, before anything is written, the undo of an edit that changed the
 * date or payee of a split parent whose lines carry legs while the
 * lines themselves stayed equal. The edit resent the splits, which re-creates
 * each counterpart from the parent's new date and payee; restoring the parent
 * alone would leave the other account's leg on the new values.
 */
function assertLegFollowedFieldsUnchanged(
  before: Record<string, any>,
  after: Record<string, any> | null | undefined,
): void {
  const lines = Array.isArray(before.splits)
    ? (before.splits as SplitSnapshot[])
    : [];
  if (!lines.some(isLegSplit) || !after) return;
  const moved = ["transactionDate", "payeeId", "payeeName"].some(
    (key) =>
      key in before &&
      key in after &&
      normalizedLegField(before[key]) !== normalizedLegField(after[key]),
  );
  if (!moved) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoSplitLegsChanged",
      "This edit changed split lines that move money to other accounts, so it cannot be undone automatically. Edit the transaction to change it back.",
    ),
    errorCode: "UNDO_SPLIT_LEGS_CHANGED",
  });
}

// Legacy snapshots can omit the rate. An explicit null records an unknown
// rate and must survive restoration (INV-FX-001).
function restoredExchangeRate(rate: number | string | null = 1) {
  return rate;
}

/**
 * Refuses, before anything is written, the undo of a delete whose row had a
 * counterpart that went with it and is not in history: one leg of a transfer
 * (the other leg and its link are gone) or a split with a line that moves money
 * in another account. `restoresSplits` is false for the bulk undo, which writes
 * no split lines, so a split parent would come back without its lines.
 */
function assertDeletedRowRestorable(
  row: Record<string, any>,
  restoresSplits: boolean,
): void {
  if (row.linkedTransactionId) {
    throw new ConflictException({
      message: tr(
        "errors.actionHistory.undoTransferLegDeleted",
        "This row was one side of a transfer or of a split. Undo cannot restore it alone. Check the other account: edit the side that is still there, or enter the transaction again if nothing is left.",
      ),
      errorCode: "UNDO_TRANSFER_LEG_DELETED",
    });
  }
  const splits: SplitSnapshot[] = Array.isArray(row.splits) ? row.splits : [];
  if (splits.some(isLegSplit)) {
    throw new ConflictException({
      message: tr(
        "errors.actionHistory.undoDeletedSplitHasTransferLine",
        "This split has a line that moves money in another account (a transfer or an investment line), and undo cannot restore the other account's side. Enter the split again.",
      ),
      errorCode: "UNDO_DELETED_SPLIT_HAS_TRANSFER_LINE",
    });
  }
  if (!restoresSplits && row.isSplit === true) {
    throw new ConflictException({
      message: tr(
        "errors.actionHistory.undoBulkDeletedSplit",
        "This delete included a split transaction, and undo of a bulk delete cannot restore split lines. Enter the split again.",
      ),
      errorCode: "UNDO_BULK_DELETED_SPLIT",
    });
  }
}

/**
 * Refuses, before anything is written, the undo or redo of a status edit that
 * voided or restored a row with legs: the edit propagated VOID to the
 * counterparts in other accounts, but history holds only the edited row, so a
 * replay would move one side of the pair. The user changes the status back.
 */
function assertVoidChangeUndoable(
  before: Record<string, any>,
  after: Record<string, any>,
): void {
  if ((before.status === "VOID") === (after.status === "VOID")) return;
  const hasLegs = [before, after].some(
    (snap) =>
      (snap.isTransfer === true && !!snap.linkedTransactionId) ||
      (Array.isArray(snap.splits) &&
        // An embedded investment line is a leg too: the VOID reached its
        // investment row, holdings and lots, which history does not hold.
        (snap.splits as SplitSnapshot[]).some(isLegSplit)),
  );
  if (!hasLegs) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoVoidWithLegs",
      "This change voided or restored entries in other accounts, so it cannot be undone automatically. Change the status back instead.",
    ),
    errorCode: "UNDO_VOID_WITH_LEGS",
  });
}

function undoStatusChangedSince(): ConflictException {
  return new ConflictException({
    message: tr(
      "errors.actionHistory.undoStatusChangedSince",
      "This transaction's status was changed after this edit, so the edit cannot be undone automatically. Edit the transaction instead.",
    ),
    errorCode: "UNDO_STATUS_CHANGED_SINCE",
  });
}

/**
 * Whether an undo or redo restores `status`, refusing before any write when the
 * row's status moved after the recorded edit. In order: an edit that did not
 * change the status leaves it alone (a VOID or reconcile done since is not
 * recorded in history, and writing the snapshot back would silently revert it);
 * a row still holding what the edit wrote is restored; a row already holding
 * the old status needs no write and no refusal; anything else is refused.
 * Balances are recomputed from the ledger after the restore, so skipping a
 * status leaves them right.
 *
 * A bulk update records the status it actually wrote to every row, including
 * a transfer leg dragged in by its pair (its pair's VOID-ness, not the status
 * the user chose). Entries recorded before that held the user's status for a
 * dragged leg, so their undo is refused with `UNDO_STATUS_CHANGED_SINCE`
 * (nothing written) rather than guessed.
 */
function shouldRestoreStatus(
  before: Record<string, any>,
  after: Record<string, any>,
  currentStatus: string | null | undefined,
): boolean {
  if (!("status" in before)) return false;
  if (after.status == null || before.status === after.status) return false;
  if (currentStatus === after.status) return true;
  if (currentStatus === before.status) return false;
  throw undoStatusChangedSince();
}

/**
 * A bulk undo that would cross the VOID boundary on a split parent holding an
 * investment line: the bulk update propagated that status to the embedded
 * investment rows and their holdings, which history does not hold. Transfer
 * counterparts are in the bulk snapshot and are restored with it. Same refusal
 * as `assertVoidChangeUndoable`, decided on the parents' lines as they are now.
 */
async function assertBulkVoidCrossingsHaveNoInvestmentLines(
  manager: EntityManager,
  userId: string,
  parentIds: readonly string[],
): Promise<void> {
  if (parentIds.length === 0) return;
  const lines: { id: string }[] = await manager.query(
    `SELECT DISTINCT s.transaction_id AS id
       FROM transaction_splits s
       JOIN transactions t ON t.id = s.transaction_id
      WHERE s.transaction_id = ANY($1) AND t.user_id = $2
        AND s.kind = 'investment'
      LIMIT 1`,
    [parentIds, userId],
  );
  if (lines.length === 0) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoVoidWithLegs",
      "This change voided or restored entries in other accounts, so it cannot be undone automatically. Change the status back instead.",
    ),
    errorCode: "UNDO_VOID_WITH_LEGS",
  });
}

/**
 * A conversion between a transaction and a transfer leg
 * (`TransactionConversionService`) created or removed the counterpart row, which
 * the snapshot cannot replay: restoring the fields alone would leave a transfer
 * flag without its other leg, or a plain row whose counterpart still posts to
 * another account. Refused before any write; the user converts it back instead.
 */
function assertConversionUndoable(
  before: Record<string, any>,
  after: Record<string, any>,
): void {
  if ((before.isTransfer === true) === (after.isTransfer === true)) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoConversion",
      "This change converted a transaction to or from a transfer, so it cannot be undone automatically. Convert it back instead.",
    ),
    errorCode: "UNDO_CONVERSION",
  });
}

/**
 * Undoing "Confirm amount" (`TransactionsService.confirmAmount`) makes the
 * amount an estimate again, which is only true of the amount that was
 * confirmed. A transfer edit records no entry of its own, so the confirmation
 * can still be the newest action after the reader has stated another amount
 * for the leg, or turned it into an ordinary transaction; that figure is
 * theirs, not Monize's estimate (design decisions 4 and 5 of
 * docs/specs/provisional-amounts.md). Refused before any write.
 */
function assertConfirmationUndoable(
  before: Record<string, any>,
  transaction: Pick<Transaction, "amount" | "isTransfer">,
): void {
  if (
    before.amountIsProvisional !== true ||
    before.confirmedLegAmount === undefined
  ) {
    return;
  }
  const unchanged =
    transaction.isTransfer === true &&
    roundMoney(Number(transaction.amount), MONEY_SCALE) ===
      roundMoney(Number(before.confirmedLegAmount), MONEY_SCALE);
  if (unchanged) return;
  throw new ConflictException({
    message: tr(
      "errors.actionHistory.undoConfirmedAmountChanged",
      "This amount was changed after it was confirmed, so it is no longer an estimate and the confirmation cannot be undone.",
    ),
    errorCode: "UNDO_CONFIRMED_AMOUNT_CHANGED",
  });
}

export interface RecordActionParams {
  entityType: ActionHistoryEntityType;
  entityId: string | null;
  action:
    | "create"
    | "update"
    | "delete"
    | "bulk_update"
    | "bulk_delete"
    // A scheduled occurrence posted (scheduled-posting-undo.ts).
    | "post";
  beforeData?: Record<string, any> | null;
  afterData?: Record<string, any> | null;
  relatedEntities?: Record<string, any>[] | null;
  /** English source string, kept as a fallback for clients/rows without a key. */
  description: string;
  /**
   * Stable, locale-independent key (e.g. "createdPayee") the client maps to a
   * translated template under `layout.actionHistory.descriptions`, plus the
   * values to interpolate into it. Supplying these lets the history render in
   * the viewer's current language instead of the frozen `description` above.
   */
  descriptionKey?: string | null;
  descriptionParams?: Record<string, any> | null;
}

export interface UndoRedoResult {
  action: ActionHistory;
  description: string;
}

/**
 * What an undo leaves for after its commit: the scheduled payments whose
 * occurrence claim a rule-run undo released, repriced once the transaction
 * has committed (INV-CACHE-001; `docs/specs/loan-installment-settlement.md`
 * section 12.6). Empty for every other entry.
 */
interface UndoAfterCommit {
  readonly settledScheduleIds: readonly string[];
  /**
   * Accounts whose derived state changed because the undo deleted a security's
   * bond-engine prices (its link was restored to something else); published
   * after the commit (INV-CACHE-001).
   */
  readonly bondClearedAccountIds?: readonly string[];
  /**
   * Securities whose bond-engine prices are recomputed after the commit: a
   * restored link, or a ledger row an undo or redo created, changed or removed
   * (a security that is not linked is ignored).
   */
  readonly bondRecomputeSecurityIds?: readonly string[];
  /**
   * A coin whose restored currency or symbol changes how its prices are
   * converted: loaded again after the commit (INV-PRICE-002).
   */
  readonly priceRepair?: PriceRepair;
  /**
   * Accounts whose balance or holdings the undo or redo moved: every handler
   * that recomputes a balance or rebuilds holdings reports the accounts it
   * touched (a transaction's, a transfer's two legs', an investment row's
   * brokerage and cash accounts, a bulk change's rows', an account whose
   * opening balance or acquisition date was restored, a rule run's and a
   * scheduled posting's removed rows'). Their net-worth snapshots are
   * recomputed after the commit (INV-CACHE-001, INV-RULE-001). Required, so
   * every case of `executeUndo` states it: a new entity type that leaves it
   * out does not compile (`moved-account.guard.spec.ts` holds the handlers).
   */
  readonly movedAccountIds: readonly MovedAccountId[];
}

/** What an undo leaves for after its commit besides the accounts it moved. */
type UndoSideEffects = Omit<UndoAfterCommit, "movedAccountIds">;

const NOTHING_AFTER_COMMIT: UndoSideEffects = { settledScheduleIds: [] };

const MAX_HISTORY_PER_USER = 100;
export const MAX_JSONB_SIZE_BYTES = 512 * 1024; // 500 KB

// Whitelist of allowed table names and column names for reinsertEntity()
// to prevent SQL injection via crafted JSONB keys
export const ALLOWED_COLUMNS: Record<string, Set<string>> = {
  categories: new Set([
    "id",
    "user_id",
    "parent_id",
    "name",
    "description",
    "icon",
    "color",
    "category_type",
    "is_system",
    "created_at",
    "category_group_id",
    "budget_mark",
    "abbreviation",
    "tax_include",
    "tax_treatment",
    "tax_percentage",
  ]),
  payees: new Set([
    "id",
    "user_id",
    "name",
    "default_category_id",
    "notes",
    "website",
    "address",
    "email",
    "phone",
    "is_active",
    "abbreviations",
    "created_at",
  ]),
  tags: new Set([
    "id",
    "user_id",
    "name",
    "color",
    "icon",
    "created_at",
    "updated_at",
  ]),
  accounts: new Set([
    "id",
    "user_id",
    "account_type",
    "name",
    "description",
    "currency_code",
    "account_number",
    "institution",
    "opening_balance",
    "current_balance",
    "credit_limit",
    "interest_rate",
    "statement_due_day",
    "statement_settlement_day",
    "is_closed",
    "closed_date",
    "is_favourite",
    "exclude_from_net_worth",
    "is_tax_advantaged",
    "account_sub_type",
    "linked_account_id",
    "payment_amount",
    "payment_frequency",
    "payment_start_date",
    "source_account_id",
    "principal_category_id",
    "interest_category_id",
    "asset_category_id",
    "date_acquired",
    "mortgage_type",
    "prepayment_mode",
    "term_months",
    "term_end_date",
    "amortization_months",
    "original_principal",
    "scheduled_transaction_id",
    "payment_matching_rule_id",
    "created_at",
    "updated_at",
  ]),
  scheduled_transactions: new Set([
    "id",
    "user_id",
    "account_id",
    "name",
    "payee_id",
    "payee_name",
    "category_id",
    "amount",
    "currency_code",
    "description",
    "frequency",
    // Replayed with `frequency`, paired by `withPairedScheduleRecurrence`: a
    // Custom schedule written back without its rule cannot step.
    "custom_recurrence",
    "next_due_date",
    "start_date",
    "end_date",
    "occurrences_remaining",
    "total_occurrences",
    "is_active",
    "auto_post",
    // Restored with auto_post: undoing an edit that switched the estimate on
    // must not leave an estimated schedule auto-posting (issue #2096).
    "amount_is_estimated",
    // Restored with the template it marks: undoing an edit puts back whose
    // write the schedule is, so its automatic posting runs the owner's
    // structural rules only on the owner's own template (INV-RULE-001).
    "written_by_delegate",
    "reminder_days_before",
    "last_posted_date",
    "is_split",
    "is_transfer",
    "transfer_account_id",
    "tag_ids",
    "created_at",
    "updated_at",
  ]),
  securities: new Set([
    "id",
    "user_id",
    "symbol",
    "name",
    "isin",
    "security_type",
    "exchange",
    "currency_code",
    "is_active",
    "skip_price_updates",
    "bond_program_id",
    "bond_auto_fetch",
    "sector",
    "industry",
    "sector_weightings",
    "country_weightings",
    // A type change can clear the asset class, so it is written back with the
    // type (issue #3436).
    "asset_weightings",
    "sector_data_updated_at",
    // Option terms: written back with the type, so an undone type change
    // restores the terms its CHECKs require beside it (stock-options 6.1).
    "underlying_security_id",
    "option_right",
    "strike_price",
    "expiration_date",
    "contract_size",
    "grant_date",
    "option_tax_kind",
    "created_at",
    "updated_at",
  ]),
  investment_transactions: new Set([
    "id",
    "user_id",
    "account_id",
    "transaction_id",
    "security_id",
    "funding_account_id",
    "action",
    "transaction_date",
    "quantity",
    "price",
    "commission",
    "total_amount",
    "bond_instrument_id",
    "income_category_id",
    "basis_adjustment",
    "exercise_leg",
    "recorded_price_currency",
    "description",
    "created_at",
    "updated_at",
  ]),
  budgets: new Set([
    "id",
    "user_id",
    "name",
    "description",
    "budget_type",
    "period_start",
    "period_end",
    "base_income",
    "income_linked",
    "strategy",
    "is_active",
    "currency_code",
    "config",
    "created_at",
    "updated_at",
  ]),
  budget_buckets: BUDGET_BUCKET_COLUMNS,
  budget_categories: BUDGET_LINE_COLUMNS,
  budget_category_months: BUDGET_LINE_MONTH_COLUMNS,
  custom_reports: new Set([
    "id",
    "user_id",
    "name",
    "description",
    "icon",
    "background_color",
    "view_type",
    "timeframe_type",
    "group_by",
    "filters",
    "config",
    "is_favourite",
    "sort_order",
    "created_at",
    "updated_at",
  ]),
  institutions: INSTITUTION_COLUMNS,
  investment_reports: new Set([
    "id",
    "user_id",
    "name",
    "description",
    "icon",
    "background_color",
    "group_by",
    "config",
    "is_favourite",
    "sort_order",
    "created_at",
    "updated_at",
  ]),
};
const MAX_HISTORY_AGE_DAYS = 30;

/**
 * History writes that were started without anybody waiting for them.
 *
 * Most of the ~20 `actionHistoryService.record(...)` call sites invoke it
 * without `await` -- deliberately, because a missing undo entry must never fail
 * the operation the user actually asked for. The write that lands afterwards is
 * still a write, and it arrives with no relationship to the request that caused
 * it.
 *
 * The transfer entries (the create and the edit, status change and delete
 * recorded by `TransactionTransferService`) are awaited. They order the
 * history: Undo takes the newest entry, so an Undo pressed right after an edit
 * must find the edit's entry, not the create's, or it would delete the
 * transfer. An await orders the entries; it does not make a failed write fail
 * the request, since `recordNow` catches its own errors.
 *
 * Harmless in a running server. Not harmless against a database being torn
 * down: an integration suite that truncates `users ... CASCADE` while one of
 * these is inserting into `action_history` gets a foreign key violation against
 * a user that no longer exists, and a suite whose fixture writes several rows
 * per test starts the next test body while those chains still hold pooled
 * connections. Both read as a bug in the code under test.
 *
 * Module scope rather than instance state, for the same reason
 * `pendingPriceWrites` is (`securities/security-price.service.ts`): the thing
 * that needs to wait is a test helper holding a `DataSource`, not a consumer of
 * this service. Nothing in `src/` waits on this set. The callers that await
 * their own write (the transfer entries and the bulk update's entry) do so to
 * order the history, not to drain the set; every other caller keeps the
 * fire-and-forget behaviour.
 */
const pendingHistoryWrites = new Set<Promise<unknown>>();

/**
 * Resolves once every history write started so far has finished, in either
 * direction. Call this before truncating or dropping the tables one references.
 *
 * Settled, not successful: a failed write has also stopped touching the
 * database, which is the only property a teardown needs.
 */
export async function settlePendingHistoryWrites(): Promise<void> {
  // Snapshotted because a settling promise removes itself from the set, and a
  // write may start another before it finishes.
  while (pendingHistoryWrites.size > 0) {
    await Promise.allSettled([...pendingHistoryWrites]);
  }
}

/** Register a background history write so `settlePendingHistoryWrites` sees it. */
function trackHistoryWrite<T>(work: Promise<T>): Promise<T> {
  pendingHistoryWrites.add(work);
  // `finally` keeps the returned promise's own settlement untouched, so a
  // caller that does await this still sees the original result or rejection.
  return work.finally(() => pendingHistoryWrites.delete(work));
}

@Injectable()
export class ActionHistoryService {
  private readonly logger = new Logger(ActionHistoryService.name);

  constructor(
    private dataSource: DataSource,
    // Resolved lazily (`bondPrices`): the bond layer reaches this module back
    // through the securities module, so a constructor edge would be a cycle.
    private moduleRef: ModuleRef,
  ) {}

  private termDeposits(): TermDepositsService {
    return this.moduleRef.get(TermDepositsService, { strict: false });
  }

  private bondPrices(): BondPriceService {
    return this.moduleRef.get(BondPriceService, { strict: false });
  }

  /**
   * Resolved lazily, like `bondPrices`, and its class loaded at the call: the
   * securities layer reaches this file back through its imports, so a
   * top-level value import of `HoldingsService` is a load-time cycle that
   * leaves a provider undefined when SecuritiesModule is built.
   */
  private holdings(): HoldingsService {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded = require("../securities/holdings.service") as {
      HoldingsService: typeof HoldingsService;
    };
    return this.moduleRef.get(loaded.HoldingsService, { strict: false });
  }

  /** Resolved lazily and loaded at the call, for the reason `holdings` is. */
  private securityPrices(): SecurityPriceService {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded = require("../securities/security-price.service") as {
      SecurityPriceService: typeof SecurityPriceService;
    };
    return this.moduleRef.get(loaded.SecurityPriceService, { strict: false });
  }

  /**
   * Record an undo entry. Most callers do not await this -- see
   * `pendingHistoryWrites` above -- so the promise is registered before it is
   * handed back, which is the only way a teardown can tell the write is still
   * running. The transfer create and change entries and the bulk update's entry
   * are awaited, so Undo, which takes the newest entry, cannot run before them.
   */
  record(
    userId: string,
    params: RecordActionParams,
  ): Promise<ActionHistory | null> {
    return trackHistoryWrite(this.recordNow(userId, params));
  }

  private async recordNow(
    userId: string,
    params: RecordActionParams,
  ): Promise<ActionHistory | null> {
    try {
      // Check JSONB payload size to prevent oversized records
      const jsonSize =
        (params.beforeData ? JSON.stringify(params.beforeData).length : 0) +
        (params.afterData ? JSON.stringify(params.afterData).length : 0) +
        (params.relatedEntities
          ? JSON.stringify(params.relatedEntities).length
          : 0);

      if (jsonSize > MAX_JSONB_SIZE_BYTES) {
        this.logger.warn(
          `Action history payload too large (${jsonSize} bytes) for ${params.action} on ${params.entityType}, skipping`,
        );
        return null;
      }

      // Clearing the redo stack and writing the new entry are one unit: a
      // partially applied pair would leave a redo stack that no longer matches
      // the head of the undo stack.
      //
      // This joins the caller's transaction when there is one, and that is
      // deliberate despite the swallow below being dangerous to nest. Escaping
      // it with `runOutsideActiveScopedManager` was tried and reverted: on its
      // own connection this cannot see anything the caller has not committed, so
      // a history row written about a just-created user fails its `user_id`
      // foreign key. The contract stays "callers record after their own
      // transaction commits", enforced by the source scan in
      // `common/db/derived-state-writers.guard.spec.ts`.
      //
      // That scan reads one file at a time, so it does not see a caller two
      // service hops up. `ScheduledTransactionsService.post` writes its money
      // inside its transaction with the nested create's history switched off
      // (`recordHistory: false`) and records its own entry after the commit
      // (issue #2165); a new nested caller of a recording create does the same.
      const saved = await withScopedDb(this.dataSource, async (manager) => {
        // One history: record, undo, redo and prune queue on the same lock.
        await acquireAdvisoryLock(manager, LockScope.ActionHistory, userId);
        const repo = manager.getRepository(ActionHistory);

        // Clear redo stack when a new action is recorded
        await repo.delete({
          userId,
          isUndone: true,
        });

        const action = repo.create({
          userId,
          entityType: params.entityType,
          entityId: params.entityId,
          action: params.action,
          beforeData: params.beforeData ?? null,
          afterData: params.afterData ?? null,
          relatedEntities: params.relatedEntities ?? null,
          description: params.description,
          descriptionKey: params.descriptionKey ?? null,
          descriptionParams: params.descriptionParams ?? null,
        });

        return repo.save(action);
      });

      // Prune old records beyond limit
      await this.pruneUserHistory(userId);

      return saved;
    } catch (error) {
      // Best-effort by design: recording an undo entry must never fail the
      // operation the user actually asked for, and every caller invokes this
      // AFTER its own transaction committed (a source-scan guard in
      // common/db/derived-state-writers.guard.spec.ts keeps it that way -- called
      // inside a transaction, this swallow would hide the abort and the caller's
      // next statement would die with 25P02).
      //
      // But `error`, not `warn`: the operation succeeded and its undo entry did
      // not, so the user will look for an undo that is not there. Name the entity
      // so the gap can be tied to what happened.
      this.logger.error(
        `Failed to record action history for ${params.action} on ${params.entityType} ${params.entityId} (the operation itself succeeded; it cannot be undone): ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  async getHistory(
    userId: string,
    limit: number = 50,
  ): Promise<ActionHistory[]> {
    return withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(ActionHistory).find({
        where: { userId },
        order: { createdAt: "DESC" },
        take: limit,
      }),
    );
  }

  /**
   * A replayed payee or category may write abbreviations through the namespace
   * trigger, whose lock comes before the history lock (PAYEE-ABBR-1). The
   * entry is peeked before either lock, so only a payee's or a category's
   * replay waits for it (a Money import holds it for its whole transaction);
   * an entry that changes in between still replays, the trigger taking the
   * lock itself.
   */
  private async lockNamespaceForReplay(
    manager: EntityManager,
    userId: string,
    isUndone: boolean,
    order: "ASC" | "DESC",
  ): Promise<void> {
    const next = await manager.getRepository(ActionHistory).findOne({
      where: { userId, isUndone },
      order: { createdAt: order },
      select: { id: true, entityType: true },
    });
    if (next?.entityType === "payee" || next?.entityType === "category") {
      await lockAbbreviationNamespace(manager, userId);
    }
  }

  async undo(userId: string): Promise<UndoRedoResult> {
    // One transaction from the read to the mark, behind a per-user advisory
    // lock (taken first, before any row lock): two concurrent undos queue here,
    // so the second reads the next entry and never replays the first.
    const { action, afterCommit } = await withScopedDb(
      this.dataSource,
      async (manager) => {
        await this.lockNamespaceForReplay(manager, userId, false, "DESC");
        await acquireAdvisoryLock(manager, LockScope.ActionHistory, userId);
        const found = await manager.getRepository(ActionHistory).findOne({
          where: { userId, isUndone: false },
          order: { createdAt: "DESC" },
        });
        if (!found) {
          throw new NotFoundException(
            tr("errors.actionHistory.nothingToUndo", "Nothing to undo"),
          );
        }
        // Undoing a security's creation removes its split history with it: the
        // entry records it, so a redo brings it back.
        const afterData =
          found.entityType === "security" &&
          found.action === "create" &&
          found.entityId
            ? await withCurrentSplitHistory(
                manager,
                userId,
                found.entityId,
                found.afterData,
              )
            : null;
        const effects = await this.executeUndo(found, manager);
        await manager.update(
          ActionHistory,
          found.id,
          afterData ? { isUndone: true, afterData } : { isUndone: true },
        );
        return { action: found, afterCommit: effects };
      },
    );

    // After the commit, like every other derived-state invalidation here: a
    // replay that rolled back must not have dropped the memo that still
    // describes the committed state.
    invalidatePortfolioSummary(userId);
    // A released settlement leaves its schedule's template priced on a debt
    // the undo has since changed: repriced after the commit, never inside it.
    await repriceSettledLoanTemplates(
      this.dataSource,
      afterCommit.settledScheduleIds,
    );
    this.recomputeMovedAccounts(userId, afterCommit);
    await this.publishBondEffects(userId, afterCommit);
    this.publishPriceRepair(userId, afterCommit);

    return { action, description: `Undone: ${action.description}` };
  }

  async redo(userId: string): Promise<UndoRedoResult> {
    // Same lock and transaction as `undo`: the two share one history.
    const { action, afterCommit } = await withScopedDb(
      this.dataSource,
      async (manager) => {
        await this.lockNamespaceForReplay(manager, userId, true, "ASC");
        await acquireAdvisoryLock(manager, LockScope.ActionHistory, userId);
        const found = await manager.getRepository(ActionHistory).findOne({
          where: { userId, isUndone: true },
          order: { createdAt: "ASC" },
        });
        if (!found) {
          throw new NotFoundException(
            tr("errors.actionHistory.nothingToRedo", "Nothing to redo"),
          );
        }
        const { effects, beforeData } = await this.executeRedo(found, manager);
        // A delete's redo may refresh the entry's snapshot of retirement plan
        // links or split history (`redoPlanLinks`): written with the flag, in this transaction,
        // so the next undo restores what was there at redo time.
        await manager.update(
          ActionHistory,
          found.id,
          beforeData ? { isUndone: false, beforeData } : { isUndone: false },
        );
        return { action: found, afterCommit: effects };
      },
    );

    invalidatePortfolioSummary(userId);
    this.recomputeMovedAccounts(userId, afterCommit);
    await this.publishBondEffects(userId, afterCommit);
    this.publishPriceRepair(userId, afterCommit);

    return { action, description: `Redone: ${action.description}` };
  }

  private async executeUndo(
    action: ActionHistory,
    manager: EntityManager,
    isRedo = false,
  ): Promise<UndoAfterCommit> {
    // A stored row is a plain string; one no handler knows is refused by name.
    const entityType = action.entityType;
    if (!isActionHistoryEntityType(entityType)) {
      throw undoNotSupportedFor(entityType);
    }
    // Undoing a create (or redoing a delete) removes the row; the schema's
    // CASCADE / SET NULL would take or orphan whatever now uses it (#2368).
    if (action.action === "create") {
      await assertNoReferencesBeforeDelete(action, manager, isRedo);
    }
    switch (entityType) {
      case "transaction":
        return {
          ...NOTHING_AFTER_COMMIT,
          movedAccountIds: await this.undoTransaction(action, manager),
        };
      case "transfer":
        return {
          ...NOTHING_AFTER_COMMIT,
          movedAccountIds: await this.undoTransfer(action, manager),
        };
      case "category":
        await this.undoCategory(action, manager);
        return this.movedNothing();
      case "payee":
        await this.undoPayee(action, manager);
        return this.movedNothing();
      case "tag":
        await this.undoSimpleEntity(action, manager, Tag, "tags");
        return this.movedNothing();
      case "account":
        return {
          ...NOTHING_AFTER_COMMIT,
          movedAccountIds: await this.undoAccount(action, manager),
        };
      case "scheduled_transaction":
        if (!(await undoScheduleDelete(action, manager))) {
          await this.undoSimpleEntity(
            action,
            manager,
            ScheduledTransaction,
            "scheduled_transactions",
          );
        }
        return this.movedNothing();
      case "security": {
        await assertUndoCurrencyKind(action, manager, "security");
        const bond = await this.guardSecurityLinkRestore(action, manager);
        const priceRepair = await this.restoreSecurity(action, manager);
        return {
          ...NOTHING_AFTER_COMMIT,
          ...bond,
          ...(priceRepair ? { priceRepair } : {}),
          movedAccountIds: NO_ACCOUNT_MOVED,
        };
      }
      case "investment_transaction": {
        const movedAccountIds = await this.undoInvestmentTransaction(
          action,
          manager,
        );
        // The ledger the engine reads changed: a linked security is repriced.
        return {
          ...NOTHING_AFTER_COMMIT,
          bondRecomputeSecurityIds: this.investmentSecurityIds(action),
          movedAccountIds,
        };
      }
      case "budget":
        await this.undoSimpleEntity(action, manager, Budget, "budgets");
        return this.movedNothing();
      case "custom_report":
        await this.undoSimpleEntity(
          action,
          manager,
          CustomReport,
          "custom_reports",
        );
        return this.movedNothing();
      case "institution":
        await undoInstitution(action, manager, (replayed) =>
          this.undoSimpleEntity(replayed, manager, Institution, "institutions"),
        );
        return this.movedNothing();
      case "investment_report":
        await this.undoSimpleEntity(
          action,
          manager,
          InvestmentReport,
          "investment_reports",
        );
        return this.movedNothing();
      case "bulk_transaction":
        return {
          ...NOTHING_AFTER_COMMIT,
          movedAccountIds: await this.undoBulkTransaction(action, manager),
        };
      case RULE_RUN_ENTITY_TYPE: {
        const undone = await undoRuleRun(
          action,
          manager,
          this.legBalances(manager, action),
        );
        return {
          settledScheduleIds: [...undone.settledScheduleIds],
          movedAccountIds: [...undone.affectedAccountIds].map(movedAccount),
        };
      }
      case SCHEDULED_POSTING_ENTITY_TYPE: {
        const moved = new Set<MovedAccountId>();
        const undone = await undoScheduledPosting(
          action,
          manager,
          this.scheduledPostingRemover(action, manager, moved),
        );
        return {
          settledScheduleIds: undone.scheduleIds,
          bondRecomputeSecurityIds: undone.securityIds,
          movedAccountIds: [...moved],
        };
      }
      default: {
        // Exhaustive over ActionHistoryEntityType
        // (`action-history-entity-type.ts`): a type without a case above
        // fails to compile here.
        const unhandled: never = entityType;
        throw undoNotSupportedFor(unhandled);
      }
    }
  }

  /**
   * The after-commit effects of an entry that moves no balance and no
   * holding: said by each such case of `executeUndo`, never assumed.
   */
  private movedNothing(): UndoAfterCommit {
    return { ...NOTHING_AFTER_COMMIT, movedAccountIds: NO_ACCOUNT_MOVED };
  }

  /**
   * Replays an undone entry. `beforeData` is the entry's snapshot as this redo
   * refreshed it (`redoPlanLinks`), for the caller to write; null when the
   * redo left it as recorded.
   */
  private async executeRedo(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<{
    effects: UndoAfterCommit;
    beforeData: Record<string, any> | null;
  }> {
    // A run that restructured rows cannot be replayed from its snapshot.
    if (action.entityType === RULE_RUN_ENTITY_TYPE) {
      assertRuleRunRedoable(action);
    }
    if (action.entityType === SCHEDULED_POSTING_ENTITY_TYPE) {
      assertScheduledPostingRedoable();
    }
    // Redo of a create replays the row from its stored snapshot, which names
    // the legs the undo deleted (a rule's transfer counterpart, transfer split
    // lines): they cannot be replayed, so a create that had any is refused
    // before anything is written, as a structural rule run's redo is.
    if (action.entityType === "transaction" && action.action === "create") {
      assertTransactionCreateRedoable(action);
    }
    // A transfer create's snapshot holds leg ids only, so its redo would
    // re-create nothing yet report success: refused like a create with legs.
    if (action.entityType === "transfer" && action.action === "create") {
      throw new ConflictException({
        message: tr(
          "errors.actionHistory.redoTransferCreateNotSupported",
          "This transfer created entries in two accounts, so it cannot be redone. Create it again instead",
        ),
        errorCode: "REDO_TRANSFER_CREATE_NOT_SUPPORTED",
      });
    }
    // A category delete that moved rows into another category: the undo moved
    // them back, so the redo moves them again before the delete's reference
    // check. A payee, category or account delete's retirement plan links are
    // read again under the delete's own row locks and cleared or moved as the
    // delete does, and the entry's snapshot of them is refreshed, so a link
    // made since the undo is recorded rather than lost to the foreign key.
    // A schedule delete's rows are read again for the same reason.
    const beforeData =
      (await redoneScheduleDelete(action, manager)) ??
      (await redoPlanLinks(action, manager));
    // Redo is the inverse of undo: swap before/after and flip the action. It
    // runs `executeUndo`'s exhaustive switch, so every entity type record()
    // accepts has a redo too.
    const invertedAction: ActionHistory = {
      ...action,
      beforeData: action.afterData,
      afterData: beforeData ?? action.beforeData,
      action: this.invertAction(action.action),
    };
    return {
      effects: await this.executeUndo(invertedAction, manager, true),
      beforeData,
    };
  }

  private invertAction(action: string): string {
    switch (action) {
      case "create":
        return "delete";
      case "delete":
        return "create";
      case "update":
        return "update";
      case "bulk_delete":
        return "bulk_delete";
      case "bulk_update":
        return "bulk_update";
      default:
        return action;
    }
  }

  /**
   * The rows a scheduled posting wrote are removed exactly as the undo of the
   * create that wrote them would remove them (`scheduled-posting-undo.ts`),
   * under the strict reconciled lock (INV-RECONCILE-001): each create-undo
   * handler locks and checks its own rows before its first write, so a
   * reconciled row refuses the undo and nothing is written.
   * The accounts each removal moved (a posted transaction's own and the legs a
   * rule wrote with it, both legs of a posted transfer, a posted trade's
   * brokerage and cash accounts) are added to `moved` for the after-commit
   * net-worth recompute.
   */
  private scheduledPostingRemover(
    action: ActionHistory,
    manager: EntityManager,
    moved: Set<MovedAccountId>,
  ): ScheduledPostingMoneyRemover {
    return async (money) => {
      switch (money.kind) {
        case "transaction":
          for (const accountId of await this.undoTransactionCreate(
            { ...action, entityId: money.transactionId },
            manager,
          )) {
            moved.add(accountId);
          }
          return;
        case "transfer":
          for (const accountId of await this.undoTransferCreate(
            {
              ...action,
              afterData: {
                fromTransactionId: money.fromTransactionId,
                toTransactionId: money.toTransactionId,
                fromAccountId: money.fromAccountId,
                toAccountId: money.toAccountId,
              },
            },
            manager,
          )) {
            moved.add(accountId);
          }
          return;
        case "investment":
          for (const accountId of await this.undoInvestmentCreate(
            { ...action, entityId: money.investmentTransactionId },
            manager,
          )) {
            moved.add(accountId);
          }
          return;
      }
    };
  }

  // --- Transaction undo handlers ---

  /**
   * Returns the accounts whose balance moved, for the after-commit net-worth
   * recompute (INV-CACHE-001, INV-RULE-001).
   */
  private async undoTransaction(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    switch (action.action) {
      case "create":
        return this.undoTransactionCreate(action, manager);
      case "update":
        return this.undoTransactionUpdate(action, manager);
      case "delete":
        return this.undoTransactionDelete(action, manager);
      default:
        throw new ConflictException(
          tr(
            "errors.actionHistory.unsupportedTransactionAction",
            `Unsupported transaction action: ${action.action}`,
            { action: action.action },
          ),
        );
    }
  }

  /**
   * Remove a created row and the legs it wrote in other accounts. Returns the
   * accounts whose balance moved (the row's own and each removed leg's), for
   * the caller's after-commit net-worth recompute; empty when the row is gone.
   */
  private async undoTransactionCreate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.entityId) return [];

    const peek = await manager.findOne(Transaction, {
      where: { id: action.entityId, userId: action.userId },
    });
    if (!peek) return [];

    // A create can leave legs in other accounts: the counterpart of a rule's
    // `convert_to_transfer`, and the linked leg of every transfer split line
    // (a rule's `split` or a person's). They are part of what the create wrote,
    // so the undo removes them with their balance, `deletionBalanceEffect` per
    // leg like the undo of a rule run. Locks: the row with a transfer
    // counterpart in one ascending batch, then the split legs after their
    // parent (`common/db/locks.ts`); the reconciled check runs on all of them
    // before the first write, so a refusal changes nothing.
    const locked = await lockTransactionRows(
      manager,
      [
        peek.id,
        ...(peek.isTransfer && peek.linkedTransactionId
          ? [peek.linkedTransactionId]
          : []),
      ],
      action.userId,
    );
    const parent = locked.get(peek.id);
    if (!parent) return [];

    const transaction = await manager.findOne(Transaction, {
      where: { id: action.entityId, userId: action.userId },
      relations: ["splits"],
    });
    if (!transaction) return [];

    // An embedded investment line wrote an investment row, holdings and lots
    // that this undo does not reverse (the delete path does,
    // `reverseAndRemoveEmbedded`): refused before any write, like the redo.
    const recordedSplits: unknown[] = Array.isArray(action.afterData?.splits)
      ? action.afterData.splits
      : [];
    if (
      (transaction.splits ?? []).some((s) => s.kind === SplitKind.INVESTMENT) ||
      (recordedSplits as SplitSnapshot[]).some(
        (s) => s.kind === SplitKind.INVESTMENT,
      )
    ) {
      throw new ConflictException({
        message: tr(
          "errors.actionHistory.undoCreateWithInvestmentLine",
          "This transaction created an investment entry, so it cannot be undone automatically. Delete the transaction instead.",
        ),
        errorCode: "UNDO_CREATE_WITH_INVESTMENT_LINE",
      });
    }

    const legs = new Map<string, LockedTransactionRow>();
    if (parent.linkedTransactionId) {
      const transferLeg =
        locked.get(parent.linkedTransactionId) ??
        (
          await lockTransactionRows(
            manager,
            [parent.linkedTransactionId],
            action.userId,
          )
        ).get(parent.linkedTransactionId);
      if (transferLeg) legs.set(transferLeg.id, transferLeg);
    }
    const splitLegIds = (transaction.splits ?? [])
      .map((split) => split.linkedTransactionId)
      .filter((id): id is string => !!id && !legs.has(id));
    for (const leg of (
      await lockTransactionRows(manager, splitLegIds, action.userId)
    ).values()) {
      legs.set(leg.id, leg);
    }
    await assertReconciledRowsMutable(manager, action.userId, [
      parent,
      ...legs.values(),
    ]);

    const balances = this.legBalances(manager, action);
    const moved = new Set<MovedAccountId>();
    for (const leg of legs.values()) {
      // A leg linked elsewhere is not this create's to remove.
      if (leg.linkedTransactionId !== transaction.id) continue;
      if (
        await removeLockedTransactionLeg(manager, leg, action.userId, balances)
      ) {
        moved.add(movedAccount(leg.accountId));
      }
    }

    // The splits go with the parent (ON DELETE CASCADE), after the delete audit
    // has read them for its snapshot.

    // Delete tag associations
    await manager.query(
      `DELETE FROM transaction_tags WHERE transaction_id = $1`,
      [transaction.id],
    );

    const accountId = transaction.accountId;

    await manager.remove(transaction);

    // Reverse balance
    moved.add(await this.recalculateBalance(action.userId, accountId, manager));
    return [...moved];
  }

  /**
   * Restore an edited row's recorded fields. Returns the accounts whose
   * balance it recomputed (the row's account now and the one it is restored
   * to), for the after-commit net-worth recompute.
   */
  private async undoTransactionUpdate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.entityId || !action.beforeData) return [];

    // A category the undo restores is written under the shared category-owner
    // lock, which comes before every row lock (`common/db/locks.ts`).
    if (
      "categoryId" in action.beforeData ||
      action.beforeData.categoryPartner !== undefined
    ) {
      await lockCategoryOwnerShared(manager, action.userId);
    }
    // The other side of a transfer this undo returns is locked with the row,
    // in the order the edit took them (a split parent first, two legs
    // ascending), so an undo and an edit of the other leg cannot deadlock.
    // The row's own lock below is then re-entrant.
    const partner = action.beforeData.categoryPartner;
    if (isCategoryPartnerRecord(partner)) {
      await lockRowsWithCategoryPartners(
        manager,
        action.userId,
        [action.entityId],
        [partner],
      );
    }
    const transaction = await manager.findOne(Transaction, {
      where: { id: action.entityId, userId: action.userId },
      lock: { mode: "pessimistic_write" },
    });
    if (!transaction) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.undoTransactionGone",
          "Cannot undo: transaction no longer exists",
        ),
      );
    }

    // INV-RECONCILE-001: undo/redo of an edit rewrites this row's stored fields
    // (redo reaches here too, via `executeRedo` inverting the action), so a
    // reconciled locked row refuses -- an undo is no more allowed to alter it
    // than the original edit was. Runs after the row lock above and before the
    // write below, so a refusal reverses nothing.
    await assertReconciledRowsMutable(manager, action.userId, [transaction]);

    const before = action.beforeData;
    assertConversionUndoable(before, action.afterData ?? {});
    assertVoidChangeUndoable(before, action.afterData ?? {});
    assertConfirmationUndoable(before, transaction);
    const restoreStatus = shouldRestoreStatus(
      before,
      action.afterData ?? {},
      transaction.status,
    );
    const places = await this.assertSnapshotAmountsFit(manager, [
      { currencyCode: transaction.currencyCode, ...before },
    ]);

    // A change is a value difference: a form resends every split, so equal
    // lines leave the rows (and the legs they link) alone. Changed lines that
    // carry a leg cannot be replayed from the snapshot; refuse before a write.
    const restoreSplits =
      before.splits !== undefined &&
      !splitsEqualByValue(
        before.splits,
        action.afterData?.splits,
        moneyDecimalsForCode(
          places,
          before.currencyCode ?? transaction.currencyCode,
        ),
      );
    if (restoreSplits) {
      assertSplitLegsUndoable(before.splits, action.afterData?.splits);
      // Lines put back on an investment's cash leg would make it a split
      // parent again, which no route may (INV-TRANSFER-001): the undo of the
      // emptying that repaired one is refused like a split write.
      if (Array.isArray(before.splits) && before.splits.length > 0) {
        await assertNoInvestmentCashLeg(manager, [action.entityId]);
      }
    } else {
      assertLegFollowedFieldsUnchanged(before, action.afterData);
    }

    // Restore transaction fields
    const updateFields: Partial<Transaction> = {};
    const fieldKeys = [
      "accountId",
      "transactionDate",
      "amount",
      "currencyCode",
      // The foreign entry travels with its rate: restoring the rate alone put
      // a plain row's default 1 back beside the edit's original amount, a 1
      // the reports read as recorded (issue #2358).
      "exchangeRate",
      "originalAmount",
      "originalCurrencyCode",
      "payeeId",
      "payeeName",
      "categoryId",
      "description",
      "referenceNumber",
      "isSplit",
      // An edit that confirmed an estimated amount is undone with its flag
      // (design P7, docs/specs/provisional-amounts.md).
      "amountIsProvisional",
    ];
    for (const key of fieldKeys) {
      if (key in before) {
        (updateFields as any)[key] = before[key];
      }
    }
    if (restoreStatus) updateFields.status = before.status;

    if (Object.keys(updateFields).length > 0) {
      await manager.update(Transaction, action.entityId, updateFields);
    }
    // The other side of a transfer the edit's category reached returns to
    // the value it held (INV-CATEGORY-002, specification section 4.7).
    if (isCategoryPartnerRecord(before.categoryPartner)) {
      await undoCategoryPartner(manager, action.userId, before.categoryPartner);
    }

    // Restore splits if they were captured and the edit changed them
    if (restoreSplits) {
      await manager.delete(TransactionSplit, {
        transactionId: action.entityId,
      });

      if (Array.isArray(before.splits) && before.splits.length > 0) {
        for (const splitData of before.splits) {
          const split = manager.create(TransactionSplit, {
            id: splitData.id,
            transactionId: action.entityId,
            kind: splitKindOf(splitData),
            // category-fit-ok: the undo restores the line as its history recorded it
            categoryId: splitData.categoryId,
            transferAccountId: splitData.transferAccountId || null,
            linkedTransactionId: splitData.linkedTransactionId || null,
            amount: splitData.amount,
            memo: splitData.memo || null,
          });
          await manager.save(split);
        }
      }
    }

    if (restoreSplits) {
      await this.restoreRecreatedLineTags(
        manager,
        action.userId,
        before.splits,
      );
    }
    await this.restoreSplitTagPlaces(
      manager,
      action.userId,
      action.entityId,
      before.splitTagPlaces,
    );

    // Restore tags if captured
    if (before.tagIds !== undefined) {
      await manager.query(
        `DELETE FROM transaction_tags WHERE transaction_id = $1`,
        [action.entityId],
      );
      if (Array.isArray(before.tagIds)) {
        for (const tagId of before.tagIds) {
          await manager.query(
            `INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [action.entityId, tagId],
          );
        }
      }
    }

    // Recalculate balances for affected accounts
    const accountIds = new Set<string>();
    if (before.accountId) accountIds.add(before.accountId);
    accountIds.add(transaction.accountId);

    const moved: MovedAccountId[] = [];
    for (const accountId of accountIds) {
      moved.push(
        await this.recalculateBalance(action.userId, accountId, manager),
      );
    }
    return moved;
  }

  /**
   * Refuse, before a link is written, an undo that would link a tag the user
   * no longer has (deleted since the edit): a translated refusal rather than
   * the foreign-key error the insert would raise.
   */
  private async assertTagsStillExist(
    manager: EntityManager,
    userId: string,
    tagIds: readonly string[],
  ): Promise<void> {
    const wanted = [...new Set(tagIds)];
    if (wanted.length === 0) return;
    const found = await manager.find(Tag, {
      where: { id: In(wanted), userId },
      select: { id: true },
    });
    if (found.length < wanted.length) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.undoTagGone",
          "Cannot undo: a tag this change involved has been deleted since",
        ),
      );
    }
  }

  /**
   * Give split lines just re-created from the snapshot the tags they carried
   * (`tagIds` on a line): deleting the old rows took their links with them.
   * Entries written before snapshots carried line tags leave them untagged,
   * as before.
   */
  private async restoreRecreatedLineTags(
    manager: EntityManager,
    userId: string,
    beforeSplits: unknown,
  ): Promise<void> {
    if (!Array.isArray(beforeSplits)) return;
    const recorded = (beforeSplits as SplitSnapshot[]).filter(
      (split) => !!split?.id && Array.isArray(split.tagIds),
    );
    if (recorded.length === 0) return;
    await this.assertTagsStillExist(
      manager,
      userId,
      recorded.flatMap((split) => split.tagIds ?? []),
    );
    for (const split of recorded) {
      for (const tagId of split.tagIds ?? []) {
        await manager.query(
          `INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [split.id, tagId],
        );
      }
    }
  }

  /**
   * Set back exactly what a split-line tag change touched (`splitTagPlaces`,
   * recorded by `TransactionsService.update`): for each line, each tag the
   * edit named is put on, or taken off, the line and its counterpart leg as
   * the entry says, and no other tag moves. Redo passes the "after" record
   * here. The legs are locked and held to the reconciled lock like the edited
   * row; a line no longer on the transaction or a tag deleted since refuses
   * the undo before anything is written.
   */
  private async restoreSplitTagPlaces(
    manager: EntityManager,
    userId: string,
    transactionId: string,
    placesData: unknown,
  ): Promise<void> {
    if (!Array.isArray(placesData) || placesData.length === 0) return;
    const places = placesData as SplitTagPlaceSnapshot[];
    const lineIds = [...new Set(places.map((place) => place.splitId))];
    const present = await manager.find(TransactionSplit, {
      where: { id: In(lineIds), transactionId },
      select: { id: true },
    });
    if (present.length < lineIds.length) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.undoSplitLineGone",
          "Cannot undo: a split line this change tagged is no longer on the transaction",
        ),
      );
    }
    const legIds = [
      ...new Set(
        places
          .map((place) => place.legId)
          .filter((legId): legId is string => !!legId),
      ),
    ];
    const legs = await lockTransactionRows(manager, legIds, userId);
    await assertReconciledRowsMutable(manager, userId, [...legs.values()]);
    await this.assertTagsStillExist(
      manager,
      userId,
      places.flatMap((place) => [...(place.line ?? []), ...(place.leg ?? [])]),
    );
    for (const place of places) {
      const onLine = new Set(place.line ?? []);
      const onLeg = new Set(place.leg ?? []);
      const legId = place.legId && legs.has(place.legId) ? place.legId : null;
      for (const tagId of place.touched ?? []) {
        await manager.query(
          onLine.has(tagId)
            ? `INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`
            : `DELETE FROM transaction_split_tags WHERE transaction_split_id = $1 AND tag_id = $2`,
          [place.splitId, tagId],
        );
        if (!legId) continue;
        await manager.query(
          onLeg.has(tagId)
            ? `INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`
            : `DELETE FROM transaction_tags WHERE transaction_id = $1 AND tag_id = $2`,
          [legId, tagId],
        );
      }
    }
  }

  /**
   * Re-insert a deleted row from its snapshot. Returns the account whose
   * balance moved, for the after-commit net-worth recompute.
   */
  private async undoTransactionDelete(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.beforeData) return [];

    const before = action.beforeData;

    // First, so a row undo can never restore is refused with its own code
    // whatever else changed since.
    assertDeletedRowRestorable(before, true);

    // Verify account still exists
    const account = await manager.findOne(Account, {
      where: { id: before.accountId, userId: action.userId },
    });
    if (!account) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.undoAccountGone",
          "Cannot undo: the account no longer exists",
        ),
      );
    }
    await this.assertSnapshotAmountsFit(manager, [
      { currencyCode: account.currencyCode, ...before },
    ]);

    // Re-insert the transaction
    await manager.query(
      // category-fit-ok: the undo restores the row as its history recorded it
      `INSERT INTO transactions (id, user_id, account_id, transaction_date, amount, currency_code, exchange_rate,
        payee_id, payee_name, category_id, description, reference_number, status, is_split,
        parent_transaction_id, is_transfer, linked_transaction_id, reconciled_date, created_at,
        original_amount, original_currency_code, amount_is_provisional)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
      [
        before.id,
        action.userId,
        before.accountId,
        before.transactionDate,
        before.amount,
        before.currencyCode,
        restoredExchangeRate(before.exchangeRate),
        before.payeeId ?? null,
        before.payeeName ?? null,
        before.categoryId ?? null,
        before.description ?? null,
        before.referenceNumber ?? null,
        before.status ?? "UNRECONCILED",
        before.isSplit ?? false,
        before.parentTransactionId ?? null,
        before.isTransfer ?? false,
        before.linkedTransactionId ?? null,
        before.reconciledDate ?? null,
        before.createdAt ?? new Date(),
        before.originalAmount ?? null,
        before.originalCurrencyCode ?? null,
        before.amountIsProvisional ?? false,
      ],
    );

    // Re-insert splits
    if (Array.isArray(before.splits) && before.splits.length > 0) {
      await this.assertTagsStillExist(
        manager,
        action.userId,
        (before.splits as SplitSnapshot[]).flatMap(
          (split) => split.tagIds ?? [],
        ),
      );
      for (const splitData of before.splits) {
        await manager.query(
          // category-fit-ok: the undo restores the lines as their history recorded them
          `INSERT INTO transaction_splits (id, transaction_id, category_id, transfer_account_id, linked_transaction_id, amount, memo, kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            splitData.id,
            before.id,
            splitData.categoryId ?? null,
            splitData.transferAccountId ?? null,
            splitData.linkedTransactionId ?? null,
            splitData.amount,
            splitData.memo ?? null,
            splitKindOf(splitData),
          ],
        );
        // The line's tags went with the deleted row; put back those recorded
        // (checked above to still exist).
        if (Array.isArray(splitData.tagIds)) {
          for (const tagId of splitData.tagIds) {
            await manager.query(
              `INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              [splitData.id, tagId],
            );
          }
        }
      }
    }

    // Re-insert tags
    if (Array.isArray(before.tagIds)) {
      for (const tagId of before.tagIds) {
        await manager.query(
          `INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [before.id, tagId],
        );
      }
    }

    return [
      await this.recalculateBalance(action.userId, before.accountId, manager),
    ];
  }

  // --- Transfer undo handlers ---

  /**
   * Returns the accounts whose balance moved (both legs' accounts), for the
   * after-commit net-worth recompute.
   */
  private async undoTransfer(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    switch (action.action) {
      case "create":
        return this.undoTransferCreate(action, manager);
      case "delete":
        return this.undoTransferDelete(action, manager);
      case "update":
        return throwTransferChangeNotUndoable();
      default:
        throw new ConflictException(
          tr(
            "errors.actionHistory.unsupportedTransferAction",
            `Unsupported transfer action: ${action.action}`,
            { action: action.action },
          ),
        );
    }
  }

  /**
   * Row-lock the caller's own legs of a transfer. RLS hides another owner's
   * row from the lock, so which legs exist is read first, on its own short
   * connection under the system context and before any row lock is held. An id
   * that existed but the lock did not return now belongs to another owner (a
   * cross-owner transfer, or a leg moved into another owner's account): the
   * undo is refused with 409. An id absent from the read is gone and skipped.
   */
  private async lockOwnTransferLegs(
    manager: EntityManager,
    userId: string,
    ids: string[],
  ): Promise<Map<string, LockedTransactionRow>> {
    const existing: { id: string }[] = await runOutsideActiveScopedManager(() =>
      withSystemContext(() =>
        withScopedDb(this.dataSource, (m) =>
          m.query(`SELECT id FROM transactions WHERE id = ANY($1)`, [ids]),
        ),
      ),
    );
    const locked = await lockTransactionRows(manager, ids, userId);
    if (existing.some((row) => !locked.has(row.id))) {
      throw new ConflictException({
        message: tr(
          "errors.actionHistory.undoCrossOwnerTransferNotSupported",
          "This transfer has a side in an account of another owner, so it cannot be undone. Delete the transfer instead.",
        ),
        errorCode: "UNDO_CROSS_OWNER_TRANSFER_NOT_SUPPORTED",
      });
    }
    return locked;
  }

  private async undoTransferCreate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.afterData) return [];

    const { fromTransactionId, toTransactionId } = action.afterData;

    // INV-RECONCILE-001: the caller's own legs are locked and held to the
    // reconciled lock before the first write. A leg that no longer exists is
    // skipped; one that belongs to another owner refuses the undo.
    const lockedLegs = await this.lockOwnTransferLegs(
      manager,
      action.userId,
      [fromTransactionId, toTransactionId].filter((id): id is string => !!id),
    );
    const legIds = [fromTransactionId, toTransactionId].filter(
      (id): id is string => !!id && lockedLegs.has(id),
    );
    await assertReconciledRowsMutable(manager, action.userId, [
      ...lockedLegs.values(),
    ]);

    // Delete both linked transactions
    for (const txId of legIds) {
      const tx = await manager.findOne(Transaction, {
        where: { id: txId, userId: action.userId },
      });
      if (tx) {
        await manager.query(
          `DELETE FROM transaction_tags WHERE transaction_id = $1`,
          [txId],
        );
        // Unlink before deleting to avoid FK constraint
        await manager.update(Transaction, txId, {
          linkedTransactionId: null,
        });
      }
    }

    for (const txId of legIds) {
      await manager.delete(Transaction, { id: txId, userId: action.userId });
    }

    // The accounts the locked legs sit in now, not the creation snapshot's.
    const accountIds = new Set(
      [...lockedLegs.values()].map((leg) => leg.accountId),
    );
    const moved: MovedAccountId[] = [];
    for (const accountId of accountIds) {
      moved.push(
        await this.recalculateBalance(action.userId, accountId, manager),
      );
    }
    return moved;
  }

  private async undoTransferDelete(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    // A delete recorded without the two legs (every transfer delete today):
    // nothing to restore, so refuse rather than report success.
    const { fromTransaction, toTransaction } = action.beforeData ?? {};
    if (!fromTransaction || !toTransaction) throwTransferChangeNotUndoable();
    await this.assertSnapshotAmountsFit(manager, [
      fromTransaction,
      toTransaction,
    ]);

    // Re-insert both transactions without linked IDs first
    for (const txData of [fromTransaction, toTransaction]) {
      await manager.query(
        // category-fit-ok: the undo restores the legs as their history recorded them
        `INSERT INTO transactions (id, user_id, account_id, transaction_date, amount, currency_code, exchange_rate,
          payee_id, payee_name, category_id, description, reference_number, status, is_split,
          is_transfer, linked_transaction_id, created_at, original_amount, original_currency_code,
          amount_is_provisional)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NULL, $16, $17, $18, $19)`,
        [
          txData.id,
          action.userId,
          txData.accountId,
          txData.transactionDate,
          txData.amount,
          txData.currencyCode,
          restoredExchangeRate(txData.exchangeRate),
          txData.payeeId ?? null,
          txData.payeeName ?? null,
          txData.categoryId ?? null,
          txData.description ?? null,
          txData.referenceNumber ?? null,
          txData.status ?? "UNRECONCILED",
          txData.isSplit ?? false,
          txData.isTransfer ?? true,
          txData.createdAt ?? new Date(),
          txData.originalAmount ?? null,
          txData.originalCurrencyCode ?? null,
          txData.amountIsProvisional ?? false,
        ],
      );
    }

    // Re-link the transactions
    await manager.update(Transaction, fromTransaction.id, {
      linkedTransactionId: toTransaction.id,
    });
    await manager.update(Transaction, toTransaction.id, {
      linkedTransactionId: fromTransaction.id,
    });

    return [
      await this.recalculateBalance(
        action.userId,
        fromTransaction.accountId,
        manager,
      ),
      await this.recalculateBalance(
        action.userId,
        toTransaction.accountId,
        manager,
      ),
    ];
  }

  // --- Investment transaction undo ---

  /**
   * Returns the accounts whose value moved (every account whose holdings were
   * rebuilt and every cash account whose balance was recomputed), for the
   * after-commit net-worth recompute: the brokerage and cash accounts a
   * forward trade recomputes (`InvestmentTransactionsService`).
   */
  private async undoInvestmentTransaction(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    switch (action.action) {
      case "create":
        return this.undoInvestmentCreate(action, manager);
      case "delete":
        return this.undoInvestmentDelete(action, manager);
      case "update":
        return this.undoInvestmentUpdate(action, manager);
      default:
        throw new ConflictException(
          tr(
            "errors.actionHistory.unsupportedInvestmentAction",
            `Unsupported investment action: ${action.action}`,
            { action: action.action },
          ),
        );
    }
  }

  private async undoInvestmentUpdate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    const before = action.beforeData;
    const linkedBefore = before?.linkedTransferLeg as
      Record<string, any> | undefined;

    // Only linked security-transfer edits capture both legs' pre-edit state,
    // which is what we need to reverse. Regular investment edits remain
    // non-undoable (they would also need the cash side restored).
    if (!before || !linkedBefore) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.unsupportedInvestmentAction",
          `Unsupported investment action: ${action.action}`,
          { action: action.action },
        ),
      );
    }

    // The legs as they are now, read before either is rewritten: their current
    // accounts join the holdings rebuild, their current securities the bond
    // guard's before-state.
    const legs = [before, linkedBefore];
    const currentLegs = new Map<string, InvestmentTransaction | null>();
    for (const legBefore of legs) {
      currentLegs.set(
        legBefore.id,
        await manager.findOne(InvestmentTransaction, {
          where: { id: legBefore.id, userId: action.userId },
        }),
      );
    }
    // The holdings lock before the first row lock, as every investment write
    // takes it (`common/db/locks.ts`), so a close cannot commit in between.
    await lockHoldingScope(manager, [
      ...legs.map((leg) => leg.accountId as string),
      ...[...currentLegs.values()].flatMap((leg) =>
        leg ? [leg.accountId] : [],
      ),
    ]);
    const closedLedgers = await beginClosedLedgerGuard(manager, action.userId);
    // An undo or redo is a write of the rows like any other: refused while
    // either security is deactivated (#2323).
    await assertSecuritiesActiveIn(manager, action.userId, [
      ...legs.map((leg) => leg.securityId),
      ...[...currentLegs.values()].map((leg) => leg?.securityId),
    ]);
    const bondGuard = await beginBondWriteGuard(manager, action.userId, [
      ...legs.map((leg) => leg.securityId),
      ...[...currentLegs.values()].map((leg) => leg?.securityId),
    ]);
    // The rows go back onto their securities as they were, and those may
    // have been typed since (docs/specs/stock-options.md 8): each restored
    // row is held to the employee option type rule, and the grants either
    // leg leaves or joins to "never more exercised than vested".
    await this.assertRestoredOptionRows(manager, action.userId, legs);
    const grantGuard = await beginGrantExerciseGuard(
      manager,
      action.userId,
      [...legs, ...currentLegs.values()].map((leg) => ({
        securityId: leg?.securityId,
        accountId: leg?.accountId,
      })),
    );

    const accountIds = new Set<string>();
    for (const legBefore of legs) {
      // Capture the leg's current (post-edit) account before we overwrite it so
      // holdings are rebuilt for both the old and the new account.
      const current = currentLegs.get(legBefore.id);
      if (current) accountIds.add(current.accountId);

      // INV-BOND-007: the snapshot's series goes back exactly as it was, never
      // inferred (an undo must not fail for a series the row already had, or
      // never had). One that names a series outside the security's current
      // program is stored as NULL and the ledger reports the row.
      const bondInstrumentId = await restoredSeries(
        manager,
        action.userId,
        legBefore.securityId,
        legBefore.bondInstrumentId,
      );
      await manager.update(
        InvestmentTransaction,
        { id: legBefore.id, userId: action.userId },
        {
          accountId: legBefore.accountId,
          securityId: legBefore.securityId ?? null,
          bondInstrumentId,
          action: legBefore.action,
          transactionDate: legBefore.transactionDate,
          quantity: legBefore.quantity ?? 0,
          price: legBefore.price ?? null,
          commission: legBefore.commission ?? 0,
          totalAmount: legBefore.totalAmount ?? 0,
          description: legBefore.description ?? null,
          linkedTransactionId: legBefore.linkedTransactionId ?? null,
        },
      );
      accountIds.add(legBefore.accountId);
    }

    // Rebuild holdings for every account either leg moved out of or into.
    const moved: MovedAccountId[] = [];
    for (const accountId of accountIds) {
      moved.push(await this.rebuildHoldings(action.userId, accountId, manager));
    }

    // A restore that leaves a removal the account cannot cover is refused here,
    // and the transaction of the undo rolls back with it.
    await bondGuard.verify(legs.map((leg) => leg.id));
    await grantGuard.verify();
    await closedLedgers.verify();
    return moved;
  }

  private async undoInvestmentCreate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.entityId) return [];

    const invTx = await manager.findOne(InvestmentTransaction, {
      where: { id: action.entityId, userId: action.userId },
    });
    if (!invTx) return [];

    // A security transfer is two linked legs (TRANSFER_OUT <-> TRANSFER_IN);
    // undoing the create must remove both so holdings can't be left half-moved.
    const linkedTx = invTx.linkedTransactionId
      ? await manager.findOne(InvestmentTransaction, {
          where: { id: invTx.linkedTransactionId, userId: action.userId },
        })
      : null;

    // An employee option exercise is one entry of several rows
    // (docs/specs/stock-options.md section 8): undoing its create removes
    // them all. The create is recorded under its OPTION_EXERCISE row, but a
    // redo of a delete is recorded under whichever row the person deleted (a
    // BUY, SELL or MISC_EXPENSE leg too), so the group is found from any row.
    const group = await findEmployeeExerciseGroup(
      manager,
      action.userId,
      invTx,
    );
    const legs = group
      ? [invTx, ...group.filter((row) => row.id !== invTx.id)]
      : linkedTx
        ? [invTx, linkedTx]
        : [invTx];
    const accountIds = new Set<string>();
    const moved = new Set<MovedAccountId>();

    // Lock order (docs/concurrency-and-idempotency.md section 5), as
    // InvestmentTransactionsService.remove: the holdings advisory lock first,
    // then the investment rows, then the cash rows. A row another request
    // changed since the read (an account move included) is refused with the
    // changed-row error; the rest of the undo works from the locked rows.
    // With the stock legs of an option's exercises, in any account, which
    // the SO-6 sync in the rebuild may re-derive.
    await lockHoldingScope(manager, [
      ...legs.map((leg) => leg.accountId),
      ...(await exerciseLegAccountIds(manager, action.userId, legs)),
    ]);
    const closedLedgers = await beginClosedLedgerGuard(manager, action.userId);
    const lockedLegs = new Map<
      string,
      Awaited<ReturnType<typeof lockUnchangedInvestmentRow>>
    >();
    for (const leg of [...legs].sort((a, b) => a.id.localeCompare(b.id))) {
      lockedLegs.set(
        leg.id,
        await lockUnchangedInvestmentRow(manager, action.userId, leg),
      );
    }
    const lockedRows = [...lockedLegs.values()];

    await assertSecuritiesActiveIn(
      manager,
      action.userId,
      lockedRows.map((leg) => leg.securityId),
    );

    // Undoing a create deletes the rows: refused when that leaves a removal of
    // a program-linked security uncovered (INV-BOND-007).
    const bondGuard = await beginBondWriteGuard(
      manager,
      action.userId,
      lockedRows.map((leg) => leg.securityId),
    );
    // Nor may removing the rows make an employee option grant's
    // over-exercise worse (docs/specs/stock-options.md 8): the history can
    // have changed since the create (a status change, a grant or an import
    // records no entry), so a vest the undo deletes may now carry an
    // exercise.
    const grantGuard = await beginGrantExerciseGuard(
      manager,
      action.userId,
      lockedRows,
    );

    // INV-RECONCILE-001: the cash rows go with the create, so a reconciled one
    // refuses the undo before anything is written. The ids come from the
    // locked rows. A cash row the lock did not return is gone (it is the same
    // owner's row as the investment row), so it is skipped below as before,
    // never deleted unchecked.
    const cashIds = lockedRows.flatMap((leg) =>
      leg.transactionId ? [leg.transactionId] : [],
    );
    const lockedCash = await lockTransactionRows(
      manager,
      cashIds,
      action.userId,
    );
    await assertReconciledRowsMutable(manager, action.userId, [
      ...lockedCash.values(),
    ]);

    for (const leg of legs) {
      const locked = lockedLegs.get(leg.id)!;
      accountIds.add(locked.accountId);

      // Delete linked cash transaction
      const cashId = locked.transactionId;
      if (cashId && lockedCash.has(cashId)) {
        const cashTx = await manager.findOne(Transaction, {
          where: { id: cashId, userId: action.userId },
        });
        if (cashTx) {
          await manager.query(
            `DELETE FROM transaction_tags WHERE transaction_id = $1`,
            [cashTx.id],
          );
          await manager.remove(cashTx);
          moved.add(
            await this.recalculateBalance(
              action.userId,
              cashTx.accountId,
              manager,
            ),
          );
        }
      }
    }

    // Break the mutual link before deleting so neither row's self-FK points at
    // a row that is about to disappear; a stock leg's mark goes with its link.
    for (const leg of legs) {
      if (lockedLegs.get(leg.id)!.linkedTransactionId) {
        await manager.update(InvestmentTransaction, leg.id, {
          linkedTransactionId: null,
          exerciseLeg: false,
        });
        leg.linkedTransactionId = null;
        leg.exerciseLeg = false;
      }
    }

    for (const leg of legs) {
      await manager.remove(leg);
    }

    // Rebuild holdings for every affected account.
    for (const accountId of accountIds) {
      moved.add(await this.rebuildHoldings(action.userId, accountId, manager));
    }

    await bondGuard.verify();
    await grantGuard.verify();
    await closedLedgers.verify();
    return [...moved];
  }

  private async undoInvestmentDelete(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.beforeData) return [];

    // The transfer-create afterData (fed here on redo) is the nested
    // {transferOut, transferIn} shape; normalize it to the flat
    // leg + linkedTransferLeg shape used by the delete beforeData.
    const raw = action.beforeData;
    const before = raw.transferOut
      ? { ...raw.transferOut, linkedTransferLeg: raw.transferIn }
      : raw;
    const linkedLeg = before.linkedTransferLeg as
      Record<string, any> | undefined;
    // An employee option exercise's other rows (docs/specs/stock-options.md
    // section 8), each with the cash row and lines it carried.
    const groupLegs = (before.linkedGroupLegs ?? []) as Record<string, any>[];

    // The holdings lock before the first row lock, as every investment write
    // takes it (`common/db/locks.ts`): the cash row below locks `accounts`.
    const restoredLegs = [
      before,
      ...(linkedLeg ? [linkedLeg] : []),
      ...groupLegs,
    ];
    await lockHoldingScope(manager, [
      ...restoredLegs.map((leg) => leg.accountId as string),
      ...(await exerciseLegAccountIds(manager, action.userId, restoredLegs)),
    ]);
    const closedLedgers = await beginClosedLedgerGuard(manager, action.userId);
    await assertSecuritiesActiveIn(manager, action.userId, [
      before.securityId,
      linkedLeg?.securityId,
      ...groupLegs.map((leg) => leg.securityId),
    ]);
    const bondGuard = await beginBondWriteGuard(manager, action.userId, [
      before.securityId,
      linkedLeg?.securityId,
      ...groupLegs.map((leg) => leg.securityId),
    ]);
    // The history can have changed since the delete (a status change, a
    // grant or an import records no entry): each restored row is held to the
    // employee option type rule, and the restore may not make a grant's
    // over-exercise worse (docs/specs/stock-options.md 8).
    const restoredRows = [
      before,
      ...(linkedLeg ? [linkedLeg] : []),
      ...groupLegs,
    ];
    await this.assertRestoredOptionRows(manager, action.userId, restoredRows);
    const grantGuard = await beginGrantExerciseGuard(
      manager,
      action.userId,
      restoredRows,
    );

    // Re-insert linked cash transaction first (investment_transactions.transaction_id references it)
    const moved = new Set<MovedAccountId>();
    if (before.linkedCashTransaction) {
      moved.add(
        await this.reinsertInvestmentCash(
          manager,
          action.userId,
          before.linkedCashTransaction,
        ),
      );
    }
    // An exercise's stock leg carries the pair's cash row.
    if (linkedLeg?.linkedCashTransaction) {
      moved.add(
        await this.reinsertInvestmentCash(
          manager,
          action.userId,
          linkedLeg.linkedCashTransaction,
        ),
      );
    }

    // Re-insert the investment transaction
    // Only reference the cash transaction FK if we actually restored it above;
    // older action history records may not have linkedCashTransaction captured.
    const restoredTransactionId = before.linkedCashTransaction
      ? (before.transactionId ?? null)
      : null;
    await this.reinsertInvestmentTransaction(
      manager,
      action.userId,
      before,
      restoredTransactionId,
    );

    // Restore the paired transfer leg and the mutual link between the two legs.
    // The self-FK is set after both rows exist to avoid an ordering violation.
    if (linkedLeg) {
      await this.reinsertInvestmentTransaction(
        manager,
        action.userId,
        linkedLeg,
        linkedLeg.linkedCashTransaction
          ? (linkedLeg.transactionId ?? null)
          : null,
      );
      await manager.update(InvestmentTransaction, before.id, {
        linkedTransactionId: linkedLeg.id,
      });
      await manager.update(InvestmentTransaction, linkedLeg.id, {
        linkedTransactionId: before.id,
      });
    }

    // The employee exercise's other rows, then every row's link as it was:
    // the self-FK is set once all of them exist.
    for (const leg of groupLegs) {
      if (leg.linkedCashTransaction) {
        moved.add(
          await this.reinsertInvestmentCash(
            manager,
            action.userId,
            leg.linkedCashTransaction,
          ),
        );
      }
      await this.reinsertInvestmentTransaction(
        manager,
        action.userId,
        leg,
        leg.linkedCashTransaction ? (leg.transactionId ?? null) : null,
      );
    }
    if (groupLegs.length > 0) {
      for (const row of [before, ...groupLegs]) {
        await manager.update(
          InvestmentTransaction,
          { id: row.id, userId: action.userId },
          { linkedTransactionId: row.linkedTransactionId ?? null },
        );
      }
    }

    // Rebuild holdings for every affected account.
    const accountIds = new Set<string>([before.accountId]);
    if (linkedLeg) accountIds.add(linkedLeg.accountId);
    for (const leg of groupLegs) accountIds.add(leg.accountId);
    for (const accountId of accountIds) {
      moved.add(await this.rebuildHoldings(action.userId, accountId, manager));
    }

    await bondGuard.verify([
      before.id,
      ...(linkedLeg ? [linkedLeg.id] : []),
      ...groupLegs.map((leg) => leg.id),
    ]);
    await grantGuard.verify();
    await closedLedgers.verify();
    return [...moved];
  }

  /**
   * Refuse restoring a row onto a security on the wrong side of the employee
   * option type rule (`assertOptionEventSecurity`, spec 8): an `OPTION_*`
   * row on a security that is no longer an `EMPLOYEE_OPTION`, or any other
   * row on one that has become one (a file import types an untyped security
   * from its events and records no history entry). Reads only, before the
   * restore writes. The expiry is not judged again: the row goes back as it
   * was, as an edit that resends a stored date is no new decision.
   */
  private async assertRestoredOptionRows(
    manager: EntityManager,
    userId: string,
    rows: readonly Record<string, any>[],
  ): Promise<void> {
    for (const row of rows) {
      await assertOptionEventSecurity(
        manager,
        userId,
        row.action,
        row.securityId,
      );
    }
  }

  /** The cash row of a deleted investment row, back as it was; returns its account. */
  private async reinsertInvestmentCash(
    manager: EntityManager,
    userId: string,
    cashTx: Record<string, any>,
  ): Promise<MovedAccountId> {
    await manager.query(
      `INSERT INTO transactions (id, user_id, account_id, transaction_date, amount, currency_code, exchange_rate,
        description, status, is_transfer, created_at, original_amount, original_currency_code,
        amount_is_provisional)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        cashTx.id,
        userId,
        cashTx.accountId,
        cashTx.transactionDate,
        cashTx.amount,
        cashTx.currencyCode,
        restoredExchangeRate(cashTx.exchangeRate),
        cashTx.description ?? null,
        cashTx.status ?? "UNRECONCILED",
        cashTx.isTransfer ?? false,
        cashTx.createdAt ?? new Date(),
        cashTx.originalAmount ?? null,
        cashTx.originalCurrencyCode ?? null,
        cashTx.amountIsProvisional ?? false,
      ],
    );
    return this.recalculateBalance(userId, cashTx.accountId, manager);
  }

  private async reinsertInvestmentTransaction(
    manager: EntityManager,
    userId: string,
    data: Record<string, any>,
    transactionId: string | null,
  ): Promise<void> {
    // INV-BOND-007: the snapshot's series goes back as it was, never inferred;
    // one outside the security's current program is stored as NULL.
    const bondInstrumentId = await restoredSeries(
      manager,
      userId,
      data.securityId,
      data.bondInstrumentId,
    );
    // linked_transaction_id is intentionally not set here; for a transfer it is
    // restored by the caller once both legs exist, and for a single leg the
    // original delete already nulled the survivor's pointer.
    // ON CONFLICT DO NOTHING keeps the reinsert idempotent: a client retry or a
    // partial-residue id collision must not abort the whole undo/redo with a
    // duplicate-key error. price preserves NULL (a leg with no price differs
    // from a 0-cost leg in cost-basis replays) and exchange_rate is restored so
    // undeleting a foreign-currency transaction doesn't reset its rate to 1.
    // The income category goes back when it still stands (the person's own
    // Income category, on an action that takes one), else the row has none.
    const incomeCategoryId = await restorableIncomeCategoryId(manager, userId, {
      action: data.action,
      incomeCategoryId: data.incomeCategoryId,
    });
    const inserted = returnedRows<{ id: string }>(
      await manager.query(
        `INSERT INTO investment_transactions (id, user_id, account_id, transaction_id, security_id,
        funding_account_id, action, transaction_date, quantity, price, commission, total_amount, exchange_rate, description, created_at,
        bond_instrument_id, income_category_id, basis_adjustment, exercise_leg, recorded_price_currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
        [
          data.id,
          userId,
          data.accountId,
          transactionId,
          data.securityId ?? null,
          data.fundingAccountId ?? null,
          data.action,
          data.transactionDate,
          data.quantity ?? 0,
          data.price ?? null,
          data.commission ?? 0,
          data.totalAmount ?? 0,
          data.exchangeRate ?? 1,
          data.description ?? null,
          data.createdAt ?? new Date(),
          bondInstrumentId,
          incomeCategoryId,
          // An exercise's stock leg: re-derived by the rebuild that follows
          // (SO-6), restored here so the row is whole in between.
          data.basisAdjustment ?? null,
          // Whether the row is a stock leg (spec 6.3); its link is restored
          // by the caller once its partner exists, as for a transfer.
          data.exerciseLeg === true,
          data.recordedPriceCurrency ?? null,
        ],
      ),
    );
    // The row's charge lines travel with it, and `commission` is their sum
    // (INV-CHARGE-001). Only for a row this call wrote: one already there
    // (a retry) keeps the lines it has.
    if (inserted.length > 0) {
      await restoreInvestmentCharges(manager, userId, {
        id: data.id,
        action: data.action,
        commission: data.commission,
        charges: data.charges,
      });
    }
  }

  // --- Bulk transaction undo ---

  /**
   * Returns the accounts whose balance was recomputed, for the after-commit
   * net-worth recompute the forward bulk write also dispatches.
   */
  private async undoBulkTransaction(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    switch (action.action) {
      case "bulk_delete":
        return this.undoBulkDelete(action, manager);
      case "bulk_update":
        return this.undoBulkUpdate(action, manager);
      default:
        throw new ConflictException(
          tr(
            "errors.actionHistory.unsupportedBulkAction",
            `Unsupported bulk action: ${action.action}`,
            { action: action.action },
          ),
        );
    }
  }

  private async undoBulkDelete(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.beforeData || !Array.isArray(action.beforeData.transactions))
      return [];

    // Every row is checked before the first write.
    for (const txData of action.beforeData.transactions) {
      assertDeletedRowRestorable(txData, false);
    }

    const accountIds = new Set<string>();

    for (const txData of action.beforeData.transactions) {
      await manager.query(
        // category-fit-ok: the undo restores the rows as their history recorded them
        `INSERT INTO transactions (id, user_id, account_id, transaction_date, amount, currency_code, exchange_rate,
          payee_id, payee_name, category_id, description, reference_number, status, is_split,
          is_transfer, linked_transaction_id, created_at, original_amount, original_currency_code,
          amount_is_provisional)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         ON CONFLICT (id) DO NOTHING`,
        [
          txData.id,
          action.userId,
          txData.accountId,
          txData.transactionDate,
          txData.amount,
          txData.currencyCode,
          restoredExchangeRate(txData.exchangeRate),
          txData.payeeId ?? null,
          txData.payeeName ?? null,
          txData.categoryId ?? null,
          txData.description ?? null,
          txData.referenceNumber ?? null,
          txData.status ?? "UNRECONCILED",
          txData.isSplit ?? false,
          txData.isTransfer ?? false,
          txData.linkedTransactionId ?? null,
          txData.createdAt ?? new Date(),
          txData.originalAmount ?? null,
          txData.originalCurrencyCode ?? null,
          txData.amountIsProvisional ?? false,
        ],
      );
      accountIds.add(txData.accountId);
    }

    const moved: MovedAccountId[] = [];
    for (const accountId of accountIds) {
      moved.push(
        await this.recalculateBalance(action.userId, accountId, manager),
      );
    }
    return moved;
  }

  private async undoBulkUpdate(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    if (!action.beforeData || !Array.isArray(action.beforeData.transactions))
      return [];

    // INV-RECONCILE-001: the restore rewrites every row's status and fields
    // (redo reaches here too, via `executeRedo`), so a reconciled locked row
    // refuses the whole batch, as the single-row undo does. Locked first, and
    // checked before the first write. Split parents (a recategorized parent,
    // the parent of a transfer line the batch wrote) are locked on their own
    // before the rest, the by-role order of `common/db/locks.ts`; which ids
    // are parents is read without a lock, as the bulk update reads it.
    // A category the undo restores (a row's, or a split line's) is written
    // under the shared category-owner lock, before every row lock.
    if (
      action.beforeData.transactions.some(
        (txData: Record<string, unknown>) =>
          "categoryId" in txData ||
          (Array.isArray(txData.splits) &&
            txData.splits.some(
              (split: Record<string, unknown>) => "categoryId" in split,
            )),
      )
    ) {
      await lockCategoryOwnerShared(manager, action.userId);
    }
    const ids: string[] = action.beforeData.transactions.map(
      (txData: { id: string }) => txData.id,
    );
    const parentIds = (
      (await manager.query(
        `SELECT id FROM transactions
          WHERE id = ANY($1) AND user_id = $2 AND is_split = true`,
        [ids, action.userId],
      )) as { id: string }[]
    ).map((row) => row.id);
    const lockedParents = await lockTransactionRows(
      manager,
      parentIds,
      action.userId,
    );
    const locked = new Map([
      ...lockedParents,
      ...(await lockTransactionRows(
        manager,
        ids.filter((id) => !lockedParents.has(id)),
        action.userId,
      )),
    ]);
    await assertReconciledRowsMutable(manager, action.userId, [
      ...locked.values(),
    ]);

    // A split line's recorded tags (a bulk tag change under a line filter,
    // issue #3031) are restored whole or not at all: a tag deleted since
    // refuses the undo before anything is written.
    await this.assertTagsStillExist(
      manager,
      action.userId,
      action.beforeData.transactions.flatMap(
        (txData: Record<string, unknown>) =>
          Array.isArray(txData.splits)
            ? txData.splits.flatMap((split: Record<string, unknown>) =>
                Array.isArray(split.tagIds) ? (split.tagIds as string[]) : [],
              )
            : [],
      ),
    );

    // Decided for every row before the first write of the batch.
    const afterById = new Map<string, Record<string, any>[]>();
    for (const row of Array.isArray(action.afterData?.transactions)
      ? action.afterData.transactions
      : []) {
      afterById.set(row.id, [...(afterById.get(row.id) ?? []), row]);
    }
    const restoreStatusIds = new Set<string>();
    const voidCrossingIds: string[] = [];
    for (const txData of action.beforeData.transactions) {
      const row = locked.get(txData.id);
      if (!row) continue;
      if (
        !shouldRestoreStatus(
          txData,
          // The recorder may append partner entries after the selected rows.
          Object.assign({}, ...(afterById.get(txData.id) ?? [])),
          row.status,
        )
      ) {
        continue;
      }
      restoreStatusIds.add(txData.id);
      if (
        row.isSplit &&
        (txData.status === "VOID") !== (row.status === "VOID")
      ) {
        voidCrossingIds.push(txData.id);
      }
    }
    await assertBulkVoidCrossingsHaveNoInvestmentLines(
      manager,
      action.userId,
      voidCrossingIds,
    );

    const accountIds = new Set<string>();

    for (const txData of action.beforeData.transactions) {
      const updateFields: Record<string, any> = {};
      const fieldKeys = [
        "accountId",
        "transactionDate",
        "amount",
        "payeeId",
        "payeeName",
        "categoryId",
        "description",
      ];
      for (const key of fieldKeys) {
        if (key in txData) {
          updateFields[key] = txData[key];
        }
      }
      if (restoreStatusIds.has(txData.id)) updateFields.status = txData.status;

      if (Object.keys(updateFields).length > 0) {
        await manager.update(Transaction, txData.id, updateFields);
      }

      // Restore tags if captured
      if (Array.isArray(txData.tagIds)) {
        await manager.query(
          `DELETE FROM transaction_tags WHERE transaction_id = $1`,
          [txData.id],
        );
        for (const tagId of txData.tagIds) {
          await manager.query(
            `INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [txData.id, tagId],
          );
        }
      }

      // Restore split-line categories and tags where captured (a bulk
      // recategorization, a bulk tag change under a line filter, issue #3031);
      // a line records only the keys the batch wrote. transaction_splits has
      // no user_id, so each write is scoped through its parent transaction
      // (invariant I3, docs/specs/split-bulk-update.md).
      if (Array.isArray(txData.splits)) {
        for (const split of txData.splits) {
          if (Array.isArray(split.tagIds)) {
            await this.restoreBulkSplitLineTags(
              manager,
              action.userId,
              split.id,
              split.tagIds,
            );
          }
          if (!("categoryId" in split)) continue;
          await manager.query(
            // category-fit-ok: the undo restores the lines as their history recorded them
            `UPDATE transaction_splits SET category_id = $1
              WHERE id = $2
                AND EXISTS (
                  SELECT 1 FROM transactions t
                   WHERE t.id = transaction_splits.transaction_id
                     AND t.user_id = $3
                )`,
            [split.categoryId ?? null, split.id, action.userId],
          );
        }
      }

      // A partner row recorded without its account (its row was not read at
      // the time) is recomputed in the account the locked row sits in.
      const accountId = txData.accountId ?? locked.get(txData.id)?.accountId;
      if (accountId) accountIds.add(accountId);
    }

    const moved: MovedAccountId[] = [];
    for (const accountId of accountIds) {
      moved.push(
        await this.recalculateBalance(action.userId, accountId, manager),
      );
    }
    return moved;
  }

  /**
   * Put back the tags a bulk tag change recorded for one split line, scoped
   * through the line's parent (invariant I3). The caller has refused a tag
   * deleted since (`assertTagsStillExist`); a line deleted since (its split
   * set resent) gets nothing, as its recorded category does.
   */
  private async restoreBulkSplitLineTags(
    manager: EntityManager,
    userId: string,
    splitId: string,
    tagIds: readonly string[],
  ): Promise<void> {
    await manager.query(
      `DELETE FROM transaction_split_tags stt
        USING transaction_splits s, transactions t
        WHERE stt.transaction_split_id = $1
          AND s.id = stt.transaction_split_id
          AND t.id = s.transaction_id
          AND t.user_id = $2`,
      [splitId, userId],
    );
    if (tagIds.length === 0) return;
    await manager.query(
      `INSERT INTO transaction_split_tags (transaction_split_id, tag_id)
       SELECT s.id, tg.id
         FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
         JOIN tags tg ON tg.id = ANY($3::uuid[]) AND tg.user_id = $2
        WHERE s.id = $1 AND t.user_id = $2
       ON CONFLICT DO NOTHING`,
      [splitId, userId, [...tagIds]],
    );
  }

  // --- Bond links and the engine's prices ---

  /**
   * The securities an investment-transaction entry touched, from its snapshots
   * (the row, and the other leg of a transfer).
   */
  private investmentSecurityIds(action: ActionHistory): string[] {
    const ids = new Set<string>();
    for (const snapshot of [action.beforeData, action.afterData]) {
      if (!snapshot) continue;
      for (const row of [
        snapshot,
        snapshot.linkedTransferLeg,
        ...((snapshot.linkedGroupLegs as unknown[] | undefined) ?? []),
      ]) {
        const id = (row as Record<string, unknown> | undefined)?.securityId;
        if (typeof id === "string") ids.add(id);
      }
    }
    return [...ids];
  }

  /**
   * Before an undo or redo of a security edit (or of its deletion) writes the
   * recorded state back, the bond link in that state is held to the rules of a
   * normal edit: the instrument exists, the security is of type BOND and in the
   * instrument's currency (`findBondLinkProblem`, the check `SecuritiesService`
   * runs). A state that is no longer valid refuses the undo with a code and
   * writes nothing. A link that changes also deletes the engine's prices of the
   * old one, inside this transaction under the recompute lock; the new link is
   * priced after the commit.
   */
  private async guardSecurityLinkRestore(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<UndoSideEffects> {
    const target = action.beforeData as Record<string, any> | null;
    if (!target || !action.entityId) return NOTHING_AFTER_COMMIT;
    const lower = (v: unknown) =>
      typeof v === "string" ? v.toLowerCase() : (v ?? null);

    if (action.action === "delete") {
      // Re-inserting a deleted security: its recorded link is checked as is.
      const link = lower(target.bondProgramId) as string | null;
      if (!link) return NOTHING_AFTER_COMMIT;
      await this.assertRestorableLink(manager, link, target);
      return {
        settledScheduleIds: [],
        bondRecomputeSecurityIds: [action.entityId],
      };
    }
    if (action.action !== "update") return NOTHING_AFTER_COMMIT;
    // A snapshot that names none of the three fields a link depends on cannot
    // change whether the link is valid.
    if (
      !["bondProgramId", "securityType", "currencyCode"].some(
        (k) => k in target,
      )
    ) {
      return NOTHING_AFTER_COMMIT;
    }

    // A restored link may delete the engine's rows under the recompute lock
    // (`clearEnginePrices`): that advisory lock comes before the row lock, the
    // order every writer uses (`common/db/locks.ts`).
    if ("bondProgramId" in target) {
      await acquireAdvisoryLock(
        manager,
        LockScope.BondPriceRecompute,
        action.entityId,
      );
    }
    // Before the row lock too: `restoreSecurity` records a changed currency on
    // the trades. A snapshot without one leaves the currency as it is.
    if ("currencyCode" in target) {
      await lockTradesForCurrencyChange(
        manager,
        action.userId,
        action.entityId,
      );
    }
    const rows: Array<{
      bond_program_id: string | null;
      security_type: string | null;
      currency_code: string;
    }> = await manager.query(
      `SELECT bond_program_id, security_type, currency_code
         FROM securities
        WHERE id = $1 AND user_id = $2
        FOR UPDATE`,
      [action.entityId, action.userId],
    );
    const current = rows[0];
    if (!current) return NOTHING_AFTER_COMMIT;

    const has = (key: string) => key in target && target[key] !== undefined;
    const link = has("bondProgramId")
      ? (lower(target.bondProgramId) as string | null)
      : (lower(current.bond_program_id) as string | null);
    const securityType = has("securityType")
      ? (target.securityType ?? null)
      : current.security_type;
    const currencyCode = has("currencyCode")
      ? target.currencyCode
      : current.currency_code;
    const linkChanged =
      link !== (lower(current.bond_program_id) as string | null);

    if (
      link &&
      (linkChanged ||
        securityType !== current.security_type ||
        currencyCode !== current.currency_code)
    ) {
      await this.assertRestorableLink(manager, link, {
        securityType,
        currencyCode,
      });
    }
    if (!linkChanged) return NOTHING_AFTER_COMMIT;

    const { accountIds } = await this.bondPrices().clearEnginePrices(
      manager,
      action.userId,
      action.entityId,
    );
    // INV-BOND-007: the restored link owns the series its rows name.
    await clearForeignSeries(manager, action.userId, action.entityId, link);
    return {
      settledScheduleIds: [],
      bondClearedAccountIds: accountIds,
      bondRecomputeSecurityIds: link ? [action.entityId] : [],
    };
  }

  /**
   * Write a security back from its snapshot. An edit's undo or redo repairs a
   * coin's or a new GIC's prices as the edit itself does (`clearPricesAfterEdit`).
   */
  private async restoreSecurity(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<PriceRepair | null> {
    const { entityId, userId } = action;
    if (action.action !== "update" || !entityId) {
      // An undone creation and a redone deletion delete the security, and its
      // terms with it: the locks SecuritiesService.remove takes, in its order.
      if (action.action === "create" && entityId) {
        const locked = await lockPricedSecurity(manager, userId, entityId);
        if (isGicSecurityType(locked?.securityType)) {
          await this.termDeposits().lockTerms(manager, userId);
        }
      }
      await this.undoSimpleEntity(action, manager, Security, "securities");
      await this.restoreTermDeposit(action, manager);
      return null;
    }
    const before = await lockPricedSecurity(manager, userId, entityId);
    const replayed = {
      ...action,
      beforeData:
        action.beforeData &&
        replayedSecurityEdit(
          action.beforeData,
          action.afterData,
          before?.securityType ?? null,
        ),
    };
    await this.undoSimpleEntity(replayed, manager, Security, "securities");
    await this.restoreTermDeposit(action, manager);
    const after = await lockPricedSecurity(manager, userId, entityId);
    if (!before || !after) return null;
    await recordTradePriceCurrency(manager, userId, entityId, before, after);
    const repair = await clearPricesAfterEdit(manager, entityId, before, after);
    // Joins this transaction, as the edit itself does (INV-GIC-003).
    if (repair?.cleared && becameGic(before, after)) {
      await this.securityPrices().rederiveTradePrices(entityId);
    }
    return repair;
  }

  /**
   * A GIC's contract terms go back with the security, after it, since they
   * depend on the type it has then. An entry that changed neither the terms nor
   * the type leaves them alone.
   */
  private async restoreTermDeposit(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<void> {
    if (action.action === "create" || !action.entityId) return;
    const from = action.afterData ?? {};
    const to = action.beforeData ?? {};
    if (action.action === "update") {
      const typeChanged =
        "securityType" in from &&
        "securityType" in to &&
        (from.securityType ?? null) !== (to.securityType ?? null);
      const termsChanged =
        !!from.termDeposit !== !!to.termDeposit ||
        (!!from.termDeposit &&
          !sameTermDepositTerms(from.termDeposit, to.termDeposit));
      if (!typeChanged && !termsChanged) return;
    } else if (!to.termDeposit) {
      return;
    }
    await this.termDeposits().restore(
      manager,
      action.userId,
      action.entityId,
      to.termDeposit,
    );
  }

  /** After the commit of an undo or redo (INV-CACHE-001): never inside it. */
  private publishPriceRepair(userId: string, effects: UndoAfterCommit): void {
    if (!effects.priceRepair) return;
    try {
      this.securityPrices().repriceAfterEdit(userId, effects.priceRepair);
    } catch (error) {
      this.logger.warn(
        `Repricing a security after an undo failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async assertRestorableLink(
    manager: EntityManager,
    bondProgramId: string,
    state: Record<string, any>,
  ): Promise<void> {
    const problem = await findBondLinkProblem(manager, {
      bondProgramId,
      currencyCode: state.currencyCode,
      securityType: state.securityType,
    });
    if (problem) {
      throw new ConflictException(
        tr(
          "errors.bonds.UNDO_LINK_INVALID",
          "This change cannot be undone because the bond link it would restore is no longer valid",
        ),
      );
    }
  }

  /**
   * After the commit of an undo or redo (INV-CACHE-001), never inside it, so a
   * rollback leaves nothing queued: every account the undo moved has its
   * net-worth snapshots recomputed, the dispatch every forward write makes
   * (`TransactionsService`, `InvestmentTransactionsService`,
   * `TransactionRulesRunService.run`). A failure here is logged, never
   * reported as a failed undo: the undo has committed, and
   * `sweepStaleSnapshots` repairs a recompute that never ran.
   */
  private recomputeMovedAccounts(
    userId: string,
    effects: UndoAfterCommit,
  ): void {
    // A snapshot recorded before it carried the row's account names none.
    const moved = (effects.movedAccountIds ?? []).filter(
      (accountId) => typeof accountId === "string" && accountId !== "",
    );
    if (moved.length === 0) return;
    try {
      const netWorth = this.moduleRef.get(NetWorthService, { strict: false });
      for (const accountId of new Set(moved)) {
        netWorth.triggerDebouncedRecalc(accountId, userId);
      }
    } catch (error) {
      this.logger.warn(
        `Net-worth recompute after an undo failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** After the commit of an undo or redo (INV-CACHE-001): never inside it. */
  private async publishBondEffects(
    userId: string,
    effects: UndoAfterCommit,
  ): Promise<void> {
    const cleared = effects.bondClearedAccountIds ?? [];
    const ids = effects.bondRecomputeSecurityIds ?? [];
    if (cleared.length === 0 && ids.length === 0) return;
    try {
      const bond = this.bondPrices();
      if (cleared.length > 0) bond.publishClearedPrices(userId, cleared);
      if (ids.length > 0) await bond.recomputeLinkedSecurities(userId, ids);
    } catch (error) {
      this.logger.warn(
        `Bond price recompute after an undo failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * An account edit's undo or redo restores what the user edited and never
   * what is derived (A26-H06): the derived and lifecycle columns are left out,
   * a restored opening balance recomputes `current_balance` from the ledger
   * under the balance-write lock, and a loan's template-coupled change is
   * refused rather than restored without its reprice and relink.
   *
   * Returns the account when the restore changed a figure its net-worth
   * snapshots are computed from (the opening balance, the acquisition date),
   * for the after-commit recompute the forward edit also dispatches
   * (`AccountsService.update`). A delete's undo returns the restored account:
   * the delete took its snapshots with it (ON DELETE CASCADE), so without the
   * recompute its net-worth history waits for the next read that fills an
   * account with none. A create's undo removes the account and returns none.
   */
  private async undoAccount(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<MovedAccountId[]> {
    // INV-CRYPTO-001: a replayed type and currency agree, checked before the
    // write in this transaction (a create's undo deletes and needs none).
    await assertUndoCurrencyKind(action, manager, "account");
    if (action.action === "create" && action.entityId) {
      // Also a delete's redo: the account goes again, so its id leaves the
      // widget settings again. One way: the redo of an undone create restores
      // the account but does not put it back into any widget's selection.
      await stripAccountIdsFromWidgetConfig(manager, action.userId, [
        action.entityId,
      ]);
    }
    if (action.action === "delete") {
      // Not columns: the widget settings a delete took the id out of, and the
      // retirement plan memberships its cascade removed.
      const {
        widgetConfigRefs,
        retirementPlanAccounts: _memberships,
        ...snapshot
      } = action.beforeData ?? {};
      await this.undoSimpleEntity(
        { ...action, beforeData: snapshot },
        manager,
        Account,
        "accounts",
      );
      if (action.entityId && Array.isArray(widgetConfigRefs)) {
        await restoreAccountIdInWidgetConfig(
          manager,
          action.userId,
          action.entityId,
          widgetConfigRefs,
        );
      }
      if (action.entityId) {
        // A redo records the account's rows as they are then, dates
        // included (`redoPlanLinks`), before its cascade takes them again,
        // so the next undo restores those.
        await restoreAccountPlanMemberships(
          manager,
          action.userId,
          action.entityId,
          planMembershipsOf(action.beforeData),
        );
      }
      return action.entityId ? [movedAccount(action.entityId)] : [];
    }
    if (action.action !== "update") {
      await this.undoSimpleEntity(action, manager, Account, "accounts");
      return [];
    }
    assertAccountEditUndoable(action);
    const beforeData = { ...(action.beforeData ?? {}) };
    for (const field of ACCOUNT_UNDO_DERIVED_FIELDS) delete beforeData[field];
    await this.undoSimpleEntity(
      { ...action, beforeData },
      manager,
      Account,
      "accounts",
    );
    if (!action.entityId) return [];
    const accountId = action.entityId;
    // An investment pair has one tax-advantaged flag, kept on both halves
    // (AccountsService.update), and the Tax Summary reads it on whichever
    // half a transfer touched (CT-7): a restored flag goes to the partner too,
    // or the halves would disagree.
    if (
      action.beforeData?.isTaxAdvantaged !== undefined &&
      action.beforeData.isTaxAdvantaged !== action.afterData?.isTaxAdvantaged
    ) {
      await manager.query(
        `UPDATE accounts p SET is_tax_advantaged = a.is_tax_advantaged
           FROM accounts a
          WHERE a.id = $1
            AND a.account_type = 'INVESTMENT'
            AND p.id = a.linked_account_id
            AND p.user_id = a.user_id`,
        [accountId],
      );
    }
    // The net-worth exclusion is one decision for the pair in the same way. An
    // undo gives the partner back what the edit found on it, which can differ:
    // a cash half excluded on its own before the pair was kept in step.
    if (
      action.beforeData?.excludeFromNetWorth !== undefined &&
      action.beforeData.excludeFromNetWorth !==
        action.afterData?.excludeFromNetWorth
    ) {
      await manager.query(
        `UPDATE accounts p
            SET exclude_from_net_worth =
                COALESCE($2::boolean, a.exclude_from_net_worth)
           FROM accounts a
          WHERE a.id = $1
            AND a.account_type = 'INVESTMENT'
            AND p.id = a.linked_account_id
            AND p.user_id = a.user_id`,
        [accountId, action.beforeData.pairedExcludeFromNetWorth ?? null],
      );
    }
    // A change is a value difference: the two snapshots may hold one amount
    // as "5000.00000000" and 5000, or one day with and without a time.
    const openingRestored =
      Number(action.beforeData?.openingBalance ?? 0) !==
      Number(action.afterData?.openingBalance ?? 0);
    const acquiredOn = (value: unknown) =>
      value === null || value === undefined ? null : String(value).slice(0, 10);
    const acquiredRestored =
      acquiredOn(action.beforeData?.dateAcquired) !==
      acquiredOn(action.afterData?.dateAcquired);
    if (openingRestored) {
      return [await this.recalculateBalance(action.userId, accountId, manager)];
    }
    // The balance is not derived from the acquisition date; its snapshots are.
    return acquiredRestored ? [movedAccount(accountId)] : [];
  }

  // --- Simple entity undo (categories, payees, tags, accounts) ---

  /**
   * A category delete's snapshot may carry `movedRows` (the rows a delete with
   * `reassignTo` moved). It is not a column, so it is stripped before the
   * re-insert; the rows still on the target are then moved back to the
   * restored category in the same transaction. An update's snapshot may carry
   * `descendantTax` (the descendants an "Apply to subcategories" edit
   * rewrote) and `clearedDescendants` (the descendants' marks and treatments
   * a move or type change cleared), each stripped and restored the same way.
   * A snapshot's tax form lines (`taxLines`, or the one link a snapshot from
   * before #3016 holds as three fields) are rows of `category_tax_lines`:
   * stripped too, and written back once the category row exists again.
   */
  private async undoCategory(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<void> {
    const moved =
      action.action === "delete" ? movedRowsOf(action.beforeData) : null;
    // A group, form, line or abbreviation the snapshot names may have gone
    // or been taken since; such a reference is dropped rather than failing
    // the whole undo on a foreign key or the unique index.
    const live = action.beforeData
      ? await withLiveCategoryReferences(
          manager,
          action.userId,
          action.entityId,
          action.beforeData,
        )
      : action.beforeData;
    // Undoing a create deletes the category, and its lines with it.
    const taxLines =
      action.action === "create" ? null : taxLinesOfSnapshot(live);
    const restoreTaxLines = async () => {
      if (taxLines && action.entityId) {
        await restoreCategoryTaxLines(
          manager,
          action.userId,
          action.entityId,
          taxLines,
        );
      }
    };
    if (!moved) {
      // An "Apply to subcategories" edit lists the descendants it rewrote; a
      // redo arrives here with the sides swapped, so the same list restores
      // the old fields on undo and the new ones on redo.
      const descendants =
        action.action === "update" ? descendantTaxOf(live) : null;
      // A move or type change lists the descendants' marks and treatments it
      // cleared; only its undo side does (a redo clears them again below).
      const cleared =
        action.action === "update" ? clearedDescendantsOf(live) : null;
      const {
        descendantTax: _descendantTax,
        clearedDescendants: _clearedDescendants,
        ...snapshot
      } = live ?? {};
      await this.undoSimpleEntity(
        { ...action, beforeData: live ? withoutTaxLineKeys(snapshot) : live },
        manager,
        Category,
        "categories",
      );
      await restoreTaxLines();
      if (descendants) {
        await restoreDescendantTax(manager, action.userId, descendants);
      }
      // After the type is restored (the trigger re-types the subtree), and
      // after `descendantTax`, which an edit captured after its own clear:
      // each value goes back only where the restored type takes it (CT-1).
      if (cleared) {
        await restoreClearedDescendants(manager, action.userId, cleared);
      }
      // An edit replayed back may restore a parent or a type, re-typing the
      // subtree: a budget mark or a tax treatment the restored type does not
      // take is cleared in the same transaction, as the edit itself clears
      // them (CT-1).
      if (action.action === "update" && action.entityId) {
        await clearUnfitBudgetMarks(manager, action.userId, action.entityId);
        await clearUnfitTaxTreatments(manager, action.userId, action.entityId);
      }
      return;
    }
    const { movedRows: _movedRows, ...snapshot } = live ?? {};
    await this.undoSimpleEntity(
      { ...action, beforeData: withoutTaxLineKeys(snapshot) },
      manager,
      Category,
      "categories",
    );
    await restoreTaxLines();
    if (action.entityId) {
      await moveListedRows(
        manager,
        action.userId,
        moved,
        moved.to,
        action.entityId,
        true,
      );
      await restorePlanKindCategories(
        manager,
        action.userId,
        moved,
        action.entityId,
      );
    }
  }

  /**
   * A payee's undo. Its abbreviations come back only where no other payee or
   * category took them since. Undoing a delete re-inserts the payee, then puts
   * the retirement plan kinds the delete cleared back on it, only where they
   * still name no payee (a compare-and-set: a kind given a payee since, or
   * deleted, is left alone). After a redo the list is the kinds that redo
   * cleared (`redoPlanLinks`), not the original delete's.
   */
  private async undoPayee(
    action: ActionHistory,
    manager: EntityManager,
  ): Promise<void> {
    const kinds =
      action.action === "delete" ? clearedPlanKindsOf(action.beforeData) : [];
    const { retirementPlanKinds: _kinds, ...snapshot } =
      action.beforeData ?? {};
    await this.undoSimpleEntity(
      {
        ...action,
        beforeData: await withLivePayeeAbbreviations(
          manager,
          action.userId,
          action.entityId,
          action.beforeData ? snapshot : action.beforeData,
        ),
      },
      manager,
      Payee,
      "payees",
    );
    if (action.entityId) {
      await movePlanKindPayees(
        manager,
        action.userId,
        null,
        action.entityId,
        kinds,
      );
    }
  }

  private async undoSimpleEntity(
    action: ActionHistory,
    manager: EntityManager,
    entityClass: any,
    tableName: string,
  ): Promise<void> {
    switch (action.action) {
      case "create":
        if (action.entityId) {
          if (tableName === "scheduled_transactions") {
            // Undoing a loan's creation deletes its payment schedule: clear
            // the loan's link explicitly rather than lean on ON DELETE SET NULL.
            await manager.update(
              Account,
              {
                userId: action.userId,
                scheduledTransactionId: action.entityId,
              },
              { scheduledTransactionId: null },
            );
          }
          if (tableName === "securities") {
            // The finder refused a nonzero position; a zero-quantity holding is
            // bookkeeping and goes first, as SecuritiesService.remove does.
            await manager.query(
              `DELETE FROM holdings h USING accounts a
                WHERE a.id = h.account_id AND a.user_id = $1 AND h.security_id = $2`,
              [action.userId, action.entityId],
            );
          }
          if (tableName === "tags") {
            // Same strip a direct delete does (the undo of a create and the
            // redo of a delete both land here): the schedules' tag_ids has no
            // foreign key, so a dead id would make posting the schedule fail.
            await stripTagFromSchedules(
              manager,
              action.userId,
              action.entityId,
            );
          }
          await manager.delete(entityClass, {
            id: action.entityId,
          });
        }
        break;
      case "update":
        if (action.entityId && action.beforeData) {
          const updateFields = this.replayableSnapshot(
            tableName,
            action.beforeData,
          );
          // Remove fields that shouldn't be directly updated
          delete updateFields.id;
          delete updateFields.userId;
          delete updateFields.createdAt;
          delete updateFields.updatedAt;

          // Filter out relation properties that can't be used in UPDATE queries.
          // Only keep fields whose snake_case names are in the ALLOWED_COLUMNS whitelist.
          const allowedCols = ALLOWED_COLUMNS[tableName];
          if (allowedCols) {
            for (const key of Object.keys(updateFields)) {
              const col = this.toSnakeCase(key);
              if (!allowedCols.has(col)) {
                delete updateFields[key];
              }
            }
          }

          if (Object.keys(updateFields).length > 0) {
            try {
              await manager.update(entityClass, action.entityId, updateFields);
            } catch (err) {
              // Restoring a type a holder no longer fits is refused like the
              // type change itself (docs/specs/transfer-categories.md 4.7).
              if (
                tableName === "categories" &&
                err instanceof QueryFailedError &&
                err.driverError?.constraint === "category_type_held"
              ) {
                throw new BadRequestException(
                  tr(
                    "errors.categories.undoTypeHeld",
                    "This category's earlier type cannot be restored: a transaction, a schedule or a setting that takes only an Income or Expense category uses it now.",
                  ),
                );
              }
              throw err;
            }
          }
        }
        break;
      case "delete":
        if (action.beforeData) {
          // Rows of other tables, each written back by its own restore.
          const {
            taxLineIds,
            splitHistory,
            termDeposit: _termDeposit,
            ...data
          } = this.replayableSnapshot(tableName, action.beforeData);
          // Ensure userId is set from the action
          data.userId = action.userId;
          await this.reinsertEntity(manager, tableName, data);
          if (tableName === "tags" && action.entityId) {
            await restoreTaxLinesRequiringTag(
              manager,
              action.userId,
              action.entityId,
              taxLineIds,
            );
          }
          if (tableName === "securities" && action.entityId) {
            await restoreSplitHistory(
              manager,
              action.userId,
              action.entityId,
              splitHistory,
            );
          }
          if (tableName === "budgets") {
            await restoreBudgetChildren(manager, action, (table, row) =>
              this.reinsertEntity(manager, table, row),
            );
          }
        }
        break;
      default:
        throw new ConflictException(
          tr(
            "errors.actionHistory.unsupportedSimpleAction",
            `Unsupported action: ${action.action}`,
            { action: action.action },
          ),
        );
    }
  }

  // --- Utility methods ---

  /**
   * Refuse, before anything is written, a replay of transaction snapshots
   * whose amounts carry more places than their currency does now (its decimal
   * places were lowered since the edit was recorded): the replay would write
   * an amount the currency cannot hold, which no writer may (INV-MONEY-001).
   * A row's amount and its split lines are in its `currencyCode`, a foreign
   * original amount in its `originalCurrencyCode`. Returns the places read, for
   * the caller's comparisons.
   */
  private async assertSnapshotAmountsFit(
    manager: EntityManager,
    rows: readonly Record<string, any>[],
  ): Promise<ReadonlyMap<string, number>> {
    const places = await loadCurrencyPlaces(
      manager,
      rows.flatMap((row) => [row.currencyCode, row.originalCurrencyCode]),
    );
    for (const row of rows) {
      const code = row.currencyCode;
      if (typeof code !== "string" || code === "") continue;
      const currency = precisionCurrencyFor(places, code);
      if (row.amount !== undefined && row.amount !== null) {
        assertAmountPrecision(row.amount, currency, "amount");
      }
      if (Array.isArray(row.splits)) {
        for (const [index, split] of row.splits.entries()) {
          if (split?.amount === undefined || split.amount === null) continue;
          assertAmountPrecision(
            split.amount,
            currency,
            `splits[${index}].amount`,
          );
        }
      }
      if (
        row.originalAmount !== undefined &&
        row.originalAmount !== null &&
        typeof row.originalCurrencyCode === "string" &&
        row.originalCurrencyCode !== ""
      ) {
        assertAmountPrecision(
          row.originalAmount,
          precisionCurrencyFor(places, row.originalCurrencyCode),
          "originalAmount",
        );
      }
    }
    return places;
  }

  /**
   * A copy of a snapshot in today's column shape. An account snapshot recorded
   * before the mortgage type was required carries the legacy flags, which no
   * code reads now, and a null or missing type; it is replayed with the type
   * the default migration would have given it.
   */
  private replayableSnapshot(
    tableName: string,
    snapshot: Record<string, any>,
  ): Record<string, any> {
    if (tableName === "accounts") {
      return withResolvedMortgageTypeProperty(snapshot);
    }
    // A category snapshot from before 1.22.0 carries only the dropped
    // income flag; its type is the flag's.
    if (tableName === "categories") {
      return withResolvedCategoryTypeProperty(snapshot);
    }
    // A schedule's frequency and its Custom rule are written back as a pair,
    // or not at all (docs/specs/custom-recurrence.md section 5).
    if (tableName === "scheduled_transactions") {
      return withPairedScheduleRecurrence(snapshot);
    }
    return { ...snapshot };
  }

  /**
   * The two balance operations `removeLockedTransactionLeg` needs, on the
   * undo's own manager and scoped to the action's user: an atomic delta (the
   * statement every delta writer uses, `docs/concurrency-and-idempotency.md`
   * section 2) and the locked absolute recomputation.
   *
   * The delta is not re-rounded in SQL: it is `deletionBalanceEffect`'s, the
   * leg's stored amount negated, already at the leg currency's places, and the
   * NUMERIC sum of two such values is exact. A `ROUND(..., 4)` here dropped a
   * coin leg's satoshis from the balance (INV-MONEY-001).
   */
  private legBalances(
    manager: EntityManager,
    action: ActionHistory,
  ): LegBalanceWriter {
    return {
      updateBalance: (accountId, amount) =>
        manager.query(
          `UPDATE accounts
              SET current_balance = current_balance + $1
            WHERE id = $2 AND user_id = $3`,
          [amount, accountId, action.userId],
        ),
      recalculateCurrentBalance: (userId, accountId) =>
        this.recalculateBalance(userId, accountId, manager),
    };
  }

  /** Returns the account, for the after-commit net-worth recompute. */
  private async recalculateBalance(
    userId: string,
    accountId: string,
    manager: EntityManager,
  ): Promise<MovedAccountId> {
    // Lock the account before reading the ledger, like every other absolute
    // balance writer.
    //
    // This is the same protocol boundary as AccountsService.recalculateCurrentBalance
    // (audit P4-005): the SELECT and the UPDATE below are separate statement
    // snapshots under READ COMMITTED, so without the lock an ordinary
    // transaction committing between them is overwritten by a total that never
    // saw it -- and an undo is precisely when a user is watching the balance.
    //
    // Owner-scoped like every own-context balance-write lock: an undo only ever
    // touches the acting user's own accounts, so the lock must never land on a
    // row that is not theirs (maintainer review, PR #1095).
    await lockAccountsForBalanceWrite(manager, [accountId], userId);

    // Use the same recalculation logic as AccountsService
    // The account's currency places come back with the sum, so the balance
    // rounds at its money precision: a coin wallet keeps its satoshis.
    //
    // Bounded by the user's own day (todayYMD), not the database server's
    // CURRENT_DATE: for the hours the two days differ, CURRENT_DATE counts or
    // drops a day's transactions that the rest of the app (recalculateCurrentBalance,
    // every create/edit/delete) decides by the user's day (issue #2070).
    const result = await manager.query(
      `SELECT a.opening_balance, COALESCE(SUM(t.amount), 0) as tx_sum,
              c.decimal_places
       FROM accounts a
       LEFT JOIN currencies c ON c.code = a.currency_code
       LEFT JOIN transactions t ON t.account_id = a.id
         AND ${LEDGER_MOVEMENT_PREDICATE}
         AND t.transaction_date <= $2
       WHERE a.id = $1
       GROUP BY a.id, a.opening_balance, c.decimal_places`,
      [accountId, todayYMD()],
    );

    if (result.length > 0) {
      const decimalPlaces = result[0].decimal_places;
      const balance = sumMoney(
        [Number(result[0].opening_balance || 0), Number(result[0].tx_sum || 0)],
        moneyDecimalsFor(
          decimalPlaces === null || decimalPlaces === undefined
            ? undefined
            : Number(decimalPlaces),
        ),
      );
      await manager.query(
        `UPDATE accounts SET current_balance = $1 WHERE id = $2`,
        [balance, accountId],
      );
    }
    return movedAccount(accountId);
  }

  /**
   * Re-derive an account's holdings from its ledger after an undo or redo
   * moved an investment row, through the one fold every other ledger write
   * uses (`HoldingsService.rebuildAccountsFromTransactions`, inside this
   * transaction, under the same holdings lock).
   *
   * This used to be a second fold over every non-VOID row: a DIVIDEND entered
   * with a quantity added its total to the basis, and the average was stored at
   * 6 decimals where the canonical writers store 10, so the boot drift report
   * flagged what an undo had just written (A26-L21, INV-HOLDING-001).
   */
  private async rebuildHoldings(
    userId: string,
    accountId: string,
    manager: EntityManager,
  ): Promise<MovedAccountId> {
    await (
      await this.holdings()
    ).rebuildAccountsFromTransactions(userId, [accountId], manager);
    return movedAccount(accountId);
  }

  private async reinsertEntity(
    manager: EntityManager,
    tableName: string,
    data: Record<string, any>,
  ): Promise<void> {
    const allowedCols = ALLOWED_COLUMNS[tableName];
    if (!allowedCols) {
      throw new ConflictException(
        tr(
          "errors.actionHistory.unsupportedTableForReinsert",
          `Unsupported table for re-insert: ${tableName}`,
          { tableName },
        ),
      );
    }

    const keys = Object.keys(data).filter(
      (k) => data[k] !== undefined && k !== "updatedAt",
    );
    if (keys.length === 0) return;

    const columns: string[] = [];
    const values: any[] = [];
    for (const k of keys) {
      const col = this.toSnakeCase(k);
      if (!allowedCols.has(col)) {
        this.logger.warn(
          `Skipping disallowed column "${col}" for table "${tableName}"`,
        );
        continue;
      }
      columns.push(col);
      values.push(undoInsertValue(tableName, col, data[k]));
    }

    if (columns.length === 0) return;

    const placeholders = columns.map((_, i) => `$${i + 1}`);
    const quotedCols = columns.map((c) => `"${c}"`);

    await manager.query(
      `INSERT INTO "${tableName}" (${quotedCols.join(", ")}) VALUES (${placeholders.join(", ")}) ON CONFLICT (id) DO NOTHING`,
      values,
    );
  }

  private toSnakeCase(str: string): string {
    return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }

  private async pruneUserHistory(userId: string): Promise<void> {
    try {
      await withScopedDb(this.dataSource, async (manager) => {
        await acquireAdvisoryLock(manager, LockScope.ActionHistory, userId);
        const repo = manager.getRepository(ActionHistory);

        // Keep only the most recent MAX_HISTORY_PER_USER records
        const countResult = await repo.count({
          where: { userId },
        });

        if (countResult > MAX_HISTORY_PER_USER) {
          const oldest = await repo.find({
            where: { userId },
            order: { createdAt: "DESC" },
            skip: MAX_HISTORY_PER_USER,
            select: ["id"],
          });

          if (oldest.length > 0) {
            const idsToDelete = oldest.map((a) => a.id);
            await repo.delete(idsToDelete);
          }
        }
      });
    } catch (error) {
      this.logger.warn(
        `Failed to prune action history: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  @Cron("0 3 * * *")
  async cleanupExpiredHistory(): Promise<void> {
    try {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - MAX_HISTORY_AGE_DAYS);

      // RLS (task C2): cross-user bulk cleanup -- runs under a system context.
      const result = await withSystemContext(() =>
        withScopedDb(this.dataSource, (manager) =>
          manager
            .getRepository(ActionHistory)
            .createQueryBuilder()
            .delete()
            .where("created_at < :cutoff", { cutoff })
            .execute(),
        ),
      );

      if (result.affected && result.affected > 0) {
        this.logger.log(
          `Cleaned up ${result.affected} expired action history records`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to cleanup action history: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
