import { MONEY_SCALE, sumMoney } from "../common/round.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";

/**
 * The base action each Money-vocabulary refinement behaves as (issue #1149).
 *
 * A refinement moves shares and cash exactly like its base -- REINVEST_INTEREST
 * buys shares with money that never lands as cash, REDEEM is a disposal with
 * proceeds -- and differs only in the kind of income it records, which is what
 * tax reporting needs. Every financial fold (share replay, cash impact, cost
 * basis, balance effects) normalizes through `baseInvestmentAction` first, so a
 * refinement cannot drift from its base one switch at a time; only surfaces
 * that classify income read the raw action.
 */
const BASE_ACTION_BY_REFINEMENT: ReadonlyMap<
  InvestmentAction | string,
  InvestmentAction
> = new Map([
  [InvestmentAction.REINVEST_INTEREST, InvestmentAction.REINVEST],
  [InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT, InvestmentAction.REINVEST],
  [InvestmentAction.REINVEST_CAPITAL_GAIN_LONG, InvestmentAction.REINVEST],
  [InvestmentAction.CAPITAL_GAIN_SHORT, InvestmentAction.CAPITAL_GAIN],
  [InvestmentAction.CAPITAL_GAIN_LONG, InvestmentAction.CAPITAL_GAIN],
  [InvestmentAction.REDEEM, InvestmentAction.SELL],
  [InvestmentAction.CAPITAL_GAIN_MEDIUM, InvestmentAction.CAPITAL_GAIN],
  [InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM, InvestmentAction.REINVEST],
  [InvestmentAction.MISC_INCOME, InvestmentAction.DIVIDEND],
  [InvestmentAction.SHORT_SELL, InvestmentAction.SELL],
  [InvestmentAction.BUY_TO_COVER, InvestmentAction.BUY],
  // Traded option trades (issue #3166, `docs/specs/stock-options.md`). Sell
  // to Open and Buy to Close fold as SHORT_SELL and BUY_TO_COVER do (a written
  // option is a short), which `SHORT_OPENING_ACTIONS` carries.
  [InvestmentAction.BUY_TO_OPEN, InvestmentAction.BUY],
  [InvestmentAction.SELL_TO_CLOSE, InvestmentAction.SELL],
  [InvestmentAction.SELL_TO_OPEN, InvestmentAction.SELL],
  [InvestmentAction.BUY_TO_CLOSE, InvestmentAction.BUY],
]);

/**
 * The actions that may open a short position: a sale whose units beyond the
 * long position held become a short, its proceeds held as a credit until a
 * purchase covers them (`docs/specs/money-investment-activities.md` section
 * 2.1). A written option is a short, so Sell to Open is one
 * (`docs/specs/stock-options.md`, SO-1). Every basis fold and the oversell
 * check read this set, never `=== SHORT_SELL`, so the four folds cannot
 * disagree about which rows open a short.
 */
export const SHORT_OPENING_ACTIONS: ReadonlySet<InvestmentAction | string> =
  new Set([InvestmentAction.SHORT_SELL, InvestmentAction.SELL_TO_OPEN]);

/**
 * The action whose financial behaviour governs `action` -- itself, unless it is
 * one of the Money-vocabulary refinements above.
 */
export function baseInvestmentAction(
  action: InvestmentAction | string,
): InvestmentAction | string {
  return BASE_ACTION_BY_REFINEMENT.get(action) ?? action;
}

/**
 * Every action whose base is one of `bases`, refinements included, for a
 * list written over base actions (a raw-SQL `= ANY($n)`, a lookup set) that a
 * new refinement must not fall out of.
 */
export function actionsWithBase(
  bases: readonly (InvestmentAction | string)[],
): InvestmentAction[] {
  return Object.values(InvestmentAction).filter((action) =>
    bases.includes(baseInvestmentAction(action)),
  );
}

/**
 * The order every ledger replay reads `investment_transactions` in.
 *
 * A position is a function of *economic* order, not of the order the rows were
 * entered in: a back-dated SELL entered after a later BUY still relieves basis
 * before that BUY blends in. `transaction_date` alone is not a total order --
 * rows written by one import or one split share `created_at` to the microsecond
 * -- so the primary key breaks the remaining tie and makes the replay a pure
 * function of the ledger's contents rather than of the plan PostgreSQL happened
 * to choose. Without the `id` leg two replays of the same unchanged ledger could
 * relieve basis in different orders and store two different average costs.
 *
 * Use this constant for a TypeORM `order`, and `INVESTMENT_REPLAY_ORDER_SQL`
 * for a raw `SELECT`, rather than restating the columns.
 */
export const INVESTMENT_REPLAY_ORDER = {
  transactionDate: "ASC",
  createdAt: "ASC",
  id: "ASC",
} as const;

/** `INVESTMENT_REPLAY_ORDER` spelled for a raw `ORDER BY`. */
export const INVESTMENT_REPLAY_ORDER_SQL =
  "transaction_date ASC, created_at ASC, id ASC";

/**
 * `rows` in replay order with the TRANSFER_OUT leg of a transfer ahead of its
 * TRANSFER_IN leg (A26-M21, A26-M22).
 *
 * Both legs of a transfer are written in one transaction, so `created_at` -- a
 * statement timestamp -- is identical on the pair and the SQL order between
 * them is whatever the plan happens to produce. The OUT leg has to be seen
 * first, because it is what tells the IN leg what the shares cost. Only the
 * legs are reordered: within one instant, the places the transfer legs hold are
 * filled again with the OUT legs first and then the IN legs, each in the order
 * they came, and every other row keeps its place. The input is not modified.
 *
 * Not a comparator that ranks every OUT leg ahead of every other row and every
 * IN leg behind: that order is not transitive, so the sort was free to put an
 * unrelated row of the same instant on the wrong side of a leg -- a cover of a
 * short moved in ahead of the IN leg that hands over its credit, as one Money
 * import writes them (`docs/specs/money-investment-activities.md` section 2.2).
 *
 * Every fold that hands a transferred-in lot the basis its source released
 * reads its rows through this, so the carry cannot depend on which leg the
 * database happened to return first.
 */
export function orderTransferOutBeforeIn<
  T extends {
    transactionDate: string;
    createdAt: Date;
    action: InvestmentAction | string;
  },
>(rows: readonly T[]): T[] {
  // Stable, so rows of one instant keep the order they came in.
  const sorted = [...rows].sort((a, b) => {
    if (a.transactionDate !== b.transactionDate) {
      return a.transactionDate < b.transactionDate ? -1 : 1;
    }
    return Number(a.createdAt) - Number(b.createdAt);
  });
  const isLeg = (row: T) =>
    row.action === InvestmentAction.TRANSFER_OUT ||
    row.action === InvestmentAction.TRANSFER_IN;
  const ordered: T[] = [];
  let start = 0;
  while (start < sorted.length) {
    let end = start + 1;
    while (
      end < sorted.length &&
      sorted[end].transactionDate === sorted[start].transactionDate &&
      Number(sorted[end].createdAt) === Number(sorted[start].createdAt)
    ) {
      end += 1;
    }
    const run = sorted.slice(start, end);
    const legs = [
      ...run.filter((row) => row.action === InvestmentAction.TRANSFER_OUT),
      ...run.filter((row) => row.action === InvestmentAction.TRANSFER_IN),
    ];
    let next = 0;
    for (const row of run) ordered.push(isLeg(row) ? legs[next++] : row);
    start = end;
  }
  return ordered;
}

/**
 * The canonical share-count effect of one investment action.
 *
 * Every surface that reconstructs a position from its transaction history --
 * the live holdings rebuild, the historical net-worth replay, the cost-basis
 * and capital-gains replays -- folds the same list of actions in the same
 * direction. Written out per call site the list drifts, and the drift is
 * invisible because each copy is internally consistent: three net-worth
 * reducers added a SPLIT's ratio to the share count (10 shares + a 2-for-1
 * ratio = 12) while the holdings service multiplied by it (= 20), so the same
 * position was worth 600 on the history chart and 1,000 on the holdings page.
 * The same three copies omitted ADD_SHARES and REMOVE_SHARES entirely, so
 * shares booked without a purchase never appeared in any historical chart.
 *
 * `quantity` means different things per action and that is the point of
 * centralizing it:
 * - BUY / REINVEST / TRANSFER_IN / ADD_SHARES -- shares acquired, added.
 * - SELL / TRANSFER_OUT / REMOVE_SHARES -- shares disposed of, subtracted.
 * - SPLIT -- a **ratio**, not a share count. The position is multiplied by it,
 *   which is what preserves total cost basis across a split. A 2-for-1 split
 *   carries `quantity = 2`; a 1-for-2 reverse split carries `0.5`.
 * - EXPIRATION -- the units an expired option closes, unsigned: the position
 *   moves toward zero by them (a long subtracts, a written one adds), and a
 *   flat position stays flat. The server stores the whole position as the
 *   quantity and the oversell check refuses an edit that leaves it closing
 *   anything else (`docs/specs/stock-options.md` section 7).
 * - EXERCISE -- units of a long option exercised: subtracted, as a disposal.
 *   ASSIGNMENT -- units of a written option assigned: added, back toward zero
 *   (`docs/specs/stock-options.md` section 7). The oversell check refuses an
 *   EXERCISE below zero and an ASSIGNMENT above it.
 * - DIVIDEND / INTEREST / CAPITAL_GAIN / RETURN_OF_CAPITAL -- cash only, no
 *   share movement (a return of capital moves basis instead; see
 *   `applyReturnOfCapital`).
 * - ADJUST_COST_BASIS -- basis only, no shares and no cash
 *   (`applyBasisAdjustment`).
 *
 * A non-positive SPLIT ratio is not applied: it would zero or invert a real
 * position, and a row that cannot say what the split was is not evidence that
 * the shares went away.
 */
export function applyActionToQuantity(
  currentQuantity: number,
  action: InvestmentAction | string,
  quantity: number,
): number {
  switch (baseInvestmentAction(action)) {
    case InvestmentAction.BUY:
    case InvestmentAction.REINVEST:
    case InvestmentAction.TRANSFER_IN:
    case InvestmentAction.ADD_SHARES:
      return currentQuantity + quantity;
    case InvestmentAction.SELL:
    case InvestmentAction.TRANSFER_OUT:
    case InvestmentAction.REMOVE_SHARES:
    case InvestmentAction.EXERCISE:
      return currentQuantity - quantity;
    case InvestmentAction.ASSIGNMENT:
      return currentQuantity + quantity;
    case InvestmentAction.SPLIT:
      return quantity > 0 ? currentQuantity * quantity : currentQuantity;
    case InvestmentAction.EXPIRATION:
      if (currentQuantity > 0) return currentQuantity - quantity;
      if (currentQuantity < 0) return currentQuantity + quantity;
      return currentQuantity;
    default:
      // DIVIDEND / INTEREST / CAPITAL_GAIN / RETURN_OF_CAPITAL / MISC_EXPENSE
      // move cash, not shares; the OPTION_* events and ADJUST_COST_BASIS move
      // neither.
      return currentQuantity;
  }
}

/**
 * Actions that move shares, and therefore the ones a quantity replay must read.
 * A replay that filters its input by action list uses this rather than spelling
 * the list out, so a new action cannot be silently dropped from one surface.
 */
export const SHARE_MOVING_ACTIONS: readonly InvestmentAction[] = [
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.REINVEST,
  InvestmentAction.TRANSFER_IN,
  InvestmentAction.TRANSFER_OUT,
  InvestmentAction.ADD_SHARES,
  InvestmentAction.REMOVE_SHARES,
  InvestmentAction.SPLIT,
  // Money-vocabulary refinements that move shares, exactly as their base does.
  InvestmentAction.REINVEST_INTEREST,
  InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
  InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
  InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
  InvestmentAction.REDEEM,
  InvestmentAction.SHORT_SELL,
  InvestmentAction.BUY_TO_COVER,
  InvestmentAction.BUY_TO_OPEN,
  InvestmentAction.SELL_TO_CLOSE,
  InvestmentAction.SELL_TO_OPEN,
  InvestmentAction.BUY_TO_CLOSE,
  // Closes a traded option's whole position at zero (no price, no cash).
  InvestmentAction.EXPIRATION,
  // Close units of a long or a written option; the linked stock leg pays.
  InvestmentAction.EXERCISE,
  InvestmentAction.ASSIGNMENT,
];

/**
 * Trades executed at a market price: the actions whose stored `price` can
 * stand in for a quote on a day the catalogue has none, and whose value moves
 * a portfolio's cash-flow series. TRANSFER_IN/OUT legs carry a carried cost
 * basis rather than the market price on the transfer date, so they are
 * deliberately absent. Raw-SQL readers pass this through `= ANY($n)` instead
 * of restating the list as string literals -- the restated copies are how the
 * Money refinements would silently fall out of the price-derivation and
 * net-worth queries.
 */
export const MARKET_PRICED_TRADE_ACTIONS: readonly InvestmentAction[] = [
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.REINVEST,
  InvestmentAction.REINVEST_INTEREST,
  InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
  InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
  InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
  InvestmentAction.REDEEM,
  InvestmentAction.SHORT_SELL,
  InvestmentAction.BUY_TO_COVER,
  InvestmentAction.BUY_TO_OPEN,
  InvestmentAction.SELL_TO_CLOSE,
  InvestmentAction.SELL_TO_OPEN,
  InvestmentAction.BUY_TO_CLOSE,
];

/**
 * Actions whose `totalAmount` is cash income paid into the sleeve. The raw
 * value keeps the income kind (interest versus short- versus long-term gain);
 * the base collapses the kinds for surfaces that only need "income".
 */
export const CASH_INCOME_ACTIONS: readonly InvestmentAction[] = [
  InvestmentAction.DIVIDEND,
  InvestmentAction.INTEREST,
  InvestmentAction.CAPITAL_GAIN,
  InvestmentAction.CAPITAL_GAIN_SHORT,
  InvestmentAction.CAPITAL_GAIN_LONG,
  InvestmentAction.CAPITAL_GAIN_MEDIUM,
  InvestmentAction.MISC_INCOME,
];

/**
 * The income each reinvestment records. A reinvest is a distribution paid in
 * shares rather than cash: it is income of the same kind as its cash twin (it
 * is on the 1099-DIV like one, and Money counted it as one), and it buys the
 * shares at the same moment, so no cash moves.
 *
 * Income surfaces count it through {@link incomeKind}. A formula whose market
 * value already holds the reinvested shares and whose base does not hold their
 * cost (a period return, net invested) reads `CASH_INCOME_ACTIONS` instead,
 * because adding the distribution there counts the same value twice.
 */
const INCOME_KIND_BY_REINVEST_ACTION: ReadonlyMap<
  InvestmentAction | string,
  InvestmentAction
> = new Map([
  [InvestmentAction.REINVEST, InvestmentAction.DIVIDEND],
  [InvestmentAction.REINVEST_INTEREST, InvestmentAction.INTEREST],
  [
    InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
    InvestmentAction.CAPITAL_GAIN_SHORT,
  ],
  [
    InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
    InvestmentAction.CAPITAL_GAIN_LONG,
  ],
  [
    InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
    InvestmentAction.CAPITAL_GAIN_MEDIUM,
  ],
]);

/** The actions that record a distribution paid in shares. */
export const REINVESTED_INCOME_ACTIONS: readonly InvestmentAction[] = [
  ...INCOME_KIND_BY_REINVEST_ACTION.keys(),
] as InvestmentAction[];

/**
 * The kind of income `action` records, as the cash-income action it equals
 * (DIVIDEND, INTEREST, CAPITAL_GAIN or a short/long refinement), or `null` for
 * an action that records none. `baseInvestmentAction` of the answer collapses
 * the kinds for a surface that only needs dividend / interest / capital gain.
 */
export function incomeKind(
  action: InvestmentAction | string,
): InvestmentAction | null {
  if (CASH_INCOME_ACTIONS.includes(action as InvestmentAction)) {
    return action as InvestmentAction;
  }
  return INCOME_KIND_BY_REINVEST_ACTION.get(action) ?? null;
}

/**
 * What a reinvested distribution came to, in the security's currency, unsigned.
 *
 * The stored total is the fact when the row has one -- an imported reinvest
 * keeps the file's amount, and some files carry no price beside it. A row
 * created in the app stores no total for a reinvest, so it is valued as its
 * shares entered the basis: quantity x price + commission (`acquisitionCost`
 * without a rate). Either way a gain measured as `value + income - cost` nets
 * the reinvestment to the distribution it was. `null` when the row carries
 * neither a total nor a price.
 */
export function reinvestedIncomeAmount(tx: {
  quantity?: number | string | null;
  price?: number | string | null;
  commission?: number | string | null;
  totalAmount?: number | string | null;
}): number | null {
  const total = Number(tx.totalAmount);
  if (Number.isFinite(total) && total !== 0) return Math.abs(total);
  return acquisitionCost(tx);
}

/**
 * The income one row records, in the security's currency: the GROSS, what the
 * security paid before any fee or tax came off it
 * (`docs/specs/investment-charges.md` section 5.3, INV-CHARGE-002).
 *
 * A cash distribution's `totalAmount` is the net that was deposited, so its
 * gross is `totalAmount + commission`, a sum of two stored money figures and
 * never `quantity x price`. A reinvested distribution's is
 * {@link reinvestedIncomeAmount}, which already holds its charges. 0 for a row
 * that records no income.
 *
 * This is the figure for a surface that reports income: the Dividend Income
 * and Security Performance reports, the investment report's Income, security
 * detail dividends, the assistant's `incomeByCurrency`. A figure that measures
 * a gain or a return reads {@link investmentIncomeReceived} instead: the
 * charge of a cash distribution is in no cost basis, so a result that counted
 * the gross would report money that never arrived.
 *
 * A legacy reinvest with neither a total nor a price counts 0: the cost basis
 * leaves the same row out (`acquisitionCost` returns `null`), and a gain read
 * as `value + income - cost` stays consistent only if income leaves it out too.
 * A VOID row is the caller's to drop, as every total over these rows does.
 */
export function investmentIncomeAmount(tx: {
  action: InvestmentAction | string;
  quantity?: number | string | null;
  price?: number | string | null;
  commission?: number | string | null;
  totalAmount?: number | string | null;
}): number {
  if (CASH_INCOME_ACTIONS.includes(tx.action as InvestmentAction)) {
    // At the columns' own scale: two stored figures added exactly.
    return sumMoney(
      [Number(tx.totalAmount) || 0, Number(tx.commission) || 0],
      MONEY_SCALE,
    );
  }
  if (INCOME_KIND_BY_REINVEST_ACTION.has(tx.action)) {
    return reinvestedIncomeAmount(tx) ?? 0;
  }
  return 0;
}

/**
 * The income one row actually delivered, in the security's currency: the NET.
 * A cash distribution's `totalAmount`, the deposit; a reinvested one's
 * {@link reinvestedIncomeAmount}, unchanged, because its charges are in its
 * cost and `value + income - cost` already nets them; 0 for a row that records
 * no income.
 *
 * The figure for anything that measures a gain or a return: a gain read as
 * `value + income - cost`, a period return, Net Invested, a time- or
 * money-weighted return (spec 5.3).
 */
export function investmentIncomeReceived(tx: {
  action: InvestmentAction | string;
  quantity?: number | string | null;
  price?: number | string | null;
  commission?: number | string | null;
  totalAmount?: number | string | null;
}): number {
  if (CASH_INCOME_ACTIONS.includes(tx.action as InvestmentAction)) {
    return Number(tx.totalAmount) || 0;
  }
  if (INCOME_KIND_BY_REINVEST_ACTION.has(tx.action)) {
    return reinvestedIncomeAmount(tx) ?? 0;
  }
  return 0;
}

/**
 * What an action does to the INVESTED part of a portfolio -- the securities,
 * with the cash beside them left out.
 *
 * The invested part's P&L and time-weighted return
 * (`docs/specs/portfolio-period-result.md` section 10) need exactly this
 * classification, and it is the one list that decides it:
 *
 * - `capitalIn` -- value entering the invested part. Buying is not earning, so
 *   it must cancel out of the result and enter the base of the return.
 * - `capitalOut` -- value leaving it. Selling is not losing; the proceeds are
 *   what the position came to, and the cash they become earns nothing after.
 * - `income` -- cash the invested part paid out and therefore EARNED. It leaves
 *   as cash and stays in the result.
 * - `reinvestedIncome` -- REINVEST and its refinements: a distribution the
 *   invested part earned and put straight back into shares, the DIVIDEND and
 *   BUY it stands for in one row. A surface prints it in BOTH the income and
 *   the capital figure, so the result they add up to is unchanged; the return
 *   chains read neither, because its shares are already in the day's value and
 *   no value crossed the boundary.
 * - `none` -- SPLIT moves no value (it is a ratio); an OPTION_* event records
 *   what happened to an option and moves nothing; MISC_EXPENSE is paid from
 *   the cash beside the securities, so it leaves the cash part, not this one;
 *   an EXPIRATION closes a position at zero with nothing crossing the
 *   boundary, so the value it held is the result (a loss on a long, a gain on
 *   a written option), as a security that falls to nothing is; an EXERCISE
 *   or ASSIGNMENT closes option units with nothing crossing either, and the
 *   linked stock leg is the BUY or SELL whose cash does cross; an
 *   ADJUST_COST_BASIS corrects what the shares cost and moves no value.
 *
 * RETURN_OF_CAPITAL is `capitalOut`: the security pays back part of what was
 * invested in it, so value leaves the invested part as cash without being
 * earned -- the price falls by what was returned, and counting the cash as
 * income would report the same value as a gain it never was.
 *
 * Keyed by BASE action, so a Money-vocabulary refinement cannot fall out of the
 * classification by being forgotten here -- `investedFlowKind` normalizes
 * first. `investment-replay.util.spec.ts` holds every `InvestmentAction` member
 * to a kind, so a new action is a failing test rather than a silent zero in a
 * capital flow.
 */
export type InvestedFlowKind =
  "capitalIn" | "capitalOut" | "income" | "reinvestedIncome" | "none";

export const INVESTED_FLOW_KIND_BY_BASE_ACTION: ReadonlyMap<
  InvestmentAction,
  InvestedFlowKind
> = new Map([
  [InvestmentAction.BUY, "capitalIn" as const],
  [InvestmentAction.TRANSFER_IN, "capitalIn" as const],
  [InvestmentAction.ADD_SHARES, "capitalIn" as const],
  [InvestmentAction.SELL, "capitalOut" as const],
  [InvestmentAction.TRANSFER_OUT, "capitalOut" as const],
  [InvestmentAction.REMOVE_SHARES, "capitalOut" as const],
  [InvestmentAction.RETURN_OF_CAPITAL, "capitalOut" as const],
  [InvestmentAction.DIVIDEND, "income" as const],
  [InvestmentAction.INTEREST, "income" as const],
  [InvestmentAction.CAPITAL_GAIN, "income" as const],
  [InvestmentAction.REINVEST, "reinvestedIncome" as const],
  [InvestmentAction.SPLIT, "none" as const],
  [InvestmentAction.MISC_EXPENSE, "none" as const],
  [InvestmentAction.OPTION_GRANT, "none" as const],
  [InvestmentAction.OPTION_VEST, "none" as const],
  [InvestmentAction.OPTION_EXERCISE, "none" as const],
  [InvestmentAction.OPTION_EXPIRE, "none" as const],
  [InvestmentAction.EXPIRATION, "none" as const],
  [InvestmentAction.EXERCISE, "none" as const],
  [InvestmentAction.ASSIGNMENT, "none" as const],
  [InvestmentAction.ADJUST_COST_BASIS, "none" as const],
]);

/** What `action` does to the invested part; `none` for anything that moves no value. */
export function investedFlowKind(
  action: InvestmentAction | string,
): InvestedFlowKind {
  return (
    INVESTED_FLOW_KIND_BY_BASE_ACTION.get(
      baseInvestmentAction(action) as InvestmentAction,
    ) ?? "none"
  );
}

/**
 * The only actions allowed to use an explicit funding account: a BUY draws the
 * purchase cost from it, a SELL deposits the proceeds into it. Cash-bearing
 * DIVIDEND / INTEREST / CAPITAL_GAIN settle against the brokerage's linked cash
 * account; REINVEST and the share-only actions have no external cash leg at all.
 * So a funding account stored on any non-BUY/SELL action is stale and must never
 * route the money (issue #1154).
 *
 * Centralized so the scheduled-transaction service (which clears the column on
 * write and ignores it on post) and the MNY import writer (which must not
 * persist one on a non-funding action) share one authority rather than each
 * spelling out `{BUY, SELL}` and drifting apart.
 *
 * REDEEM is a sale in behaviour (`baseInvestmentAction`), so its proceeds
 * route to a funding account exactly as a SELL's do -- the transaction form
 * offers the field for it, and a set without it would silently clear what the
 * form stored.
 */
export const FUNDING_ACCOUNT_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.REDEEM,
  InvestmentAction.SHORT_SELL,
  InvestmentAction.BUY_TO_COVER,
  InvestmentAction.BUY_TO_OPEN,
  InvestmentAction.SELL_TO_CLOSE,
  InvestmentAction.SELL_TO_OPEN,
  InvestmentAction.BUY_TO_CLOSE,
]);

/**
 * The base actions a row must name a security for: every action that moves
 * shares or a basis, and the option events, which record what happened to
 * one option. A refinement requires what its base does. The cash actions do
 * not (a dividend or interest may arrive with no security named).
 */
const SECURITY_REQUIRED_BASE_ACTIONS: ReadonlySet<InvestmentAction | string> =
  new Set([
    InvestmentAction.BUY,
    InvestmentAction.SELL,
    InvestmentAction.SPLIT,
    InvestmentAction.REINVEST,
    InvestmentAction.ADD_SHARES,
    InvestmentAction.REMOVE_SHARES,
    // A return of capital reduces one security's basis, so it must name it.
    InvestmentAction.RETURN_OF_CAPITAL,
    InvestmentAction.OPTION_GRANT,
    InvestmentAction.OPTION_VEST,
    InvestmentAction.OPTION_EXERCISE,
    InvestmentAction.OPTION_EXPIRE,
    // Closes the position in one option security.
    InvestmentAction.EXPIRATION,
    // Close units of one option security.
    InvestmentAction.EXERCISE,
    InvestmentAction.ASSIGNMENT,
    // Changes what the position in one security cost.
    InvestmentAction.ADJUST_COST_BASIS,
  ]);

/** Whether a row of `action` must name a security. */
export function actionRequiresSecurity(
  action: InvestmentAction | string,
): boolean {
  return SECURITY_REQUIRED_BASE_ACTIONS.has(baseInvestmentAction(action));
}

/**
 * The traded option closings that write a linked stock leg
 * (`docs/specs/stock-options.md` sections 6.3 and 7): EXERCISE of a long
 * option and ASSIGNMENT of a written one. Each closes units of the option,
 * moves no cash and realizes nothing; its stock leg is a plain BUY or SELL of
 * the underlying at the strike that pays the cash and carries the option's
 * basis or credit (`basisAdjustment`).
 */
export const EXERCISE_ASSIGNMENT_ACTIONS: ReadonlySet<
  InvestmentAction | string
> = new Set([InvestmentAction.EXERCISE, InvestmentAction.ASSIGNMENT]);

/** Whether `action` is an EXERCISE or an ASSIGNMENT of a traded option. */
export function isExerciseOrAssignment(
  action: InvestmentAction | string | null | undefined,
): boolean {
  return !!action && EXERCISE_ASSIGNMENT_ACTIONS.has(action);
}

/**
 * Whether a row is the stock leg of an option exercise: a plain BUY or SELL
 * stored with `exerciseLeg` (`docs/specs/stock-options.md` section 6.3) and
 * still linked (`linkedTransactionId`) to its option leg. The column decides,
 * never the link alone: the KMyMoney and Money imports also link a BUY or SELL
 * to its accrued-interest INTEREST companion, and such a row's NULL
 * `basisAdjustment` means no adjustment, not an unknown option basis. Both
 * kinds are meant, a traded option's EXERCISE or ASSIGNMENT leg and an
 * employee option exercise's BUY and SELL (linked to its OPTION_EXERCISE):
 * each stores its `basis_adjustment`. A fold reading one security's rows
 * needs no second read across to the option. `notExerciseStockLegSql` reads
 * the same column.
 */
export function isExerciseStockLeg(tx: {
  action?: InvestmentAction | string | null;
  linkedTransactionId?: string | null;
  exerciseLeg?: boolean | null;
}): boolean {
  return (
    tx.exerciseLeg === true &&
    !!tx.linkedTransactionId &&
    (tx.action === InvestmentAction.BUY || tx.action === InvestmentAction.SELL)
  );
}

/**
 * What a row's own basis or proceeds take from the option it was exercised
 * from, in the row's currency (`docs/specs/stock-options.md` section 6.3, SO-3):
 * the stored `basisAdjustment` of a stock leg, `null` when a stock leg stores
 * none (the option's basis was unknown, so this leg's basis or proceeds is
 * unknown, never the strike alone), and 0 for every other row.
 */
export function exerciseBasisAdjustment(tx: {
  action?: InvestmentAction | string | null;
  linkedTransactionId?: string | null;
  exerciseLeg?: boolean | null;
  basisAdjustment?: number | string | null;
}): number | null {
  if (!isExerciseStockLeg(tx)) return 0;
  if (tx.basisAdjustment === null || tx.basisAdjustment === undefined) {
    return null;
  }
  const adjustment = Number(tx.basisAdjustment);
  return Number.isFinite(adjustment) ? adjustment : null;
}

/** The option events: they record history and move neither cash nor shares. */
export const OPTION_EVENT_ACTIONS: readonly InvestmentAction[] = [
  InvestmentAction.OPTION_GRANT,
  InvestmentAction.OPTION_VEST,
  InvestmentAction.OPTION_EXERCISE,
  InvestmentAction.OPTION_EXPIRE,
];

/**
 * What a return of capital paid back, unsigned, or `null` when the row cannot
 * say.
 *
 * The stored total is in the security's currency. Given an `exchangeRate`, the
 * amount is converted with it, the same way `acquisitionCost` converts the
 * basis it is drawn against, so a replay in the settlement account's currency
 * subtracts like from like. A stored zero or negative rate is
 * absent-not-applicable, exactly as there: the reduction is unknown rather
 * than taken at par.
 */
export function returnOfCapitalAmount(tx: {
  totalAmount?: number | string | null;
  exchangeRate?: number | string | null;
}): number | null {
  const total = Math.abs(Number(tx.totalAmount));
  if (!Number.isFinite(total)) return null;
  const rate = tx.exchangeRate == null ? 1 : Number(tx.exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return total * rate;
}

/** A position's basis after a return of capital, and the gain it realized. */
export interface ReturnOfCapitalEffect {
  /** The basis left, never below zero. */
  costBasis: number;
  /** How much of the basis the distribution paid back. */
  basisReturned: number;
  /**
   * What the distribution paid beyond the basis: a realized capital gain on
   * the distribution's date, because there was no cost left for it to return.
   */
  realizedGain: number;
}

/**
 * Apply a return of capital to a position's total cost basis.
 *
 * A return of capital is not income: it hands back part of what the shares
 * cost, so it comes off the basis and a later sale measures its gain against
 * what is left. The basis cannot go below zero -- a position cannot have cost
 * less than nothing -- so whatever exceeds it is a capital gain realized when
 * it was paid, which is how both the IRS (Publication 550, "Nondividend
 * Distributions") and the CRA (negative adjusted cost base) treat it. Every
 * replay that carries a basis folds the row through here, so the holdings
 * page, the realized-gain report and the capital-gains chart cannot disagree
 * about the same distribution. `docs/specs/return-of-capital.md`.
 */
export function applyReturnOfCapital(
  costBasis: number,
  amount: number,
): ReturnOfCapitalEffect {
  const basis = Math.max(costBasis, 0);
  const returned = Math.max(amount, 0);
  const basisReturned = Math.min(basis, returned);
  return {
    costBasis: basis - basisReturned,
    basisReturned,
    realizedGain: returned - basisReturned,
  };
}

/**
 * The basis a security-currency replay keeps after a return of capital row:
 * `applyReturnOfCapital` over the row's stored total, the row's rate not
 * applied. A row that cannot say what it paid leaves the basis as it was.
 */
export function basisAfterReturnOfCapital(
  costBasis: number,
  tx: { totalAmount?: number | string | null },
): number {
  const amount = returnOfCapitalAmount({ totalAmount: tx.totalAmount });
  return amount === null
    ? costBasis
    : applyReturnOfCapital(costBasis, amount).costBasis;
}

/**
 * How far below zero an adjustment may take a basis and still mean "the whole
 * of it": one unit in the fourth decimal place. The amount is stored rounded
 * and a replayed basis is a sum of quotients, so a change that writes off the
 * whole basis can miss it by that much in either direction.
 */
export const BASIS_ADJUSTMENT_TOLERANCE = 0.0001;

/** Whether a row changes a position's cost basis and nothing else. */
export function isBasisAdjustment(
  action: InvestmentAction | string | null | undefined,
): boolean {
  return action === InvestmentAction.ADJUST_COST_BASIS;
}

/**
 * The signed change an ADJUST_COST_BASIS row makes, or `null` when the row
 * cannot say. In the security's currency as stored, or converted at the row's
 * rate when one is given, exactly as `returnOfCapitalAmount` converts what it
 * is drawn against: a stored zero or negative rate is unknown, never par.
 */
export function basisAdjustmentAmount(tx: {
  basisAdjustment?: number | string | null;
  exchangeRate?: number | string | null;
}): number | null {
  if (tx.basisAdjustment === null || tx.basisAdjustment === undefined) {
    return null;
  }
  const amount = Number(tx.basisAdjustment);
  const rate = tx.exchangeRate == null ? 1 : Number(tx.exchangeRate);
  if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate <= 0) {
    return null;
  }
  return amount * rate;
}

/** A position's basis after an adjustment, and whether it is still a figure. */
export interface BasisAdjustmentEffect {
  readonly costBasis: number;
  /**
   * False when what the shares cost can no longer be stated: the adjustment
   * has no usable amount, or takes off more than there was.
   */
  readonly known: boolean;
}

/**
 * Apply an ADJUST_COST_BASIS row to a position's total cost
 * (`docs/specs/adjust-cost-basis.md` section 5). The one place the rule is
 * written, called by every replay that carries a basis (INV-HOLDING-002).
 *
 * It realizes nothing, whatever its sign: a decrease is not a return of
 * capital. A write that would take the basis below zero is refused
 * (`resolveBasisAdjustmentWrite`), so only a later edit of the history leads
 * here with more than there is; the basis is then 0 and unknown rather than a
 * gain nobody made. With no units held, or a short whose `costBasis` is minus
 * its credit, there is no cost of held shares to change and the row does
 * nothing.
 */
export function applyBasisAdjustment(
  position: { readonly quantity: number; readonly costBasis: number },
  amount: number | null,
): BasisAdjustmentEffect {
  const { quantity, costBasis } = position;
  if (quantity <= HOLDING_QUANTITY_EPSILON) return { costBasis, known: true };
  if (amount === null) return { costBasis, known: false };
  const adjusted = costBasis + amount;
  return {
    costBasis: Math.max(adjusted, 0),
    known: adjusted >= -BASIS_ADJUSTMENT_TOLERANCE,
  };
}

/**
 * The basis a security-currency replay keeps after an ADJUST_COST_BASIS row:
 * `applyBasisAdjustment` over the stored amount, the row's rate not applied.
 */
export function basisAfterAdjustment(
  quantity: number,
  costBasis: number,
  tx: { basisAdjustment?: number | string | null },
): number {
  return applyBasisAdjustment(
    { quantity, costBasis },
    basisAdjustmentAmount({ basisAdjustment: tx.basisAdjustment }),
  ).costBasis;
}

/**
 * Whether a row moves shares without the ledger saying what they cost: a
 * `REMOVE_SHARES`, or an `ADD_SHARES` with no positive per-share `price`.
 * Basis-carrying replays record that the basis they computed is incomplete
 * rather than treating the shares as free.
 *
 * A priced `ADD_SHARES` is not one of them: its `price` is the cost basis of
 * the shares it adds (an employer match, a gift, shares brought in from
 * another broker), so it is an acquisition of `acquisitionCost(row)` with no
 * cash leg. A stored `0` is the legacy blank, not a free lot, and stays
 * unknown, exactly as `acquisitionCost` reads it.
 *
 * The one place the price test is written: every replay (the holdings
 * rebuild, the as-of replay, the basis fold, the period flows, the investment
 * report) switches on this or `isPricedShareAddition`, so they cannot
 * disagree about the same row (INV-HOLDING-002,
 * `docs/specs/add-shares-cost-basis.md`).
 */
export function isUnknownCostShareMovement(tx: {
  action: InvestmentAction | string;
  price?: number | string | null;
}): boolean {
  if (tx.action === InvestmentAction.REMOVE_SHARES) return true;
  if (tx.action !== InvestmentAction.ADD_SHARES) return false;
  return !hasPositivePrice(tx.price);
}

/**
 * Whether a row is an `ADD_SHARES` that states its cost basis: an acquisition
 * of `acquisitionCost(row)`, with no cash leg and no income.
 */
export function isPricedShareAddition(tx: {
  action: InvestmentAction | string;
  price?: number | string | null;
}): boolean {
  return (
    tx.action === InvestmentAction.ADD_SHARES && !isUnknownCostShareMovement(tx)
  );
}

/**
 * The price an `ADD_SHARES` write stores: a positive price as given, and
 * anything else (absent, `0`) as `null`, so a row whose cost is unknown is
 * never stored as a free one. Other actions keep the price they were given.
 */
export function storedShareAdditionPrice(
  action: InvestmentAction | string,
  price: number | null | undefined,
): number | null | undefined {
  if (action !== InvestmentAction.ADD_SHARES) return price;
  return hasPositivePrice(price) ? price : null;
}

function hasPositivePrice(price: number | string | null | undefined): boolean {
  if (price === null || price === undefined) return false;
  const value = Number(price);
  return Number.isFinite(value) && value > 0;
}

/**
 * What an acquisition cost, in the currency the trade settled in.
 *
 * The commission belongs in the basis: it is part of what was paid to acquire
 * the position, and the linked cash debit already includes it. Leaving it out
 * understates the basis and so overstates every gain and every tax derived
 * from one -- 10 of commission on a 1,000 purchase is 10 of phantom gain.
 *
 * Returns `null` when the row cannot say what the acquisition cost: a missing
 * price is unknown, not free. A stored `0` is *no price* too, not a free
 * acquisition -- before the acquisition guard shipped, `create()` stored
 * `price ?? 0` and the form accepted a blank field, so real databases hold
 * zero-price BUY and REINVEST rows that mean "unknown". Replaying one as a
 * known zero-cost lot understates the basis and overstates every gain and tax
 * drawn from it, the same defect the null case closes arriving by a different
 * route. No legitimate zero can be stored from here on:
 * `assertAcquisitionPriced` refuses it, because a zero-cost purchase is not a
 * concept this application has.
 */
export function acquisitionCost(tx: {
  quantity?: number | string | null;
  price?: number | string | null;
  commission?: number | string | null;
  exchangeRate?: number | string | null;
  /**
   * With `linkedTransactionId`, `exerciseLeg` and `basisAdjustment`: a BUY
   * that is an option exercise's stock leg adds the option basis it carries
   * (`exerciseBasisAdjustment`), and is unknown when that basis is. A caller
   * that leaves them out reads no adjustment.
   */
  action?: InvestmentAction | string | null;
  linkedTransactionId?: string | null;
  exerciseLeg?: boolean | null;
  basisAdjustment?: number | string | null;
  /**
   * The row's executed total, when the caller reads a stored row. It is what
   * the acquisition came to -- commission included, by the same convention
   * `deriveInvestmentTotal` writes it with -- and the price beside it is a
   * quotient of it, so `quantity * price + commission` reproduces it only to
   * within the price's rounding. Given, it is used; absent, the cost is built
   * from the price as it always was.
   */
  totalAmount?: number | string | null;
}): number | null {
  const quantity = Number(tx.quantity) || 0;
  const commission = Number(tx.commission) || 0;
  const hasPrice =
    tx.price !== null &&
    Number.isFinite(Number(tx.price)) &&
    Number(tx.price) > 0;

  if (!hasPrice && (quantity !== 0 || commission !== 0)) {
    return null;
  }
  // A sale's adjustment is its proceeds', never its cost.
  const adjustment =
    tx.action === InvestmentAction.SELL ? 0 : exerciseBasisAdjustment(tx);
  if (adjustment === null) return null;

  const price = Number(tx.price) || 0;
  // An absent rate means the trade settled in its own currency (the entity
  // default is 1). A stored zero or negative rate is absent-not-applicable
  // (`AGENTS.md`: "Rate 1 means same currency, never no rate found"), so
  // the basis is unknown rather than converted at par -- `|| 1` here would
  // bake the silent 1:1 fallback into the one door every basis goes through.
  const rate = tx.exchangeRate == null ? 1 : Number(tx.exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const total =
    tx.totalAmount === null || tx.totalAmount === undefined
      ? null
      : Number(tx.totalAmount);
  if (total !== null && Number.isFinite(total) && total !== 0) {
    return (Math.abs(total) + adjustment) * rate;
  }
  return (quantity * price + commission + adjustment) * rate;
}

/**
 * What a sale's proceeds take from the option it was exercised from
 * (`exerciseBasisAdjustment`), in the row's currency: a SELL that is an
 * exercise's stock leg adds its adjustment (`null` when unknown), every other
 * row 0. Every fold's proceeds side adds it to the cash the row moved.
 */
export function exerciseProceedsAdjustment(tx: {
  action?: InvestmentAction | string | null;
  linkedTransactionId?: string | null;
  exerciseLeg?: boolean | null;
  basisAdjustment?: number | string | null;
}): number | null {
  return tx.action === InvestmentAction.SELL ? exerciseBasisAdjustment(tx) : 0;
}

/**
 * Below this many shares a replayed position is not a holding at all: the
 * stored quantity scale is 8 decimal places, so anything smaller is a rounding
 * residue of the fold rather than a share somebody owns.
 */
export const HOLDING_QUANTITY_EPSILON = 0.00000001;

/**
 * From this many shares up, a stored holding is a position the user holds:
 * the predicate the portfolio views apply (`|quantity| >= 0.0001`) before they
 * show or value a holding. Anything smaller is a residue the Investments page
 * never shows, so a check that asks whether a position is held (whether a closed
 * account still counts, `accountCarriesBalanceSql`) uses this rather than
 * "non-zero", or it answers for shares nobody can see.
 */
export const HELD_QUANTITY_THRESHOLD = 0.0001;

/**
 * The `holdings` row a rebuild writes for a replayed position, or `null` when a
 * rebuild would store no row for it at all.
 *
 * Every rebuild writer projects the fold the same way -- drop the position when
 * the ledger accounts for no shares, and store `averageCost = 0` for a negative
 * (short) quantity, because the per-share basis of shares you do not hold is
 * not a number. The drift report compares the stored row against this rather
 * than against an idea of its own, so what it reports is exactly what a rebuild
 * would change.
 */
export function projectedHoldingRow(
  position: { quantity: number; totalCost: number } | undefined | null,
): { quantity: number; averageCost: number } | null {
  if (!position) return null;
  const { quantity, totalCost } = position;
  if (Math.abs(quantity) <= HOLDING_QUANTITY_EPSILON) return null;
  return { quantity, averageCost: quantity > 0 ? totalCost / quantity : 0 };
}
