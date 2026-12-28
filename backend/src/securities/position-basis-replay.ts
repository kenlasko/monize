import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import {
  acquisitionCost,
  applyActionToQuantity,
  applyBasisAdjustment,
  applyReturnOfCapital,
  baseInvestmentAction,
  basisAdjustmentAmount,
  exerciseBasisAdjustment,
  exerciseProceedsAdjustment,
  HOLDING_QUANTITY_EPSILON,
  isExerciseOrAssignment,
  isUnknownCostShareMovement,
  orderTransferOutBeforeIn,
  returnOfCapitalAmount,
  SHORT_OPENING_ACTIONS,
} from "./investment-replay.util";
import { usableRowRate } from "./investment-row-fx.util";
import { exercisePosition } from "./option-exercise.util";
import { expirePosition, expiryRealizedGain } from "./option-expiry.util";

/**
 * The one fold of a position's cost basis (`docs/specs/realized-gain-basis-and-currency.md`).
 *
 * The cost-basis lots, the realized-gain report and the capital-gains-by-period
 * report each kept their own copy, so a rule fixed in one (an unpriced lot,
 * commission in the basis, a return of capital, a basis in two currencies) was
 * missing in another and the same sale read differently on each. They now read
 * this, and what differs between them is an option, not a second fold.
 *
 * It folds share counts with `applyActionToQuantity`, acquisitions with
 * `acquisitionCost`, distributions with `applyReturnOfCapital` and corrections
 * of the basis with `applyBasisAdjustment`.
 */

/** Why a replayed basis cannot be trusted against the live holding. */
export type ReplayedBasisGap =
  | "quantity_only_action"
  | "unpriced_acquisition"
  | "mixed_basis_currency"
  | "transferred_basis_unknown"
  // An exercise's stock leg whose option basis is unknown
  // (`exerciseBasisAdjustment`), or an exercise that closed units the option
  // position did not hold (`docs/specs/stock-options.md` section 11).
  | "exercise_basis_unknown"
  // An ADJUST_COST_BASIS that takes off more than the position cost, or that
  // states no amount (`docs/specs/adjust-cost-basis.md` section 5).
  | "basis_adjustment_unusable";

/**
 * Where a trade's money landed, in the two roles an account can play. Both maps
 * are keyed by account id and agree for every account that is not a brokerage
 * with a linked cash account.
 */
export interface SettlementCurrencies {
  /** The account's own currency -- what an explicitly named funding account settles in. */
  own: Map<string, string>;
  /** Where a brokerage's cash sits: its linked cash account's currency, or its own. */
  brokerage: Map<string, string>;
  /**
   * What a trade embedded in a split settled in, by `transactionSplitId`: the
   * split's own account's currency. Read before the other two.
   */
  splitParent?: ReadonlyMap<string, string>;
}

/**
 * The rate converting `from` into `to` on `onDate`, or null when none is
 * known. Synchronous because the replay is: the caller resolves rates first
 * (see `PortfolioCalculationService.replayWithRates`).
 */
export type ReplayRateLookup = (
  from: string,
  to: string,
  onDate: string,
) => number | null;

export interface ReplayOptions {
  settlement: SettlementCurrencies;
  /**
   * Without it, a position's basis is in whatever currency its first lot
   * settled in and a second currency makes it `mixed_basis_currency` (the lots
   * replay, whose callers compare `currencyCode` themselves).
   *
   * With it, a position is reported in its holding account's currency: each
   * row's amount is converted into it, or the figure is unknown. A row's own
   * amounts are used where they reach the target (the native amount for the
   * security's currency, the row's rate for its settlement currency) and the
   * market rate on the row's own date otherwise (INV-FX-002, INV-FX-001).
   */
  rateFor?: ReplayRateLookup;
  /**
   * With `rateFor`, report every position in this currency instead of its
   * holding account's: the reader's reporting currency, for a historical cost
   * and a realized gain stated in it. Each acquisition then joins the basis at
   * its own row's amounts or the market rate on its own date, and each sale's
   * proceeds at its own, never today's rate (issue #2106).
   */
  targetCurrency?: string;
  /**
   * A TRANSFER_IN whose paired leg cannot be used: the leg is outside the rows,
   * its source basis is unknown, or the two accounts differ in currency.
   * `own_row` prices it from its own price and rate (the realized-gain and
   * by-period reports' recorded residual); `unknown` marks the basis unknown
   * (the lots replay).
   */
  orphanTransferIn: "own_row" | "unknown";
  /**
   * Fold every amount as the row states it in the security's own currency:
   * no settlement currency, no rate. The basis an option exercise hands its
   * stock leg is read this way (`docs/specs/stock-options.md` section 6.3),
   * so it is in the currency the leg's `basis_adjustment` is stored in.
   * Ignored with `rateFor`.
   */
  inSecurityCurrency?: boolean;
}

export interface PositionState {
  quantity: number;
  costBasis: number;
  /** The currency `costBasis` is in; null when the replay could not settle on one. */
  currencyCode: string | null;
  basisGap: ReplayedBasisGap | null;
}

/** What one row did, for a caller that reports per row. */
export interface ReplayStep {
  /** The position's quantity after the row. */
  quantity: number;
  /** Why the position's basis is unknown after the row; null when it is known. */
  basisGap: ReplayedBasisGap | null;
  /**
   * BUY, REINVEST, TRANSFER_IN and a priced ADD_SHARES: the cost that joined
   * the basis, in the position's currency, or null when the row could not state one.
   */
  acquired?: number | null;
  /** SELL (and REDEEM) and RETURN_OF_CAPITAL: what the row realized. */
  disposal?: {
    /** The basis relieved: a sale's share of the average, a return's part of the basis. */
    basisRelieved: number;
    /** The proceeds in the position's currency; null when they could not be converted. */
    proceeds: number | null;
    /** The proceeds as the row settled them, whatever currency that is. */
    settledProceeds: number;
    /** Why the gain is unknown; null when `realizedGain` is a figure. */
    gap: ReplayedBasisGap | null;
    realizedGain: number | null;
  };
  /**
   * A short sale: the proceeds of the units it sold short, held as a credit
   * rather than realized (`docs/specs/money-investment-activities.md` section
   * 2.1), in the position's currency; null when they could not be converted.
   * Cash the row moved that is in neither `acquired` nor `disposal`.
   */
  shortProceeds?: number | null;
  /**
   * A cover: what the units that closed the short cost, in the position's
   * currency, or null when the row could not state it. Its gain is in
   * `disposal`; units bought beyond the short are in `acquired`.
   */
  coverCost?: number | null;
  /**
   * An EXERCISE or ASSIGNMENT: the option basis (long) or credit (written)
   * it relieved, unsigned, in the position's currency, which moves to the
   * linked stock leg; null when the replay does not know it.
   */
  exerciseRelieved?: number | null;
  /**
   * An exercise's stock leg: the part of `acquired` or `disposal.proceeds`
   * that is the option's basis it carries (`basis_adjustment`), not cash, in
   * the position's currency; null when unknown (the figure it is part of is
   * then null too). A cash-flow reader takes it back out.
   */
  basisAdjustment?: number | null;
  /**
   * An exercise's stock leg whose `basis_adjustment` is unknown: the cash it
   * moved (its cost or proceeds at the strike, fees in), in the position's
   * currency, which is known although `acquired` or `disposal.proceeds` is
   * not (spec 6.3: the period's flows count only the cash). null when the
   * cash itself cannot be converted.
   */
  cashFlow?: number | null;
}

export interface ReplayResult {
  /** Keyed `${accountId}:${securityId}`. */
  positions: Map<string, PositionState>;
  steps: Map<InvestmentTransaction, ReplayStep>;
}

interface Carried {
  amount: number;
  currencyCode: string | null;
  known: boolean;
}

interface Entry extends PositionState {
  /** The holding account's currency when converting; null in the lots replay. */
  target: string | null;
  /**
   * A short position a short sale (`SHORT_OPENING_ACTIONS`, or a short
   * moved in) opened: the quantity
   * is below zero and `costBasis` is minus the credit its sales are holding
   * (`docs/specs/money-investment-activities.md` section 2.1). False for a
   * position below zero only because history oversold it, which keeps the
   * gap it always had.
   */
  short: boolean;
  /** A short moved in whose credit the paired leg has not handed over yet. */
  creditPending: boolean;
}

/** A TRANSFER_OUT that took its account short, waiting for its paired leg. */
interface PendingShortTransfer {
  entry: Entry;
  /** The units it took below zero. */
  units: number;
}

export function replayPositionBasis(
  transactions: readonly InvestmentTransaction[],
  options: ReplayOptions,
): ReplayResult {
  const { settlement, rateFor, orphanTransferIn, targetCurrency } = options;
  // Amounts as each row states them, in the security's currency.
  const inOwnCurrency =
    options.inSecurityCurrency === true && rateFor === undefined;
  const entries = new Map<string, Entry>();
  const steps = new Map<InvestmentTransaction, ReplayStep>();
  // What each TRANSFER_OUT released, keyed by its id, which the IN leg names in
  // `linkedTransactionId`. The OUT leg is read first (`orderTransferOutBeforeIn`).
  const carriedByTransferOut = new Map<string, Carried>();
  // The TRANSFER_OUT legs that moved a short position in (spec section 2.2),
  // keyed by id like `carriedByTransferOut`; their paired TRANSFER_IN hands
  // over the credit.
  const shortByTransferOut = new Map<string, PendingShortTransfer>();

  const settledIn = (
    tx: InvestmentTransaction,
    entry: Entry,
  ): string | undefined => {
    if (inOwnCurrency) return tx.security?.currencyCode ?? tx.securityId ?? "";
    // A trade embedded in a split settled in the split's account.
    const splitParent = tx.transactionSplitId
      ? settlement.splitParent?.get(tx.transactionSplitId)
      : undefined;
    if (splitParent !== undefined) return splitParent;
    // The funding account settles in its own currency; a row with no funding
    // account settles wherever the brokerage's cash sits.
    const found = tx.fundingAccountId
      ? settlement.own.get(tx.fundingAccountId)
      : settlement.brokerage.get(tx.accountId);
    // Converting with nothing recorded for the account: its own currency.
    if (found !== undefined || tx.fundingAccountId) return found;
    return targetCurrency !== undefined
      ? (tx.account?.currencyCode ?? undefined)
      : (entry.target ?? undefined);
  };

  /** `settled` is in `from`; `native` in the security's currency; null when unconvertible. */
  const convert = (
    tx: InvestmentTransaction,
    entry: Entry,
    from: string | undefined,
    settled: number,
    native: number | null,
  ): number | null => {
    if (inOwnCurrency) return native;
    const target = entry.target;
    if (target === null || rateFor === undefined) return settled;
    if (from === undefined) return null;
    const securityCurrency = tx.security?.currencyCode ?? null;
    // Into the reporting currency, the row's own rate only where
    // `usableRowRate` accepts it -- the rule the row factors, net invested and
    // the transaction summary apply: a stored 1 across two currencies is the
    // column's default, not a rate anybody struck. The account-currency
    // replay keeps its recorded behaviour for such legacy rows (A26-M21).
    const ownRateUsable =
      targetCurrency === undefined ||
      native === null ||
      securityCurrency === null ||
      usableRowRate(tx.exchangeRate, securityCurrency, from) !== null;
    if (ownRateUsable && from === target) return settled;
    if (native !== null && securityCurrency === target) return native;
    if (ownRateUsable) {
      const onward = rateFor(from, target, tx.transactionDate);
      if (onward !== null) return settled * onward;
    }
    // No usable own rate, or no onward rate: in the reporting replay, the
    // market rate for the whole pair on the row's date, as
    // `investmentRowRateInto` falls back to.
    if (
      targetCurrency === undefined ||
      native === null ||
      securityCurrency === null ||
      securityCurrency === from
    ) {
      return null;
    }
    const market = rateFor(securityCurrency, target, tx.transactionDate);
    return market === null ? null : native * market;
  };

  const byId = new Map(transactions.map((row) => [row.id, row]));
  // Whether a TRANSFER_OUT is the leg of a short moved in (spec section 2.2):
  // its paired TRANSFER_IN is in this replay and reduces a position that is
  // short as it is read, as the oversell check allows (`mayGoShort`). Any
  // other transfer out of shares never held is the oversell it always was,
  // and its units have no known cost.
  const movesShortIn = (tx: InvestmentTransaction): boolean => {
    const leg = tx.linkedTransactionId
      ? byId.get(tx.linkedTransactionId)
      : undefined;
    if (
      !leg ||
      baseInvestmentAction(leg.action) !== InvestmentAction.TRANSFER_IN ||
      leg.securityId !== tx.securityId
    ) {
      return false;
    }
    const source = entries.get(`${leg.accountId}:${leg.securityId}`);
    return (
      source !== undefined &&
      source.short &&
      source.quantity < -HOLDING_QUANTITY_EPSILON
    );
  };

  for (const tx of orderTransferOutBeforeIn(transactions)) {
    if (!tx.securityId) continue;

    const key = `${tx.accountId}:${tx.securityId}`;
    let entry = entries.get(key);
    if (!entry) {
      const target = rateFor
        ? (targetCurrency ?? tx.account?.currencyCode ?? null)
        : null;
      entry = {
        quantity: 0,
        costBasis: 0,
        currencyCode: target,
        basisGap: null,
        target,
        short: false,
        creditPending: false,
      };
      entries.set(key, entry);
    }
    const position = entry;
    const step: ReplayStep = { quantity: 0, basisGap: null };
    steps.set(tx, step);
    const quantity = Number(tx.quantity) || 0;

    /**
     * What an acquisition paid in cash, the option basis it carries left
     * out, in the position's currency; null when it cannot be stated.
     */
    const cashCost = (): number | null => {
      const cash = {
        quantity: tx.quantity,
        price: tx.price,
        commission: tx.commission,
        totalAmount: tx.totalAmount,
      };
      const cost = acquisitionCost({ ...cash, exchangeRate: tx.exchangeRate });
      const from = settledIn(tx, position);
      if (cost === null || from === undefined) return null;
      return convert(
        tx,
        position,
        from,
        cost,
        acquisitionCost({ ...cash, exchangeRate: 1 }),
      );
    };

    /** An acquisition priced from the row itself. */
    const acquire = (): void => {
      position.quantity = applyActionToQuantity(
        position.quantity,
        tx.action,
        quantity,
      );
      // A stored `0` or a missing price is unknown, not a free acquisition
      // (`acquisitionCost`); the units joined and nothing joined the basis.
      const cost = acquisitionCost(tx);
      // An exercise's stock leg carries the option's basis; unknown there is
      // the leg's basis unknown, never the strike alone (spec 6.3).
      const adjustment = exerciseBasisAdjustment(tx);
      if (adjustment === null) {
        position.basisGap ??= "exercise_basis_unknown";
        step.acquired = null;
        step.basisAdjustment = null;
        step.cashFlow = cashCost();
        return;
      }
      if (cost === null) {
        position.basisGap ??= "unpriced_acquisition";
        step.acquired = null;
        return;
      }
      const from = settledIn(tx, position);
      if (from === undefined) {
        position.basisGap ??= "mixed_basis_currency";
        step.acquired = null;
        return;
      }
      const amount = convert(
        tx,
        position,
        from,
        cost,
        acquisitionCost({
          quantity: tx.quantity,
          price: tx.price,
          commission: tx.commission,
          totalAmount: tx.totalAmount,
          exchangeRate: 1,
          action: tx.action,
          linkedTransactionId: tx.linkedTransactionId,
          exerciseLeg: tx.exerciseLeg,
          basisAdjustment: tx.basisAdjustment,
        }),
      );
      if (amount === null) {
        position.basisGap ??= "mixed_basis_currency";
        step.acquired = null;
        return;
      }
      if (adjustment !== 0) {
        step.basisAdjustment = adjustmentIn(adjustment);
      }
      if (position.target === null) {
        // Acquisitions settled in two currencies cannot be added together.
        if (position.currencyCode === null) position.currencyCode = from;
        else if (position.currencyCode !== from) {
          position.basisGap ??= "mixed_basis_currency";
        }
      }
      position.costBasis += amount;
      step.acquired = amount;
    };

    /**
     * The proceeds of a sale, net of commission, in the position's currency:
     * `totalAmount` is in the security's currency and the row's rate takes it
     * into the settlement currency. An absent rate is the column's own
     * default (settled in the security's currency); a stored zero or negative
     * one cannot convert, and is unknown rather than par.
     */
    const saleProceeds = (): {
      settled: number;
      proceeds: number | null;
      gap?: ReplayedBasisGap;
    } => {
      // An exercise's stock leg adds the option basis it carries to what the
      // sale realized (spec 6.3); it moved no cash.
      const adjustment = exerciseProceedsAdjustment(tx);
      const total = Number(tx.totalAmount) + (adjustment ?? 0);
      const rate = tx.exchangeRate == null ? 1 : Number(tx.exchangeRate);
      const rateUsable = Number.isFinite(rate) && rate > 0;
      const settled = rateUsable ? total * rate : total;
      if (adjustment === null) {
        // What this sale realized is unknown; the basis left is not, and
        // neither is the cash it brought in.
        step.basisAdjustment = null;
        step.cashFlow = rateUsable
          ? convert(tx, position, settledIn(tx, position), settled, total)
          : null;
        return { settled, proceeds: null, gap: "exercise_basis_unknown" };
      }
      const proceeds = rateUsable
        ? convert(tx, position, settledIn(tx, position), settled, total)
        : null;
      if (adjustment !== 0 && proceeds !== null) {
        step.basisAdjustment = adjustmentIn(adjustment);
      }
      return { settled, proceeds };
    };

    /** A stock leg's `basis_adjustment` in the position's currency, as its amounts are taken. */
    const adjustmentIn = (adjustment: number): number | null => {
      const rate = tx.exchangeRate == null ? 1 : Number(tx.exchangeRate);
      if (!Number.isFinite(rate) || rate <= 0) return null;
      return convert(
        tx,
        position,
        settledIn(tx, position),
        adjustment * rate,
        adjustment,
      );
    };

    switch (baseInvestmentAction(tx.action)) {
      case InvestmentAction.BUY:
        // A purchase of no units (a fee-only row) covers nothing: its cost
        // is the position's like any other purchase's.
        if (
          position.short &&
          position.quantity < 0 &&
          quantity > HOLDING_QUANTITY_EPSILON
        ) {
          coverShort(tx, position, step, quantity, acquire);
          break;
        }
        acquire();
        break;
      case InvestmentAction.REINVEST:
        acquire();
        break;
      // A transfer is neither a sale nor a purchase: the destination takes the
      // basis the source gave up (A26-M21).
      case InvestmentAction.TRANSFER_IN: {
        const movedShort = tx.linkedTransactionId
          ? shortByTransferOut.get(tx.linkedTransactionId)
          : undefined;
        if (movedShort && position.short && position.quantity < 0) {
          // A short moved out of this account (spec section 2.2): the units
          // come back and their share of the credit goes with them.
          const units = Math.min(quantity, -position.quantity);
          const share = units / -position.quantity;
          const credit = -position.costBasis * share;
          position.costBasis += credit;
          position.quantity = applyActionToQuantity(
            position.quantity,
            tx.action,
            quantity,
          );
          const destination = movedShort.entry;
          const sameCurrency =
            destination.target !== null
              ? destination.target === position.target
              : destination.currencyCode === null ||
                destination.currencyCode === position.currencyCode;
          if (
            position.basisGap === null &&
            !position.creditPending &&
            sameCurrency
          ) {
            destination.costBasis -= credit;
            destination.currencyCode ??= position.currencyCode;
          } else {
            destination.basisGap ??= "transferred_basis_unknown";
          }
          destination.creditPending = false;
          shortByTransferOut.delete(tx.linkedTransactionId as string);
          if (units < quantity - HOLDING_QUANTITY_EPSILON) {
            position.basisGap ??= "quantity_only_action";
          }
          break;
        }
        const carried = tx.linkedTransactionId
          ? carriedByTransferOut.get(tx.linkedTransactionId)
          : undefined;
        const sameCurrency =
          position.currencyCode === null ||
          position.currencyCode === carried?.currencyCode;
        if (carried?.known && sameCurrency) {
          position.quantity = applyActionToQuantity(
            position.quantity,
            tx.action,
            quantity,
          );
          position.currencyCode ??= carried.currencyCode;
          position.costBasis += carried.amount;
          step.acquired = carried.amount;
        } else if (orphanTransferIn === "own_row") {
          acquire();
        } else {
          position.quantity = applyActionToQuantity(
            position.quantity,
            tx.action,
            quantity,
          );
          position.basisGap ??= carried?.known
            ? "mixed_basis_currency"
            : "transferred_basis_unknown";
        }
        break;
      }
      case InvestmentAction.SELL:
      case InvestmentAction.TRANSFER_OUT: {
        const opensShort =
          SHORT_OPENING_ACTIONS.has(tx.action) ||
          (baseInvestmentAction(tx.action) === InvestmentAction.TRANSFER_OUT &&
            movesShortIn(tx));
        const held = Math.max(position.quantity, 0);
        let released = 0;
        let releasedAll = false;
        if (position.quantity > 0) {
          const avgCostPerShare = position.costBasis / position.quantity;
          const sellQty = Math.min(quantity, position.quantity);
          released = sellQty * avgCostPerShare;
          releasedAll = sellQty >= quantity - HOLDING_QUANTITY_EPSILON;
          position.costBasis -= released;
        }
        // The units the row takes below zero: a short sale opens (or adds to)
        // a short position with them (spec section 2.1); a transfer leg may be
        // a short moved in, which its paired leg settles.
        const shortUnits = opensShort ? quantity - Math.min(quantity, held) : 0;
        // The quantity is the one replay every surface shares (INV-HOLDING-002):
        // the whole sale comes off, as the holdings rebuild takes it. Units the
        // position did not hold have no recorded cost, so the basis is unknown,
        // not an invented zero -- unless they are a short.
        position.quantity = applyActionToQuantity(
          position.quantity,
          tx.action,
          quantity,
        );
        if (shortUnits > HOLDING_QUANTITY_EPSILON) {
          position.short = true;
        } else if (!releasedAll && quantity !== 0) {
          position.basisGap ??= "quantity_only_action";
        }
        if (baseInvestmentAction(tx.action) === InvestmentAction.SELL) {
          const { settled, proceeds, gap: proceedsGap } = saleProceeds();
          // A short sale's proceeds for the units it sold short are a credit
          // the position holds until a cover, not a gain.
          const longShare =
            shortUnits > HOLDING_QUANTITY_EPSILON && quantity > 0
              ? (quantity - shortUnits) / quantity
              : 1;
          if (shortUnits > HOLDING_QUANTITY_EPSILON) {
            const from = settledIn(tx, position);
            if (position.target === null && from !== undefined) {
              // The lots replay keeps a basis in one settlement currency.
              if (position.currencyCode === null) position.currencyCode = from;
              else if (position.currencyCode !== from) {
                position.basisGap ??= "mixed_basis_currency";
              }
            }
            if (proceeds === null) {
              position.basisGap ??= "mixed_basis_currency";
            } else {
              position.costBasis -= proceeds * (1 - longShare);
            }
            step.shortProceeds =
              proceeds === null ? null : proceeds * (1 - longShare);
            if (longShare <= 0) break;
          }
          const longProceeds = proceeds === null ? null : proceeds * longShare;
          // Judged before the position snaps to zero: selling everything of an
          // unknown basis is still a sale of an unknown basis.
          const gap =
            position.basisGap ??
            proceedsGap ??
            (longProceeds === null ? "mixed_basis_currency" : null);
          step.disposal = {
            basisRelieved: released,
            proceeds: longProceeds,
            settledProceeds: settled * longShare,
            gap,
            realizedGain:
              gap === null && longProceeds !== null
                ? longProceeds - released
                : null,
          };
        } else {
          if (shortUnits > HOLDING_QUANTITY_EPSILON) {
            position.creditPending = true;
            shortByTransferOut.set(tx.id, {
              entry: position,
              units: shortUnits,
            });
          }
          // What the destination inherits. Recorded even when it is not
          // knowable, so the paired leg can tell "the source gave up an
          // unpriced position" from "the source is not in this replay"; and
          // not known unless the source held every unit moved, or the
          // destination would get a basis for fewer shares than it received.
          carriedByTransferOut.set(tx.id, {
            amount: released,
            currencyCode: position.currencyCode,
            known:
              position.basisGap === null &&
              position.currencyCode !== null &&
              releasedAll,
          });
        }
        break;
      }
      case InvestmentAction.ADD_SHARES:
      case InvestmentAction.REMOVE_SHARES:
        // A priced Add Shares states its cost basis: an acquisition from its
        // own row, as an own-row TRANSFER_IN is, with no cash and no income.
        if (!isUnknownCostShareMovement(tx)) {
          acquire();
          break;
        }
        // Units with no cost in the ledger: not a zero-cost lot, an unknown one.
        position.quantity = applyActionToQuantity(
          position.quantity,
          tx.action,
          quantity,
        );
        if (quantity !== 0) position.basisGap = "quantity_only_action";
        break;
      case InvestmentAction.RETURN_OF_CAPITAL: {
        // Pays back cost, never below zero; the excess is a gain realized on
        // the row's date. It comes off the basis only in the basis's currency,
        // the test an acquisition passes to join it.
        const raw = returnOfCapitalAmount(tx);
        const from = settledIn(tx, position);
        const amount =
          raw === null
            ? null
            : convert(
                tx,
                position,
                from,
                raw,
                returnOfCapitalAmount({ totalAmount: tx.totalAmount }),
              );
        if (
          amount === null ||
          from === undefined ||
          (position.target === null &&
            position.currencyCode !== null &&
            position.currencyCode !== from)
        ) {
          position.basisGap ??= "mixed_basis_currency";
          step.disposal = {
            basisRelieved: 0,
            proceeds: null,
            settledProceeds: raw ?? 0,
            gap: "mixed_basis_currency",
            realizedGain: null,
          };
          break;
        }
        const effect = applyReturnOfCapital(position.costBasis, amount);
        position.costBasis = effect.costBasis;
        step.disposal = {
          basisRelieved: effect.basisReturned,
          proceeds: amount,
          settledProceeds: raw ?? amount,
          gap: position.basisGap,
          realizedGain: position.basisGap === null ? effect.realizedGain : null,
        };
        break;
      }
      case InvestmentAction.ADJUST_COST_BASIS: {
        // Changes what the held units cost and nothing else: no gain, no flow
        // (`docs/specs/adjust-cost-basis.md`). It is stated in the security's
        // currency, so a basis kept in that currency takes it as it stands,
        // whatever the account's cash is in. Into any other basis it is
        // converted, and joins only where an acquisition's cost would.
        const native = basisAdjustmentAmount({
          basisAdjustment: tx.basisAdjustment,
        });
        const inBasisCurrency =
          inOwnCurrency ||
          (position.currencyCode !== null &&
            position.currencyCode === tx.security?.currencyCode);
        const settled = basisAdjustmentAmount(tx);
        const from = settledIn(tx, position);
        const convertible =
          from !== undefined &&
          (position.target !== null ||
            position.currencyCode === null ||
            position.currencyCode === from);
        const amount = inBasisCurrency
          ? native
          : native === null || settled === null || !convertible
            ? null
            : convert(tx, position, from, settled, native);
        const effect = applyBasisAdjustment(position, amount);
        position.costBasis = effect.costBasis;
        if (!effect.known) {
          position.basisGap ??=
            native !== null && amount === null
              ? "mixed_basis_currency"
              : "basis_adjustment_unusable";
        }
        break;
      }
      case InvestmentAction.EXPIRATION:
        // An expired option closes at zero (`docs/specs/stock-options.md`
        // SO-2): a long realizes minus its basis, a written one its credit.
        expireOption(tx, position, step, quantity);
        break;
      case InvestmentAction.EXERCISE:
      case InvestmentAction.ASSIGNMENT:
        // Closes option units and realizes nothing: the basis or credit moves
        // to the linked stock leg (SO-3).
        exerciseOption(tx, position, step, quantity);
        break;
      default:
        // SPLIT scales the quantity and keeps the total cost; the cash actions
        // move no shares.
        position.quantity = applyActionToQuantity(
          position.quantity,
          tx.action,
          quantity,
        );
        break;
    }

    // Snap near-zero quantities to exactly zero so precision drift does not
    // leave a residual basis on a closed position. A closed position also
    // clears the gap -- what the history could not price was disposed of, and
    // the next purchase is priced by the rows that buy it -- and the currency,
    // since the next position may settle somewhere else.
    if (Math.abs(position.quantity) <= HOLDING_QUANTITY_EPSILON) {
      position.quantity = 0;
      position.costBasis = 0;
      position.basisGap = null;
      position.currencyCode = position.target;
    }
    if (position.quantity >= 0) {
      position.short = false;
      position.creditPending = false;
    }
    step.quantity = position.quantity;
    step.basisGap = position.basisGap;
  }

  // A short moved in whose paired leg never came: its credit is unknown.
  for (const pending of shortByTransferOut.values()) {
    if (pending.entry.short) {
      pending.entry.basisGap ??= "transferred_basis_unknown";
    }
  }

  return { positions: entries, steps };
}

/**
 * A purchase on a short position (spec section 2.1): it covers the short
 * first, relieving the cover's share of the credit and realizing `credit
 * relieved - cover cost` on its own date, and any units beyond the short are
 * an acquisition at the rest of the cost.
 */
function coverShort(
  tx: InvestmentTransaction,
  position: Entry,
  step: ReplayStep,
  quantity: number,
  acquire: () => void,
): void {
  const shortUnits = -position.quantity;
  const covered = Math.min(quantity, shortUnits);
  const creditRelieved = (-position.costBasis * covered) / shortUnits;
  // `acquire` adds every unit and the whole cost; the cover takes its share
  // of that cost back out of the basis and nets it against the credit.
  const basisBefore = position.costBasis;
  acquire();
  const cost = step.acquired ?? null;
  const coverCost =
    cost === null || quantity <= 0 ? null : (cost * covered) / quantity;
  const longCost =
    cost === null || coverCost === null ? null : cost - coverCost;
  position.costBasis =
    longCost === null
      ? basisBefore + creditRelieved
      : basisBefore + creditRelieved + longCost;
  step.acquired = covered < quantity ? longCost : undefined;
  step.coverCost = coverCost;
  const gap =
    position.basisGap ??
    (position.creditPending ? "transferred_basis_unknown" : null) ??
    (coverCost === null ? "unpriced_acquisition" : null);
  step.disposal = {
    basisRelieved: coverCost ?? 0,
    proceeds: creditRelieved,
    settledProceeds: creditRelieved,
    gap,
    realizedGain:
      gap === null && coverCost !== null ? creditRelieved - coverCost : null,
  };
  if (gap === "transferred_basis_unknown") position.basisGap ??= gap;
}

/**
 * An `EXERCISE` or `ASSIGNMENT` (`docs/specs/stock-options.md` SO-3, tables B
 * and C): the units close, an exercise relieving a long's basis and an
 * assignment a written position's credit in proportion, and nothing is
 * realized: what they relieved is `step.exerciseRelieved`, the figure the
 * linked stock leg's `basis_adjustment` is derived from. A basis or credit the
 * replay does not know, or units the position did not hold on that side,
 * leave it unknown.
 */
function exerciseOption(
  tx: InvestmentTransaction,
  position: Entry,
  step: ReplayStep,
  quantity: number,
): void {
  if (!isExerciseOrAssignment(tx.action)) return;
  const effect = exercisePosition(
    position.quantity,
    position.costBasis,
    quantity,
    tx.action,
  );
  position.quantity = applyActionToQuantity(
    position.quantity,
    tx.action,
    quantity,
  );
  position.costBasis = effect.costBasis;
  const written = tx.action === InvestmentAction.ASSIGNMENT;
  const known =
    effect.complete &&
    position.basisGap === null &&
    !(written && (position.creditPending || !position.short));
  if (!effect.complete) position.basisGap ??= "exercise_basis_unknown";
  step.exerciseRelieved = known ? effect.relieved : null;
}

/**
 * An `EXPIRATION` (`docs/specs/stock-options.md` SO-2, tables A and D): the
 * position closes at zero, dated the row's date with its quantity. A long
 * realizes `0 - basis relieved`, exactly as a sale at a price of 0 would; a
 * written position realizes the credit it relieves, as a cover costing 0
 * would. Nothing is paid or received. A basis or credit the replay does not
 * know (a gap, a moved short's credit still pending, a position below zero
 * only because history oversold it) leaves the gain unknown, never 0.
 */
function expireOption(
  tx: InvestmentTransaction,
  position: Entry,
  step: ReplayStep,
  quantity: number,
): void {
  const effect = expirePosition(
    position.quantity,
    position.costBasis,
    quantity,
  );
  position.quantity = applyActionToQuantity(
    position.quantity,
    tx.action,
    quantity,
  );
  if (effect.side === "none") return;
  position.costBasis = effect.costBasis;
  const gap: ReplayedBasisGap | null =
    position.basisGap ??
    (effect.side === "short" && position.creditPending
      ? "transferred_basis_unknown"
      : null) ??
    (effect.side === "short" && !position.short
      ? "quantity_only_action"
      : null);
  step.disposal = {
    basisRelieved: effect.side === "long" ? effect.relieved : 0,
    proceeds: effect.side === "long" ? 0 : effect.relieved,
    settledProceeds: effect.side === "long" ? 0 : effect.relieved,
    gap,
    realizedGain: gap === null ? expiryRealizedGain(effect) : null,
  };
}
