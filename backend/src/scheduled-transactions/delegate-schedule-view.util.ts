import { LOAN_LIKE_ACCOUNT_TYPES } from "../common/currency-minor-unit.util";
import { MONEY_SCALE, sumMoney } from "../common/round.util";
import { HIDDEN_ACCOUNT_NAME } from "../delegation/transfer-mask.util";
import type { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import type { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import type { ResolvedScheduledOccurrence } from "./scheduled-occurrence.service";

/**
 * What a delegate sees of a split schedule on an account they cannot READ,
 * when one of its transfer lines pays an account they can.
 *
 * Posting writes such a line as a transfer row on the paid account, so the
 * delegate sees that row once it is posted; this is the same information
 * beforehand. The rest of the split is the hidden account's: a pay cheque split
 * that feeds a shared savings account states the owner's salary and deductions.
 * So the view is BUILT from named fields, never the row with fields removed: a
 * column added to a schedule later stays hidden until somebody adds it here.
 */

/**
 * Whether a delegate sees the whole row: it is on an account they can READ, or
 * it is a transfer into one, whose other side the interceptor masks.
 */
export function delegateReadsWholeSchedule(
  row: {
    accountId: string;
    isTransfer?: boolean;
    transferAccountId?: string | null;
  },
  readable: ReadonlySet<string>,
): boolean {
  return (
    readable.has(row.accountId) ||
    (!!row.isTransfer &&
      !!row.transferAccountId &&
      readable.has(row.transferAccountId))
  );
}

type TransferLine = {
  transferAccountId?: string | null;
  amount: number | string;
};

/** The lines that pay an account in `readable`. */
function readableLines<L extends TransferLine>(
  lines: readonly L[] | null | undefined,
  readable: ReadonlySet<string>,
): L[] {
  // An override's lines are JSONB and keep the id in the case it was sent.
  return (lines ?? []).filter(
    (line) =>
      !!line.transferAccountId &&
      readable.has(line.transferAccountId.toLowerCase()),
  );
}

/**
 * A readable line as the delegate sees it: what pays the account and how much.
 * Built from named fields like the row, so the line's memo, category, tags and
 * any column added later stay the hidden account's.
 */
type LineSource = TransferLine & {
  id?: string;
  kind?: string;
  splitKind?: string;
  transferAccount?: {
    id: string;
    name: string;
    accountType?: string;
    currencyCode?: string;
  } | null;
};

function lineView(line: LineSource) {
  const account = line.transferAccount;
  return {
    id: line.id ?? null,
    ...(line.kind !== undefined ? { kind: line.kind } : {}),
    ...(line.splitKind !== undefined ? { splitKind: line.splitKind } : {}),
    transferAccountId: line.transferAccountId,
    ...(account
      ? {
          transferAccount: {
            id: account.id,
            name: account.name,
            accountType: account.accountType,
            currencyCode: account.currencyCode,
          },
        }
      : {}),
    amount: line.amount,
    categoryId: null,
    category: null,
    memo: null,
    tags: [],
    tagIds: [],
  };
}

/** Exact: summed at the column's scale, so no currency's places are needed. */
const lineTotal = (lines: readonly TransferLine[]): number =>
  sumMoney(
    lines.map((line) => Number(line.amount)),
    MONEY_SCALE,
  );

/** The overrides a list read attaches to a schedule, when it attaches any. */
type WithOverrides = ScheduledTransaction & {
  nextOverride?: ScheduledTransactionOverride | null;
  futureOverrides?: ScheduledTransactionOverride[];
  nextOccurrenceAutoPosts?: boolean;
};

function overrideView(
  override: ScheduledTransactionOverride,
  readable: ReadonlySet<string>,
) {
  // `isSplit === true` replaces the lines, `false` removes them, and `null`
  // leaves the schedule's own (`effectiveTransferLines`).
  const ownLines = override.isSplit === true && !!override.splits?.length;
  const lines = ownLines ? readableLines(override.splits, readable) : null;
  const unsplit = override.isSplit === false;
  const amount = lines ? lineTotal(lines) : unsplit ? 0 : null;
  const splits = lines?.map(lineView) ?? null;
  return {
    id: override.id,
    scheduledTransactionId: override.scheduledTransactionId,
    originalDate: override.originalDate,
    overrideDate: override.overrideDate,
    autoPost: override.autoPost,
    isSplit: ownLines ? true : unsplit ? false : null,
    splits,
    amount,
    categoryId: null,
    category: null,
    description: null,
    investmentQuantity: null,
    investmentPrice: null,
    investmentTotalAmount: null,
    investmentForecastAmount: null,
    createdAt: override.createdAt,
    updatedAt: override.updatedAt,
  };
}

/**
 * The schedule as its readable transfer lines alone, or `null` when neither its
 * own lines nor an override's pay a readable account. It stays a split of
 * transfer lines, which every client already reads as a transfer.
 */
export function delegateScheduleView(
  row: WithOverrides,
  readable: ReadonlySet<string>,
) {
  const lines = row.isSplit ? readableLines(row.splits, readable) : [];
  const overrides = [
    ...(row.nextOverride ? [row.nextOverride] : []),
    ...(row.futureOverrides ?? []),
  ];
  const paidByOverride = overrides.some(
    (o) => o.isSplit === true && readableLines(o.splits, readable).length > 0,
  );
  if (lines.length === 0 && !paidByOverride) return null;

  const amount = lineTotal(lines);
  const splits = lines.map(lineView);
  // A loan bill's next occurrence posts the template's lines, so the
  // schedule's figure is the template's. A later occurrence credits its own
  // projected principal, which only the occurrence read prices: an override
  // there that inherits a line crediting a loan has no figure here.
  const paysLoan = (lines as LineSource[]).some((line) =>
    LOAN_LIKE_ACCOUNT_TYPES.has(line.transferAccount?.accountType ?? ""),
  );
  const next = String(row.nextDueDate ?? "").slice(0, 10);
  // An override that states no lines posts this schedule's own.
  const viewOf = (override: ScheduledTransactionOverride) => {
    const view = overrideView(override, readable);
    const projected =
      paysLoan && String(override.originalDate).slice(0, 10) !== next;
    const effective = view.amount ?? (projected ? null : amount);
    return {
      ...view,
      effectiveAmount: effective,
      effectiveAmountComplete: effective !== null,
      effectiveDirectionAmount: effective,
    };
  };
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    account: { id: row.accountId, name: HIDDEN_ACCOUNT_NAME },
    settlementAccountId: row.accountId,
    name: row.name,
    payeeId: row.payeeId,
    payee: row.payee ? { id: row.payee.id, name: row.payee.name } : null,
    payeeName: row.payeeName,
    categoryId: null,
    category: null,
    amount,
    currencyCode: row.currencyCode,
    effectiveAmount: amount,
    effectiveAmountComplete: true,
    effectiveCurrencyCode: row.currencyCode,
    effectiveDirectionAmount: amount,
    originalAmount: null,
    originalCurrencyCode: null,
    exchangeRate: 1,
    description: null,
    referenceNumber: null,
    paymentWebsite: null,
    frequency: row.frequency,
    customRecurrence: row.customRecurrence,
    nextDueDate: row.nextDueDate,
    startDate: row.startDate,
    endDate: row.endDate,
    occurrencesRemaining: row.occurrencesRemaining,
    totalOccurrences: row.totalOccurrences,
    isActive: row.isActive,
    autoPost: row.autoPost,
    nextOccurrenceAutoPosts: row.nextOccurrenceAutoPosts,
    amountIsEstimated: false,
    amountEstimate: null,
    reminderDaysBefore: row.reminderDaysBefore,
    lastPostedDate: row.lastPostedDate,
    isSplit: true,
    splits,
    isTransfer: false,
    transferAccountId: null,
    transferAccount: null,
    isInvestment: false,
    investmentAction: null,
    payrollDeductions: [],
    tagIds: [],
    overrideCount: row.futureOverrides?.length ?? 0,
    nextOverride: row.nextOverride ? viewOf(row.nextOverride) : null,
    futureOverrides: row.futureOverrides?.map(viewOf) ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * One occurrence's amount as its readable transfer lines alone: `undefined`
 * when none pays a readable account, `null` when one does and its figure cannot
 * be worked out (a loan bill whose principal line could not be priced).
 */
export function delegateOccurrenceAmount(
  occurrence: Pick<
    ResolvedScheduledOccurrence,
    "transferLines" | "transferLinesUnknown" | "loanAccountId"
  >,
  readable: ReadonlySet<string>,
): number | null | undefined {
  const lines = readableLines(occurrence.transferLines, readable);
  const paysReadableLoan =
    occurrence.loanAccountId !== null &&
    readable.has(occurrence.loanAccountId.toLowerCase());
  // Only the loan's own credit is unpriced; every other line is exact.
  if (occurrence.transferLinesUnknown && paysReadableLoan) return null;
  return lines.length > 0 ? lineTotal(lines) : undefined;
}
