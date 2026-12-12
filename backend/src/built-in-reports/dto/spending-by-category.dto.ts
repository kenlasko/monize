import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CategorySpendingItem {
  @ApiProperty({ example: "uuid-123", nullable: true })
  categoryId: string | null;

  @ApiProperty({ example: "Food & Dining" })
  categoryName: string;

  @ApiProperty({ example: "#3b82f6", nullable: true })
  color: string | null;

  /**
   * Spending in this category, in {@link SpendingByCategoryResponse.currency}.
   *
   * Rows whose currency had no rate are left out of every figure in the
   * response, so when `missingCurrencies` is non-empty this is the part that
   * converted. The response-level completeness is the one flag every surface
   * reads; a per-category one would say the same thing many times over.
   */
  @ApiProperty({ example: 1500.5 })
  total: number;

  /** Share from unrounded aggregates when every category is nonnegative and the complete total is positive. */
  @ApiPropertyOptional({ example: 37.5 })
  percentage?: number;

  /**
   * Of `total`, the categorized investment trading charges (a BUY's, SELL's,
   * REINVEST's or RETURN_OF_CAPITAL's fees and taxes) that are also inside a
   * cost basis or a realized gain (`docs/specs/investment-charges.md` section
   * 10, INV-CHARGE-006). Absent when there are none; `null` while the total
   * is incomplete.
   */
  @ApiPropertyOptional({ example: 25.25, nullable: true })
  tradingCharges?: number | null;
}

/**
 * One effective category group of Spending by Category, asked for with
 * `groupBy=categoryGroup` (docs/future-plans/category-tax-groups.md section
 * 8.4): the fold of the `data` rows `categoryIds` names, so `total` is
 * exactly what those rows add up to. A group whose rows all lacked a rate is
 * listed too, with a zero `total` and its gap, so it is never silently absent.
 */
export class CategoryGroupSpendingItem {
  /** The group, or `null` for "No group" (and Uncategorized). */
  @ApiProperty({ example: "uuid-456", nullable: true })
  categoryGroupId: string | null;

  /** The group's name; `null` for "No group", which the client names. */
  @ApiProperty({ example: "Household", nullable: true })
  categoryGroupName: string | null;

  /**
   * The part of the group that converted into the response's `currency`.
   * When `missingCurrencies` is non-empty or `excludedCount` above zero, some
   * of the group's rows had no rate and are not in it: a subtotal, never the
   * group's complete spending.
   */
  @ApiProperty({ example: 1500.5 })
  total: number;

  /**
   * Source currencies of this group's rows with no usable rate, so those rows
   * are not in `total`. Empty when the group is complete; one group's gap
   * never marks another.
   */
  @ApiProperty({ type: [String], example: [] })
  missingCurrencies: string[];

  /** How many of this group's aggregate rows were left out of `total`. */
  @ApiProperty({ example: 0 })
  excludedCount: number;

  /** Present exactly when the category rows carry shares. */
  @ApiPropertyOptional({ example: 37.5 })
  percentage?: number;

  /** The `data` rows' `categoryId`s this group sums (`null` is Uncategorized). */
  @ApiProperty({ type: [String], nullable: true })
  categoryIds: (string | null)[];
}

export class SpendingByCategoryResponse {
  /** Present on reports that retain fully refunded and net-credit expense categories. */
  @ApiPropertyOptional({ example: true })
  netSpending?: true;

  /**
   * Expense categories with activity, including a zero or negative net, plus
   * other buckets that net to spending over the window, largest first. The
   * full list, not a top-N: a caller that draws fewer decides its own cut and
   * can still say what it merged. The Spending by Category report lists them
   * all and the dashboard widget keeps eleven, folding the tail into Other.
   */
  @ApiProperty({ type: [CategorySpendingItem] })
  data: CategorySpendingItem[];

  /**
   * Total spent, or `null` when any row could not be converted into
   * {@link currency} -- a missing rate makes the total unknowable, never
   * smaller. `knownSpending` carries the part that did convert.
   */
  @ApiProperty({ example: 5000.0, nullable: true })
  totalSpending: number | null;

  /**
   * What `data`'s rows add up to, rounded once from their unrounded sums, so
   * it can sit a ten-thousandth from the sum of the rounded rows
   * (docs/specs/report-rounding-and-aggregation.md rule 4). Equals
   * `totalSpending` when nothing was excluded; otherwise it is a subtotal and
   * must be labelled as one, never under "Total".
   */
  @ApiProperty({ example: 5000.0 })
  knownSpending: number;

  /**
   * Of the spending, the categorized investment trading charges that are also
   * inside a cost basis or a realized gain (spec section 10): a surface shows
   * "of which X is also inside your investment gains" when it is not zero.
   * `null` while `totalSpending` is.
   */
  @ApiPropertyOptional({ example: 25.25, nullable: true })
  tradingCharges?: number | null;

  /** Reporting currency every figure above is expressed in. */
  @ApiProperty({ example: "CAD" })
  currency: string;

  /**
   * Source currencies with no usable rate into {@link currency}, so their rows
   * are in none of the figures above. Empty when the report is complete.
   */
  @ApiProperty({ type: [String], example: ["JPY"] })
  missingCurrencies: string[];

  /** How many aggregate rows were left out, by any cause. */
  @ApiProperty({ example: 0 })
  excludedCount: number;

  /**
   * Spending by effective category group, largest first; present only with
   * `groupBy=categoryGroup`, when `data` lists leaf categories (no roll-up).
   */
  @ApiPropertyOptional({ type: [CategoryGroupSpendingItem] })
  categoryGroups?: CategoryGroupSpendingItem[];
}
