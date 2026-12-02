import { sumChargeLines } from "../securities/investment-charges.util";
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
