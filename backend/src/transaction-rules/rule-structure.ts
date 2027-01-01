import {
  ConvertToTransferAction,
  SettleLoanInstallmentAction,
  SplitAction,
} from "./rule-action.types";
import {
  MONEY_SCALE,
  moneyDecimalsFor,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { parseRuleAmount } from "./rule-amount";
import { RuleFacts } from "./rule-condition.types";
import { GlobCaptures } from "./rule-glob-capture";
import {
  SplitPartAmount,
  parseSplitPartAmount,
  percentOfMagnitude,
  splitPercentTotal,
} from "./rule-split-amount";

/**
 * The planned structure of a row (spec section 4): what a structural action
 * will make of it. Pure data, carried in `RuleNetChanges.structure` and in
 * the rule's trace (`changes.structure`), so the preview, the test and the
 * commit show and write the same parts.
 */
export interface TransferStructurePlan {
  readonly kind: "transfer";
  /** The account that receives the counterpart leg. */
  readonly accountId: string;
  readonly clearCategory: boolean;
  /**
   * The category both legs take, of any type, when the action names one
   * (INV-CATEGORY-002); absent, `clearCategory` decides.
   */
  readonly categoryId?: string;
  /**
   * The counterpart leg's signed amount (the negative of the row's), 4
   * decimals. It is part of the plan so the preview shows it, the run
   * fingerprint covers it, and the write refuses a row whose amount moved
   * since (INV-RULE-003).
   */
  readonly amount: number;
  /**
   * The leg the write created in `accountId`. Absent in a plan; set by the
   * applier on the trace it stores, so the run's undo and the trace show it.
   */
  readonly counterpartIds?: readonly string[];
}

/** One part of a planned split; `amount` is signed like the row, at most `MONEY_SCALE` decimals. */
export interface SplitStructurePart {
  readonly amount: number;
  readonly categoryId: string | null;
  readonly transferAccountId: string | null;
  /** The payee of the counterpart leg of a transfer part. */
  readonly payeeId: string | null;
  readonly memo: string | null;
  readonly tagIds?: readonly string[];
}

export interface SplitStructurePlan {
  readonly kind: "split";
  readonly parts: readonly SplitStructurePart[];
  /**
   * The counterpart legs the write created, one per transfer part in part
   * order. Absent in a plan; set by the applier on the stored trace.
   */
  readonly counterpartIds?: readonly string[];
  /**
   * The split lines the write created, in part order. Absent in a plan; set
   * by the applier on the stored trace, so the run's undo can tell the lines
   * the run wrote from lines a person added or replaced since.
   */
  readonly lineIds?: readonly string[];
}

export type RuleStructurePlan = TransferStructurePlan | SplitStructurePlan;

/**
 * The reasons a structural action is refused, in the order they are checked
 * (spec section 4), then the ones only `settle_loan_installment` gives, in
 * the order of `docs/specs/loan-installment-settlement.md` section 11.
 */
export type StructuralRefusal =
  | "row_is_transfer_leg"
  | "row_has_splits"
  | "row_is_void"
  | "zero_amount"
  | "transfer_direction_mismatch"
  | "transfer_same_account"
  | "transfer_account_unavailable"
  | "transfer_currency_mismatch"
  | "split_amount_unparseable"
  | "split_amount_precision"
  | "split_sum_mismatch"
  | "split_too_few_parts"
  | LoanSettlementSkipReason;

/** The settlement's own refusals (`docs/specs/loan-installment-settlement.md` section 11, rows 9 to 19). */
export type LoanSettlementSkipReason =
  | "row_from_scheduled_posting"
  | "row_is_income"
  | "loan_account_unavailable"
  | "loan_interest_booked_separately"
  | "loan_not_configured"
  | "no_installment_in_window"
  | "occurrence_already_posted"
  | "loan_debt_retired"
  | "installment_amount_excess"
  | "installment_amount_shortfall";

/** Every account a plan's write will move the balance of, each once. */
export function structureTargetAccountIds(
  structure: RuleStructurePlan,
): string[] {
  if (structure.kind === "transfer") return [structure.accountId];
  return [
    ...new Set(
      structure.parts
        .map((part) => part.transferAccountId)
        .filter((id): id is string => id !== null),
    ),
  ];
}

/**
 * The owner's accounts a structural action may target, by id. The type and
 * the interest booking mode let `settle_loan_installment` refuse an account
 * that is not a loan without reading its facts; absent, the loan core decides
 * from the facts instead.
 */
export type RuleTargetAccounts = ReadonlyMap<
  string,
  {
    readonly currencyCode: string;
    readonly accountType?: string;
    readonly interestBookingMode?: string;
  }
>;

export type StructurePlanResult =
  | { readonly ok: true; readonly structure: RuleStructurePlan }
  | { readonly ok: false; readonly reason: StructuralRefusal };

const refused = (reason: StructuralRefusal): StructurePlanResult => ({
  ok: false,
  reason,
});

/** The row-level refusals shared by both actions (spec section 4, first four). */
function rowRefusal(facts: RuleFacts): StructuralRefusal | null {
  if (facts.type === "TRANSFER") return "row_is_transfer_leg";
  if (facts.hasSplits) return "row_has_splits";
  if (facts.status === "VOID") return "row_is_void";
  if (facts.amount === null || facts.amount === 0) return "zero_amount";
  return null;
}

/** A target account the row can pair with: not its own, known, same currency. */
function targetRefusal(
  accountId: string,
  facts: RuleFacts,
  accounts: RuleTargetAccounts | undefined,
): StructuralRefusal | null {
  if (accountId === facts.accountId) return "transfer_same_account";
  const target = accounts?.get(accountId);
  if (target === undefined) return "transfer_account_unavailable";
  const own = facts.currencyCode?.toUpperCase() ?? null;
  return own !== null && own === target.currencyCode.toUpperCase()
    ? null
    : "transfer_currency_mismatch";
}

function planConvert(
  action: ConvertToTransferAction,
  facts: RuleFacts,
  accounts: RuleTargetAccounts | undefined,
): StructurePlanResult {
  const income = (facts.amount ?? 0) > 0;
  const target = action.toAccountId ?? action.fromAccountId;
  if (target === undefined) return refused("transfer_account_unavailable");
  if (
    (action.toAccountId !== undefined && income) ||
    (action.fromAccountId !== undefined && !income)
  ) {
    return refused("transfer_direction_mismatch");
  }
  const reason = targetRefusal(target, facts, accounts);
  if (reason !== null) return refused(reason);
  return {
    ok: true,
    structure: {
      kind: "transfer",
      accountId: target,
      clearCategory: action.clearCategory,
      ...(action.categoryId ? { categoryId: action.categoryId } : {}),
      // The row's amount is non-zero here (`rowRefusal`).
      amount: -(facts.amount ?? 0),
    },
  };
}

/**
 * The places a percentage part is rounded at: the row currency's own
 * `decimal_places` (a dollar split in thirds is 33.33, 33.33, 33.34), the
 * column default 2 when it is not known, never more than `MONEY_SCALE`.
 */
function percentPlaces(decimalPlaces: number | null | undefined): number {
  return Math.min(MONEY_SCALE, Math.max(0, decimalPlaces ?? 2));
}

/**
 * The magnitude a part names, or null when it cannot be read: a capture
 * parsed as an amount, a fixed amount, or a percentage of `total`. `rest` is
 * decided by the caller.
 */
function namedMagnitude(
  amount: SplitPartAmount | null,
  captures: GlobCaptures,
  total: number,
  places: number,
): number | null {
  switch (amount?.kind) {
    case "capture":
      return Object.prototype.hasOwnProperty.call(captures, amount.name)
        ? parseRuleAmount(captures[amount.name])
        : null;
    case "fixed":
      return amount.magnitude;
    case "percent":
      return percentOfMagnitude(total, amount.percent, places);
    default:
      return null;
  }
}

function planSplit(
  action: SplitAction,
  facts: RuleFacts,
  accounts: RuleTargetAccounts | undefined,
  captures: GlobCaptures,
  decimalPlaces: number | null | undefined,
): StructurePlanResult {
  for (const part of action.parts) {
    if (part.transferAccountId === undefined) continue;
    const reason = targetRefusal(part.transferAccountId, facts, accounts);
    if (reason !== null) return refused(reason);
  }
  const total = Math.abs(facts.amount ?? 0);
  const sign = (facts.amount ?? 0) < 0 ? -1 : 1;
  const places = percentPlaces(decimalPlaces);
  const precision = moneyDecimalsFor(decimalPlaces);
  const amounts = action.parts.map((part) => parseSplitPartAmount(part.amount));
  const hasRest = amounts.some((amount) => amount?.kind === "rest");
  // Percentages that cover the whole row (every part is one, adding up to
  // 100) leave the rounding difference to the last of them, so the parts add
  // up to the row's amount exactly.
  const absorbing =
    !hasRest &&
    amounts.every((amount) => amount?.kind === "percent") &&
    splitPercentTotal(amounts) === 100
      ? amounts.length - 1
      : -1;
  const magnitudes: Array<number | null> = [];
  let named = 0;
  for (const [i, amount] of amounts.entries()) {
    if (amount?.kind === "rest" || i === absorbing) {
      magnitudes.push(null);
      continue;
    }
    const magnitude = namedMagnitude(amount, captures, total, places);
    if (magnitude === null) return refused("split_amount_unparseable");
    // The split write holds every line to the row currency's money precision
    // (`assertAmountPrecision` in `validateSplits`) and throws past it, which
    // would fail the whole create or import: a part it would refuse is
    // refused here, as a skipped action, instead.
    if (magnitude !== roundMoney(magnitude, precision)) {
      return refused("split_amount_precision");
    }
    magnitudes.push(magnitude);
    named = sumMoney([named, magnitude], MONEY_SCALE);
  }
  const remainderTaken = hasRest || absorbing !== -1;
  if (remainderTaken ? named > total : named !== total) {
    return refused("split_sum_mismatch");
  }
  const parts: SplitStructurePart[] = [];
  action.parts.forEach((part, i) => {
    const magnitude = magnitudes[i] ?? sumMoney([total, -named], MONEY_SCALE);
    if (magnitude === 0) return;
    parts.push({
      amount: sign * magnitude,
      categoryId: part.categoryId ?? null,
      transferAccountId: part.transferAccountId ?? null,
      payeeId: part.payeeId ?? null,
      memo: part.description?.trim() || null,
      ...(part.tagIds?.length ? { tagIds: [...new Set(part.tagIds)] } : {}),
    });
  });
  if (parts.length < 2) return refused("split_too_few_parts");
  return { ok: true, structure: { kind: "split", parts } };
}

/**
 * The shared refusals of a `settle_loan_installment` (spec section 4 in its
 * order, without the direction: the action has none), against the loan as
 * the target account. The settlement's own refusals follow in
 * `rule-loan-settlement.ts`.
 */
export function settlementSharedRefusal(
  action: SettleLoanInstallmentAction,
  facts: RuleFacts,
  accounts: RuleTargetAccounts | undefined,
): StructuralRefusal | null {
  return (
    rowRefusal(facts) ?? targetRefusal(action.loanAccountId, facts, accounts)
  );
}

/**
 * Plan one structural action against the row as the rules before it left it
 * (`facts` already reflects an earlier conversion or split). Pure; every
 * refusal is decided here, before anything is written (spec section 2).
 * `settle_loan_installment` plans through `rule-loan-settlement.ts`, which
 * needs the loan's facts. `decimalPlaces` is the row currency's: a split's
 * percentage parts are rounded at it, and no part may carry more decimals
 * than its money precision (`moneyDecimalsFor`).
 */
export function planStructure(
  action: ConvertToTransferAction | SplitAction,
  facts: RuleFacts,
  accounts: RuleTargetAccounts | undefined,
  captures: GlobCaptures,
  decimalPlaces?: number | null,
): StructurePlanResult {
  const row = rowRefusal(facts);
  if (row !== null) return refused(row);
  return action.type === "convert_to_transfer"
    ? planConvert(action, facts, accounts)
    : planSplit(action, facts, accounts, captures, decimalPlaces);
}
