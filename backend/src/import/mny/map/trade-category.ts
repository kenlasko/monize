import { roundMoney } from "../../../common/round.util";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { MnyTransactionData } from "../tables/read-transactions";

/**
 * What becomes of the category Money keeps on a trade: a sale, a cover, an
 * option close or a redemption, whose own row holds none
 * (`docs/specs/investment-charges.md` 7.4, issue #3353).
 *
 * Money seeds the categories below in every file under the same `CAT.hcat`,
 * whatever its language and version: every committed fixture agrees, from a
 * Spanish Money 99 to an English Money Plus (`trade-category.spec.ts`). They
 * are therefore told by handle, never by name.
 */

/** Investment Income : Capital Gains, which Money gives a closing trade itself. */
export const MNY_CAPITAL_GAINS_CATEGORY = 135;

/** Investment Income : Interest, and its tax-exempt counterpart. */
export const MNY_INTEREST_CATEGORIES: ReadonlySet<number> = new Set([134, 136]);

/**
 * The actions that close a position, which Money files under Capital Gains
 * by default. An opening trade (a short sale, an option written) is not one.
 */
const CLOSING_TRADE_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  InvestmentAction.SELL,
  InvestmentAction.REDEEM,
  InvestmentAction.BUY_TO_COVER,
  InvestmentAction.SELL_TO_CLOSE,
  InvestmentAction.BUY_TO_CLOSE,
]);

/**
 * The category of the interest leg Money wrote beside a redemption's
 * principal, by the redemption's `TRN.htrn`: null when the leg has none.
 *
 * A redemption is absent when it is not paid through a split, or when no one
 * leg of that split is its accrued interest (`interestByHandle`, in the
 * account's currency): two legs of that amount say nothing about which is it.
 */
export function interestLegCategories(
  data: Pick<MnyTransactionData, "transactions" | "splits" | "transfers">,
  interestByHandle: ReadonlyMap<number, number>,
): ReadonlyMap<number, number | null> {
  const rowByHandle = new Map(
    data.transactions.map((row) => [row.handle, row] as const),
  );
  const parentByChild = new Map<number, number>();
  const childrenByParent = new Map<number, number[]>();
  for (const { child, parent } of data.splits) {
    if (child === null || parent === null) continue;
    parentByChild.set(child, parent);
    childrenByParent.set(parent, [
      ...(childrenByParent.get(parent) ?? []),
      child,
    ]);
  }
  const paired = new Set(data.transfers.flatMap(({ from, to }) => [from, to]));

  const categories = new Map<number, number | null>();
  const record = (trade: number, principalLeg: number): void => {
    const interest = roundMoney(interestByHandle.get(trade) ?? 0);
    const parent = parentByChild.get(principalLeg);
    if (!(interest > 0) || parent === undefined) return;
    // A leg Money paired with another row is a transfer, not income.
    const legs = (childrenByParent.get(parent) ?? [])
      .filter((child) => !paired.has(child))
      .map((child) => rowByHandle.get(child))
      .filter((leg) => leg && roundMoney(Math.abs(leg.amount)) === interest);
    if (legs.length === 1) categories.set(trade, legs[0]?.category ?? null);
  };
  for (const { from, to } of data.transfers) {
    if (from === null || to === null) continue;
    record(from, to);
    record(to, from);
  }
  return categories;
}

export interface TradeCategoryInput {
  /** `TRN.hcat` of the trade's own row; null when it has none or a root. */
  readonly category: number | null;
  readonly action: InvestmentAction;
  /** Whether the row pays out accrued interest, on a companion row. */
  readonly paysInterest: boolean;
  /** `interestLegCategories` for this row; null when there is none. */
  readonly interestLegCategory: number | null;
}

export interface TradeCategory {
  /** The category of the accrued-interest companion. */
  readonly interestCategory: number | null;
  /**
   * What is left of the row's own category: nothing, Money's own default for
   * a closing trade, or one the row had and cannot hold.
   */
  readonly leftOff: "nothing" | "default" | "category";
}

/**
 * Places a trade's category.
 *
 * Accrued interest is income of its own, so an interest category goes to its
 * companion: the interest leg's where the payout is a split and the leg has
 * one, else the row's own when it is one of Money's two interest categories.
 * Any other category on the row is the sale's, not the interest's, so it is
 * never moved there: a bond sale stays filed under Capital Gains and its
 * interest uncategorized.
 *
 * A split the transaction mapper keeps drops the companion later, and
 * `reconcileEmbeddedAccruedInterest` reports the category if no leg holds it.
 */
export function placeTradeCategory(input: TradeCategoryInput): TradeCategory {
  const { category } = input;
  const ownInterestCategory =
    category !== null && MNY_INTEREST_CATEGORIES.has(category)
      ? category
      : null;
  const interestCategory = input.paysInterest
    ? (input.interestLegCategory ?? ownInterestCategory)
    : null;

  if (category === null || category === interestCategory) {
    return { interestCategory, leftOff: "nothing" };
  }
  const isDefault =
    category === MNY_CAPITAL_GAINS_CATEGORY &&
    CLOSING_TRADE_ACTIONS.has(input.action);
  return { interestCategory, leftOff: isDefault ? "default" : "category" };
}
