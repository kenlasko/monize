import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { isInvestmentActionAllowedInSplit } from "../securities/cash-impact.util";
import { sumChargeLines } from "../securities/investment-charges.util";
import type {
  InvestmentAction,
  InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import type { CreateTransactionSplitDto } from "./dto/create-transaction-split.dto";

/**
 * The charges an embedded investment line states, in the security's currency:
 * the sum of its `charges` when it states them, else its legacy `commission`
 * (`docs/specs/investment-charges.md` section 7.2). Only for the payload's own
 * consistency check (`validateSplits`): what the row stores is resolved by
 * `createEmbeddedForSplit` against the lines of the row it replaces, which
 * refuses a `commission` that disagrees with the lines beside it.
 */
export function investmentSplitLineCharges(
  investment: Pick<
    NonNullable<CreateTransactionSplitDto["investment"]>,
    "charges" | "commission"
  >,
): number {
  if (investment.charges !== undefined && investment.charges !== null) {
    return sumChargeLines(investment.charges);
  }
  return Number(investment.commission ?? 0) || 0;
}

/**
 * Whether writing a split line reads a category the write must read under the
 * shared category-owner lock (`common/db/locks.ts`), taken before any row
 * lock: a category line's category, and every investment line, because the
 * row it writes may hold charge and income categories it named or carried
 * from the row it replaces (`createEmbeddedForSplit`; spec section 7.5). A
 * transfer line's category is excluded, as the ordinary rows' rule excludes
 * it.
 */
export function splitLineReadsCategory(
  split: Pick<
    CreateTransactionSplitDto,
    "categoryId" | "transferAccountId" | "investment"
  >,
): boolean {
  if (split.investment) return true;
  return !!split.categoryId && !split.transferAccountId;
}

/**
 * An embedded investment row as a split's history snapshot records it: what
 * the line states and a rebuild keeps (action, account, security, quantity, the
 * commission, the fees and taxes line by line, the income category). Undo
 * compares two of these by value. The price and the total are left out: a
 * save rebuilds the row from the price the editor resends, which for a
 * distribution written before the net rule is derived from its total
 * (`embeddedLineEntryPrice`), so they would read as an edit nobody made; a
 * change to either moves the line's amount or its quantity, which the
 * snapshot already compares. Numbers are plain numbers so a column's scale
 * never reads as a change. The lines are present only when the read
 * attached them.
 */
export function investmentLineSnapshot(
  row: Pick<
    InvestmentTransaction,
    | "action"
    | "accountId"
    | "securityId"
    | "quantity"
    | "commission"
    | "incomeCategoryId"
    | "charges"
  >,
): Record<string, unknown> {
  const asNumber = (value: unknown): number | null =>
    value === null || value === undefined ? null : Number(value);
  return {
    action: row.action,
    accountId: row.accountId ?? null,
    securityId: row.securityId ?? null,
    quantity: asNumber(row.quantity),
    commission: asNumber(row.commission),
    incomeCategoryId: row.incomeCategoryId ?? null,
    ...(row.charges
      ? {
          charges: row.charges.map((line) => ({
            kind: line.kind,
            amount: Number(line.amount),
            categoryId: line.categoryId ?? null,
            memo: line.memo ?? null,
          })),
        }
      : {}),
  };
}

/**
 * Refuses an action a split line cannot hold (a share-only move, a transfer
 * leg, an option event), for a transaction's line, a scheduled one's and an
 * occurrence override's alike.
 */
export function assertActionAllowedInSplit(action: InvestmentAction): void {
  if (isInvestmentActionAllowedInSplit(action)) return;
  throw new BadRequestException(
    tr(
      "errors.transactions.investmentActionNotAllowedInSplit",
      `Investment action ${action} is not allowed inside a split transaction`,
      { action },
    ),
  );
}
