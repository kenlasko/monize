import { BadRequestException } from "@nestjs/common";
import {
  FIAT_MONEY_DECIMALS,
  MONEY_SCALE,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { tr } from "../i18n/translate";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import { baseInvestmentAction, incomeKind } from "./investment-replay.util";

/**
 * The charge lines and the income category of an investment transaction: what
 * each action takes, and what a write that states only the legacy `commission`
 * means (`docs/specs/investment-charges.md` sections 4 and 7). Pure functions;
 * `investment-charge-lines.ts` holds the reads and the writes.
 */

/**
 * The precision every charge figure is added and compared at: the scale of
 * the `commission` and `amount` columns. A request states a charge at no more
 * than four places, but a stored one may carry all eight (an imported file's
 * commission, a line the backfill copied), and the database compares the
 * commission with the sum of the lines exactly. Rounding either to four would
 * write a commission its own line no longer adds up to.
 */
const CHARGE_DECIMALS = MONEY_SCALE;

function chargeAmount(value: number | string | null | undefined): number {
  return roundMoney(Number(value) || 0, CHARGE_DECIMALS);
}

/**
 * Whether a commission a request states is the one the row already holds. A
 * request states at most four places and a stored figure may carry eight, so a
 * client that reads 1.23456789 and resends 1.2346 has resent the row's own
 * commission, not changed it: the comparison "at money precision" of spec 7.2.
 */
function statesStoredCommission(stated: number, stored: number): boolean {
  return (
    stated === stored || stated === roundMoney(stored, FIAT_MONEY_DECIMALS)
  );
}

/** At most this many charge lines on one investment transaction (spec 2.1). */
export const MAX_INVESTMENT_CHARGE_LINES = 20;

/** The longest memo a charge line holds (spec 2.1). */
export const INVESTMENT_CHARGE_MEMO_MAX_LENGTH = 255;

/**
 * The base actions that take charge lines. A refinement takes what its base
 * takes. `database/schema.sql` holds the same list as a SQL function, for the
 * database's own check of INV-CHARGE-001, and
 * `investment-charges.guard.spec.ts` compares the two in both directions.
 */
const CHARGE_LINE_BASE_ACTIONS: ReadonlySet<InvestmentAction | string> =
  new Set([
    InvestmentAction.BUY,
    InvestmentAction.SELL,
    InvestmentAction.DIVIDEND,
    InvestmentAction.INTEREST,
    InvestmentAction.CAPITAL_GAIN,
    InvestmentAction.REINVEST,
    InvestmentAction.RETURN_OF_CAPITAL,
    InvestmentAction.MISC_EXPENSE,
  ]);

/** Whether a row of `action` may own charge lines (spec section 4). */
export function actionTakesChargeLines(
  action: InvestmentAction | string,
): boolean {
  return CHARGE_LINE_BASE_ACTIONS.has(baseInvestmentAction(action));
}

/**
 * Whether a row of `action` may hold an income category: exactly the actions
 * that record income (spec section 4). RETURN_OF_CAPITAL takes charge lines
 * and no income category, because what it pays is not income.
 */
export function actionTakesIncomeCategory(
  action: InvestmentAction | string,
): boolean {
  return incomeKind(action) !== null;
}

/**
 * The cash distributions: one cash row, no shares, and a total that is the
 * gross less the charges (spec sections 1 and 4).
 */
export function isCashDistribution(action: InvestmentAction | string): boolean {
  switch (baseInvestmentAction(action)) {
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
      return true;
    default:
      return false;
  }
}

/**
 * What a cash distribution paid before its charges: `total_amount +
 * commission`, a sum of two stored money figures and never `quantity x price`.
 * `null` for every other action, meaning not applicable (spec 7.1 and 12).
 */
export function investmentGrossAmount(row: {
  action: InvestmentAction | string;
  totalAmount?: number | string | null;
  commission?: number | string | null;
}): number | null {
  if (!isCashDistribution(row.action)) return null;
  return sumMoney(
    [Number(row.totalAmount) || 0, Number(row.commission) || 0],
    CHARGE_DECIMALS,
  );
}

/** A charge line as a request states it. */
export interface ChargeLineInput {
  readonly kind: InvestmentChargeKind;
  readonly amount: number;
  readonly categoryId?: string | null;
  readonly memo?: string | null;
}

/** A charge line as the row stores it. */
export interface StoredChargeLine {
  readonly kind: InvestmentChargeKind;
  readonly amount: number;
  readonly categoryId: string | null;
  readonly memo: string | null;
  readonly needsReview: boolean;
  /** For the refusal that names the lines; absent when the caller did not load it. */
  readonly categoryName?: string | null;
}

/** A charge line as it is written. */
export interface ChargeLineWrite {
  readonly kind: InvestmentChargeKind;
  readonly amount: number;
  readonly categoryId: string | null;
  readonly memo: string | null;
  readonly needsReview: boolean;
}

/**
 * What a write does to a row's lines. `lines: null` leaves the stored lines as
 * they are; an array replaces them, in order. `commission` is what the row
 * stores beside them: their sum for an action that takes lines.
 */
export interface ChargePlan {
  readonly commission: number;
  readonly lines: readonly ChargeLineWrite[] | null;
}

/** The sum of line amounts at money precision. */
export function sumChargeLines(
  lines: readonly { readonly amount: number | string }[],
): number {
  return sumMoney(
    lines.map((line) => Number(line.amount) || 0),
    CHARGE_DECIMALS,
  );
}

function trimmedMemo(memo: string | null | undefined): string | null {
  const text = typeof memo === "string" ? memo.trim() : "";
  return text.length > 0 ? text : null;
}

function isStated<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

/** How the refusal that names a row's lines spells an amount and a kind. */
export interface ChargeRefusalFormat {
  readonly formatAmount: (amount: number) => string;
}

const PLAIN_FORMAT: ChargeRefusalFormat = {
  formatAmount: (amount) => amount.toFixed(2),
};

function kindLabel(kind: InvestmentChargeKind): string {
  return kind === InvestmentChargeKind.TAX
    ? tr("errors.securities.chargeKindTax", "Tax")
    : tr("errors.securities.chargeKindFee", "Fee");
}

/**
 * Each line as its kind, its memo or category name when it has one, and its
 * amount, in line order: `Fee 4.95, Fee 0.35, Tax 15.00` (spec 7.2).
 */
export function describeChargeLines(
  lines: readonly StoredChargeLine[],
  format: ChargeRefusalFormat = PLAIN_FORMAT,
): string {
  return lines
    .map((line) => {
      const name = trimmedMemo(line.memo) ?? line.categoryName ?? null;
      const amount = format.formatAmount(Number(line.amount));
      return name
        ? `${kindLabel(line.kind)} (${name}) ${amount}`
        : `${kindLabel(line.kind)} ${amount}`;
    })
    .join(", ");
}

function chargesNotAllowed(action: InvestmentAction | string): never {
  throw new BadRequestException(
    tr(
      "errors.securities.chargesNotAllowedForAction",
      `${action} transactions take no fees or taxes. Remove the charge lines, or set the commission to zero.`,
      { action },
    ),
  );
}

/**
 * The lines and the `commission` a write stores (spec section 7.2), or the
 * refusal. One function for every entry point, so a request that states only
 * the legacy `commission` means the same thing on all of them
 * (INV-CHARGE-003):
 *
 * - `charges` stated: they replace the row's lines. A `commission` sent beside
 *   them must equal their sum.
 * - only `commission`, equal to what the lines already come to: nothing
 *   changes.
 * - only `commission`, changed: with no line it becomes one uncategorized FEE
 *   line; with one line that line takes the value and keeps its kind, category
 *   and memo (zero deletes it); with several it is refused, because one figure
 *   cannot say which of them changes.
 * - an action that takes no lines refuses lines and a changed non-zero
 *   `commission`. A legacy `commission` already stored on such a row may be
 *   resent unchanged.
 *
 * "Equal" and "changed" are comparisons by value at money precision against
 * the stored row, because the forms resend every field.
 *
 * `action` is the action the row will have after the write, so an action
 * change that would strand lines is refused here too (spec 7.3).
 */
export function resolveChargePlan(
  input: {
    readonly action: InvestmentAction | string;
    readonly storedLines: readonly StoredChargeLine[];
    readonly storedCommission: number | string | null | undefined;
    readonly charges?: readonly ChargeLineInput[] | null;
    readonly commission?: number | string | null;
  },
  format: ChargeRefusalFormat = PLAIN_FORMAT,
): ChargePlan {
  const takesLines = actionTakesChargeLines(input.action);
  const storedLines = input.storedLines;
  const storedCommission = chargeAmount(input.storedCommission);
  const statedCommission = isStated(input.commission)
    ? chargeAmount(input.commission)
    : null;

  if (isStated(input.charges) && (takesLines || input.charges.length > 0)) {
    if (!takesLines) chargesNotAllowed(input.action);
    const lines: ChargeLineWrite[] = input.charges.map((line) => ({
      kind: line.kind,
      amount: chargeAmount(line.amount),
      // `||`: an empty string is no category, never a value for a uuid column.
      categoryId: line.categoryId || null,
      memo: trimmedMemo(line.memo),
      // A write that states the lines is the review (spec 11.3).
      needsReview: false,
    }));
    const sum = sumChargeLines(lines);
    if (statedCommission !== null && statedCommission !== sum) {
      throw new BadRequestException(
        tr(
          "errors.securities.commissionDisagreesWithCharges",
          `The commission of ${format.formatAmount(statedCommission)} is not the sum of the charge lines, ${format.formatAmount(sum)}. Send the charge lines alone, or a commission equal to their sum.`,
          {
            commission: format.formatAmount(statedCommission),
            total: format.formatAmount(sum),
          },
        ),
      );
    }
    return { commission: sum, lines };
  }

  const storedSum = sumChargeLines(storedLines);

  if (!takesLines) {
    // `charges: []` on such a row is the request removing what it holds.
    const removesLines =
      isStated(input.charges) ||
      (statedCommission === 0 && storedLines.length === 1);
    if (storedLines.length > 0 && !removesLines) {
      chargesNotAllowed(input.action);
    }
    // What the row holds once its lines are gone: nothing, when the commission
    // was their sum; a legacy commission already stored on such a row, which
    // may stay but not change to another figure.
    const kept = storedLines.length > 0 ? 0 : storedCommission;
    const commission =
      statedCommission === null ||
      statesStoredCommission(statedCommission, kept)
        ? kept
        : statedCommission;
    if (commission !== 0 && commission !== kept) {
      chargesNotAllowed(input.action);
    }
    return { commission, lines: storedLines.length > 0 ? [] : null };
  }

  // The stored commission is the figure the row's replays read, so it is the
  // one a write keeps. Two shapes hold a commission their lines do not come
  // to: a legacy row whose action is changing into one that takes lines (no
  // line yet), and a row a pod of the previous release wrote during a rollout
  // (a commission with no line, or one it changed beside a line it does not
  // know of). Both bring the commission with them, as one line or as the new
  // amount of their only line.
  const restated =
    statedCommission === null ||
    statesStoredCommission(statedCommission, storedCommission);
  const desired = restated ? storedCommission : statedCommission;
  if (desired === storedSum) return { commission: storedSum, lines: null };
  // Several lines and no new figure: which of them a previous-release edit
  // meant is not this write's to guess. The row is left as it was found, for
  // the release that installs the commit check to settle.
  if (restated && storedLines.length > 1) {
    return { commission: storedCommission, lines: null };
  }

  if (storedLines.length === 0) {
    // A negative commission is a rebate a file import recorded. No line can
    // state it (a line's amount is never negative), so the row keeps the
    // figure and owns no line; the database's check allows exactly that.
    return {
      commission: desired,
      lines:
        desired > 0
          ? [
              {
                kind: InvestmentChargeKind.FEE,
                amount: desired,
                categoryId: null,
                memo: null,
                needsReview: false,
              },
            ]
          : [],
    };
  }

  if (storedLines.length === 1) {
    const [line] = storedLines;
    return {
      commission: desired,
      lines:
        desired > 0
          ? [
              {
                kind: line.kind,
                amount: desired,
                categoryId: line.categoryId,
                memo: line.memo,
                needsReview: line.needsReview,
              },
            ]
          : [],
    };
  }

  const args = {
    count: storedLines.length,
    total: format.formatAmount(storedSum),
    lines: describeChargeLines(storedLines, format),
    commission: format.formatAmount(desired),
  };
  throw new BadRequestException(
    tr(
      "errors.securities.commissionAmbiguousAcrossCharges",
      `This transaction has ${args.count} charge lines totalling ${args.total}: ${args.lines}. A single commission of ${args.commission} cannot say which of them changes. Send the charge lines instead.`,
      args,
    ),
  );
}

/**
 * Refuse an income category on an action that takes none (spec 7.3), judged
 * against the action the row will have. Returns the category id to store.
 *
 * `requested` is `undefined` when the request does not mention it (the stored
 * one is kept, and must still fit the new action), `null` to clear it.
 */
export function resolveIncomeCategoryId(input: {
  readonly action: InvestmentAction | string;
  readonly stored: string | null | undefined;
  readonly requested: string | null | undefined;
}): string | null {
  const next =
    input.requested === undefined
      ? (input.stored ?? null)
      : input.requested || null;
  if (next !== null && !actionTakesIncomeCategory(input.action)) {
    throw new BadRequestException(
      tr(
        "errors.securities.incomeCategoryNotAllowedForAction",
        `${input.action} transactions take no income category. Remove the income category.`,
        { action: input.action },
      ),
    );
  }
  return next;
}

/**
 * Refuse charges above what a cash distribution paid (spec 5.1): the deposit
 * would be negative. Charges equal to the gross are accepted: a distribution
 * withheld in full stores a total of 0 and still reports its gross as income.
 */
export function assertChargesWithinGross(
  action: InvestmentAction | string,
  totalAmount: number,
  commission: number,
  format: ChargeRefusalFormat = PLAIN_FORMAT,
): void {
  if (!isCashDistribution(action)) return;
  if (!(Number(totalAmount) < 0)) return;
  const gross = sumMoney(
    [Number(totalAmount), Number(commission) || 0],
    CHARGE_DECIMALS,
  );
  throw new BadRequestException(
    tr(
      "errors.securities.chargesExceedGross",
      `The fees and taxes of ${format.formatAmount(Number(commission) || 0)} are more than the ${format.formatAmount(gross)} this ${action} paid. Lower the charges or raise the amount.`,
      {
        action,
        charges: format.formatAmount(Number(commission) || 0),
        gross: format.formatAmount(gross),
      },
    ),
  );
}

/**
 * A row's total after only its charges changed (spec 5.2): the principal is
 * held, so the total moves by exactly the change in the charges and the price
 * is left alone. Exact money arithmetic on the stored fact, never a
 * re-derivation from a price that is only a rounded quotient.
 *
 * - An acquisition (BUY) carries its charges inside the total: `T - old + new`,
 *   and so does an other expense (MISC_EXPENSE), whose total is its charges.
 *   A REINVEST that stores a total (an imported one) is the same; one that
 *   stores none (created in the app) keeps none, and its basis reads the new
 *   charges through `acquisitionCost`.
 * - A disposal and a cash distribution carry them outside:
 *   `T + old - new`.
 * - Every other action stores no total and keeps it.
 */
export function totalWithChargesChanged(
  action: InvestmentAction | string,
  totalAmount: number,
  oldCharges: number,
  newCharges: number,
): number {
  const total = Number(totalAmount) || 0;
  switch (baseInvestmentAction(action)) {
    case InvestmentAction.BUY:
    case InvestmentAction.MISC_EXPENSE:
      return sumMoney([total, -oldCharges, newCharges], CHARGE_DECIMALS);
    case InvestmentAction.REINVEST:
      return total === 0
        ? 0
        : sumMoney([total, -oldCharges, newCharges], CHARGE_DECIMALS);
    case InvestmentAction.SELL:
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
      return sumMoney([total, oldCharges, -newCharges], CHARGE_DECIMALS);
    default:
      return total;
  }
}

/** A charge line a file states for a row, with its category already fitted. */
export interface ImportedChargeLine {
  readonly kind: InvestmentChargeKind;
  /** Non-negative, in the security's currency, at money precision. */
  readonly amount: number;
  /** An Expense category the caller has already checked (INV-CHARGE-004). */
  readonly categoryId: string | null;
  readonly memo: string | null;
}

/** What a file importer stores for a row's charges and income category. */
export interface ImportedChargeResolution {
  /** The row's `commission`: the sum of `lines` whenever it has any. */
  readonly commission: number;
  /** The lines to write, in order; none for an action that takes none. */
  readonly lines: readonly ImportedChargeLine[];
  readonly incomeCategoryId: string | null;
  /**
   * What the file stated that the row's action does not take, left off the
   * row and reported by the caller: charge lines (their amount stays the
   * row's legacy `commission`) or an income category.
   */
  readonly leftOff: readonly (
    "charges" | "chargeCategories" | "incomeCategory"
  )[];
}

/**
 * The same-action rules of a file importer (`docs/specs/investment-charges.md`
 * 7.4, INV-CHARGE-003), the importers' counterpart of `resolveChargePlan` and
 * `resolveIncomeCategoryId`: the two predicates decide, and an importer never
 * refuses a row it can import for its lines or its category.
 *
 * - An action that takes lines gets the lines the file states (KMyMoney's fee
 *   splits, a CSV's commission and tax columns), and `commission` is their
 *   sum. A file that states only one figure gets the legacy rule of spec 7.2:
 *   one uncategorized FEE line of it. A row of more lines than the limit, or
 *   with a negative one (a refund no line can state), keeps its one summed
 *   commission as that one line, reporting any categories the lines held; a
 *   negative commission (a rebate) owns none and is kept, as spec 11.2
 *   keeps it.
 * - An action that takes none (SPLIT, ADD_SHARES, REMOVE_SHARES, the transfer
 *   legs) owns no line. A commission the file states for it is kept as the
 *   legacy figure spec 11.2 describes, outside INV-CHARGE-001's equality, and
 *   any lines it states are reported as left off.
 * - An income category is kept only on an action that takes one, and is
 *   otherwise reported as left off.
 */
export function resolveImportedCharges(input: {
  readonly action: InvestmentAction | string;
  readonly commission?: number | string | null;
  readonly charges?: readonly ImportedChargeLine[] | null;
  readonly incomeCategoryId?: string | null;
}): ImportedChargeResolution {
  const leftOff: ("charges" | "chargeCategories" | "incomeCategory")[] = [];
  const statedIncome = input.incomeCategoryId ?? null;
  const takesIncome = actionTakesIncomeCategory(input.action);
  if (statedIncome !== null && !takesIncome) leftOff.push("incomeCategory");
  const incomeCategoryId = takesIncome ? statedIncome : null;

  const stated = input.charges ?? null;
  const commission =
    stated === null
      ? Number(input.commission) || 0
      : stated.length === 0
        ? 0
        : sumChargeLines(stated);
  if (!actionTakesChargeLines(input.action)) {
    if (stated !== null && stated.length > 0) leftOff.push("charges");
    return { commission, lines: [], incomeCategoryId, leftOff };
  }
  const statable =
    stated !== null &&
    stated.length <= MAX_INVESTMENT_CHARGE_LINES &&
    stated.every((line) => Number(line.amount) >= 0);
  // Lines folded into the one summed commission lose their categories, which
  // the caller reports.
  if (
    stated !== null &&
    !statable &&
    stated.some((line) => line.categoryId !== null)
  ) {
    leftOff.push("chargeCategories");
  }
  const lines: readonly ImportedChargeLine[] = statable
    ? stated
    : commission > 0
      ? [
          {
            kind: InvestmentChargeKind.FEE,
            amount: commission,
            categoryId: null,
            memo: null,
          },
        ]
      : [];
  return { commission, lines, incomeCategoryId, leftOff };
}
