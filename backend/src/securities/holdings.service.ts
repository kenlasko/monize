import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  forwardRef,
  Logger,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import { Cron } from "@nestjs/schedule";
import { todayInTimezone } from "../common/date-utils";
import {
  FIAT_MONEY_DECIMALS,
  roundMoney,
  roundToDecimals,
  sumMoney,
} from "../common/round.util";
import {
  getUsersByEffectiveTimezone,
  userTodayYMD,
} from "../common/users-by-timezone.util";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import { EntityManager, In, LessThanOrEqual, DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { lockHoldingScope } from "../common/db/locks";
import {
  applyActionToQuantity,
  baseInvestmentAction,
  SHARE_MOVING_ACTIONS,
  acquisitionCost,
  isUnknownCostShareMovement,
  INVESTMENT_REPLAY_ORDER,
  HOLDING_QUANTITY_EPSILON,
  orderTransferOutBeforeIn,
  projectedHoldingRow,
  basisAfterAdjustment,
  basisAfterReturnOfCapital,
  isBasisAdjustment,
  isExerciseOrAssignment,
  SHORT_OPENING_ACTIONS,
} from "./investment-replay.util";
import { readPositionBasisBefore } from "./basis-adjustment-write";
import { exercisePosition } from "./option-exercise.util";
import {
  exerciseLegAccountIds,
  syncExerciseBasisAdjustments,
} from "./option-exercise-basis";
import { Holding } from "./entities/holding.entity";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "./entities/investment-transaction.entity";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import { expirePosition, isExpiredOpenOption } from "./option-expiry.util";
import {
  Account,
  AccountType,
  AccountSubType,
} from "../accounts/entities/account.entity";
import { AccountsService } from "../accounts/accounts.service";
import { SecuritiesService } from "./securities.service";
import { isUnvaluedSecurity } from "./unvalued-security.util";

/** A position's cost basis at a date, as `GET /holdings/basis-at` answers it. */
export interface PositionBasisAtResponse {
  quantity: number;
  /** In `currencyCode`; null when the basis is unknown. */
  costBasis: number | null;
  /** The date of the entry that made the basis unknown, when one did. */
  basisUnknownSince: string | null;
  /** The security's currency. */
  currencyCode: string;
}

/**
 * One (account, security) position: the unit a holdings rebuild operates on,
 * and the unit a ledger write declares it touched.
 */
export interface HoldingScope {
  accountId: string;
  securityId: string;
}

/**
 * One position where the stored row and a replay of the ledger disagree.
 *
 * Read-only evidence: `replayedQuantity` / `replayedAverageCost` are `null`
 * when a rebuild would store no row for this position at all -- the ledger
 * accounts for no shares -- which is a different finding from "it accounts for
 * a different number". They are the row a rebuild *would* write otherwise, so a
 * short position's `replayedAverageCost` is the `0` the writers store, not an
 * average nothing computes.
 */
export interface HoldingDiscrepancy {
  accountId: string;
  securityId: string;
  storedQuantity: number;
  storedAverageCost: number | null;
  replayedQuantity: number | null;
  replayedAverageCost: number | null;
}

/**
 * What an acquiring row adds to a position's basis in the fold: the basis its
 * paired TRANSFER_OUT released when `carried` has one (A26-M22), otherwise
 * the row's own `acquisitionCost` -- `null` when the row cannot say. Prices
 * here are in the security's currency, as is `averageCost`, so the row's rate
 * is not applied.
 */
function acquiredBasis(
  tx: InvestmentTransaction,
  carried: number | undefined,
): number | null {
  return (
    carried ??
    acquisitionCost({
      quantity: tx.quantity,
      price: tx.price,
      commission: tx.commission,
      totalAmount: tx.totalAmount,
      // An exercise's stock leg carries the option's basis (spec 6.3).
      action: tx.action,
      linkedTransactionId: tx.linkedTransactionId,
      exerciseLeg: tx.exerciseLeg,
      basisAdjustment: tx.basisAdjustment,
    })
  );
}

/**
 * Whether a row takes a position short as the cost-basis replay reads one
 * (`replayPositionBasis`, `docs/specs/money-investment-activities.md` section
 * 2): a short sale (`SHORT_OPENING_ACTIONS`: SHORT_SELL, or SELL_TO_OPEN
 * writing an option), or a linked TRANSFER_OUT (a short moved out, which the
 * oversell check let below zero only as one), leaving the position below zero.
 * A position below zero only because history oversold it is not a short.
 */
function opensShortPosition(
  tx: InvestmentTransaction,
  quantityAfter: number,
): boolean {
  return (
    quantityAfter < -HOLDING_QUANTITY_EPSILON &&
    (SHORT_OPENING_ACTIONS.has(tx.action) ||
      (baseInvestmentAction(tx.action) === InvestmentAction.TRANSFER_OUT &&
        !!tx.linkedTransactionId))
  );
}

/**
 * The part of an acquiring row's cost that buys units beyond a short it
 * covers first. The units that cover settle the short and their cost goes
 * against its credit (`coverShort`), so only the rest joins the long position
 * left after it, in the replay's proportion.
 */
function costBeyondShort(
  cost: number,
  quantity: number,
  quantityBefore: number,
  short: boolean,
): number {
  if (!short || quantityBefore >= -HOLDING_QUANTITY_EPSILON) return cost;
  if (quantity <= HOLDING_QUANTITY_EPSILON) return cost;
  const beyond = Math.max(0, quantity + quantityBefore);
  return (cost * beyond) / quantity;
}

/**
 * Whether an `EXPIRATION` of `quantity` units no longer closes the position
 * of `quantityBefore` exactly: the oversell check's rule for an expiry
 * (`docs/specs/stock-options.md` section 7). False for every other action.
 */
function expiryNoLongerCloses(
  quantityBefore: number,
  action: InvestmentAction | string,
  quantity: number,
): boolean {
  return (
    action === InvestmentAction.EXPIRATION &&
    Math.abs(Math.abs(quantityBefore) - quantity) > HOLDING_QUANTITY_EPSILON
  );
}

/**
 * Whether an `ASSIGNMENT` of `quantity` units takes the position of
 * `quantityBefore` above zero: it may only close units of a written option
 * (`docs/specs/stock-options.md` section 7). False for every other action.
 */
function assignmentCrossesZero(
  quantityBefore: number,
  action: InvestmentAction | string,
  quantity: number,
): boolean {
  return (
    action === InvestmentAction.ASSIGNMENT &&
    quantityBefore + quantity > HOLDING_QUANTITY_EPSILON
  );
}

/**
 * How many days back the hourly matured-holdings cron looks for a row dated in
 * the past, so a run missed on the row's day (outage, restart) still applies it.
 */
export const MATURED_HOLDINGS_LOOKBACK_DAYS = 3;

@Injectable()
export class HoldingsService {
  private readonly logger = new Logger(HoldingsService.name);

  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    private securitiesService: SecuritiesService,
    private dataSource: DataSource,
  ) {}

  /**
   * Run `fn` on the caller's transaction when one was handed in, otherwise in a
   * scoped transaction of our own. The optional-manager parameters exist
   * because the investment-transaction flows call in from inside their own
   * write block; a nested `withScopedDb` would join that transaction anyway,
   * but threading the manager keeps the repository instances identical to what
   * the caller is already using.
   */
  private inScope<T>(
    manager: EntityManager | undefined,
    fn: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    return manager ? fn(manager) : withScopedDb(this.dataSource, fn);
  }

  async findAll(userId: string, accountId?: string): Promise<Holding[]> {
    return withScopedDb(this.dataSource, (m) => {
      const query = m
        .getRepository(Holding)
        .createQueryBuilder("holding")
        .leftJoinAndSelect("holding.account", "account")
        .leftJoinAndSelect("holding.security", "security")
        .where("account.userId = :userId", { userId });

      if (accountId) {
        query.andWhere("holding.accountId = :accountId", { accountId });
      }

      return query.getMany();
    });
  }

  /**
   * `findAll` for the API: each row also says whether it is an option past its
   * expiry that nothing has closed (`isExpiredOpenOption`, "Expired, still
   * open", `docs/specs/stock-options.md` section 7), on the person's own day.
   * Read only (SO-5).
   */
  async findAllForResponse(
    userId: string,
    accountId?: string,
  ): Promise<(Holding & { expiredOpenOption: boolean })[]> {
    const holdings = await this.findAll(userId, accountId);
    const today = await withScopedDb(this.dataSource, (m) =>
      userTodayYMD(m, userId),
    );
    return holdings.map((h) => ({
      ...h,
      expiredOpenOption: isExpiredOpenOption(h.security, h.quantity, today),
    }));
  }

  async findOne(userId: string, id: string): Promise<Holding> {
    const holding = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Holding)
        .createQueryBuilder("holding")
        .leftJoinAndSelect("holding.account", "account")
        .leftJoinAndSelect("holding.security", "security")
        .where("holding.id = :id", { id })
        .andWhere("account.userId = :userId", { userId })
        .getOne(),
    );

    if (!holding) {
      throw new NotFoundException(
        tr(
          "errors.securities.holdingNotFound",
          `Holding with ID ${id} not found`,
          { id },
        ),
      );
    }

    return holding;
  }

  async findByAccountAndSecurity(
    accountId: string,
    securityId: string,
    manager?: EntityManager,
  ): Promise<Holding | null> {
    const find = (m: EntityManager) =>
      m.getRepository(Holding).findOne({
        where: { accountId, securityId },
        relations: ["account", "security"],
      });
    return manager ? find(manager) : withScopedDb(this.dataSource, find);
  }

  /**
   * Compute the holding state for (account, security) as of the start of
   * `asOfDate` -- i.e. after replaying every investment transaction strictly
   * earlier than that date, optionally skipping a single transaction by id
   * (used by the SPLIT form so editing a past split shows holdings as they
   * were just before that split was applied, not the current live state).
   *
   * Returns { quantity, averageCost } even when no holding row exists yet.
   * Mirrors the action handling used by `rebuildFromTransactions` so the two
   * paths stay in sync.
   */
  async getHoldingAt(
    userId: string,
    accountId: string,
    securityId: string,
    asOfDate: string,
    excludeTransactionId?: string,
  ): Promise<{ quantity: number; averageCost: number }> {
    // Verify the user owns the account before exposing transaction history.
    await this.accountsService.findOne(userId, accountId);

    // Rows as effects: a VOID transaction moved no shares, so the replay
    // skips it (docs/specs/investment-transaction-status.md).
    const where = {
      userId,
      accountId,
      securityId,
      status: NON_VOID_INVESTMENT_STATUS,
    };

    const transactions = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentTransaction).find({
        where,
        order: INVESTMENT_REPLAY_ORDER,
      }),
    );

    let qty = 0;
    let totalCost = 0;
    // Whether the position is a short (`opensShortPosition`), whose cover's
    // cost does not join the long position after it.
    let short = false;
    for (const tx of transactions) {
      if (tx.transactionDate >= asOfDate) break;
      if (excludeTransactionId && tx.id === excludeTransactionId) continue;
      const txQty = Number(tx.quantity) || 0;
      const qtyBefore = qty;
      switch (baseInvestmentAction(tx.action)) {
        case InvestmentAction.BUY:
        case InvestmentAction.REINVEST: {
          // Same basis rule as the full rebuild: commission included, and an
          // unpriced acquisition adds no cost rather than being treated as free.
          // This replay feeds the SPLIT form's "holdings as they were" preview,
          // so a different average cost here than computeHoldingsMap produces
          // shows the user one number and stores another.
          const cost = acquiredBasis(tx, undefined);
          if (cost !== null) {
            totalCost += costBeyondShort(cost, txQty, qtyBefore, short);
          }
          qty += txQty;
          break;
        }
        case InvestmentAction.TRANSFER_IN: {
          // A transfer is not a purchase (A26-M22). This replay reads one
          // scope, so the paired OUT leg is not in its rows; the leg's own
          // price is the carried per-share basis `transferSecurity` and the
          // transfer edit write from the source's ledger, which is what the
          // full rebuild falls back to when it cannot see the OUT leg either.
          const cost = acquisitionCost({
            quantity: tx.quantity,
            price: tx.price,
            commission: tx.commission,
            totalAmount: tx.totalAmount,
          });
          if (cost !== null) {
            totalCost += costBeyondShort(cost, txQty, qtyBefore, short);
          }
          qty += txQty;
          break;
        }
        case InvestmentAction.SELL:
        case InvestmentAction.TRANSFER_OUT: {
          const sellQty = Math.min(txQty, qty);
          if (qty > 0) {
            const avg = totalCost / qty;
            totalCost -= sellQty * avg;
          }
          qty -= txQty;
          break;
        }
        case InvestmentAction.RETURN_OF_CAPITAL:
          // Same basis rule as the full rebuild; no shares move.
          totalCost = basisAfterReturnOfCapital(totalCost, tx);
          break;
        case InvestmentAction.ADJUST_COST_BASIS:
          // Same basis rule as the full rebuild; no shares move.
          totalCost = basisAfterAdjustment(qty, totalCost, tx);
          break;
        case InvestmentAction.EXPIRATION:
          // Same basis rule as the full rebuild (`expirePosition`).
          totalCost = expirePosition(qty, totalCost, txQty).costBasis;
          qty = applyActionToQuantity(qty, tx.action, txQty);
          break;
        case InvestmentAction.EXERCISE:
        case InvestmentAction.ASSIGNMENT:
          // Same basis rule as the full rebuild (`exercisePosition`).
          totalCost = exercisePosition(
            qty,
            totalCost,
            txQty,
            tx.action,
          ).costBasis;
          qty = applyActionToQuantity(qty, tx.action, txQty);
          break;
        case InvestmentAction.ADD_SHARES:
          // A priced Add Shares states its basis, as the full rebuild reads
          // it; an unpriced one adds units of unknown cost and leaves the
          // total alone (`isUnknownCostShareMovement`).
          if (!isUnknownCostShareMovement(tx)) {
            const cost = acquiredBasis(tx, undefined);
            if (cost !== null) totalCost += cost;
          }
          qty = applyActionToQuantity(qty, tx.action, txQty);
          break;
        default:
          // REMOVE_SHARES moves shares without a cost; SPLIT scales
          // the position by its ratio; cash actions leave it alone. All three
          // go through the shared reducer so this replay cannot drift from the
          // net-worth and cost-basis ones.
          qty = applyActionToQuantity(qty, tx.action, txQty);
          break;
      }
      if (opensShortPosition(tx, qty)) short = true;
      if (qty >= -HOLDING_QUANTITY_EPSILON) short = false;
    }

    if (Math.abs(qty) < 1e-8) {
      qty = 0;
      totalCost = 0;
    }
    const averageCost = qty > 0 ? totalCost / qty : 0;
    return { quantity: qty, averageCost };
  }

  /**
   * A position's units and cost basis just before a new or edited row of
   * `date`, in the security's currency: what the Adjust Cost Basis form shows,
   * by the read its write is judged against (`readPositionBasisBefore`), so
   * the two cannot disagree. `costBasis` is null when it is unknown, with the
   * date of the entry that made it so when one did.
   */
  async getPositionBasisAt(
    userId: string,
    accountId: string,
    securityId: string,
    date: string,
    transactionId?: string,
  ): Promise<PositionBasisAtResponse> {
    // Verify the user owns the account before exposing transaction history.
    await this.accountsService.findOne(userId, accountId);
    const before = await withScopedDb(this.dataSource, (m) =>
      readPositionBasisBefore(m, userId, {
        accountId,
        securityId,
        transactionDate: date,
        rowId: transactionId ?? null,
      }),
    );
    if (!before) {
      throw new NotFoundException(
        tr(
          "errors.securities.notFoundById",
          `Security with ID ${securityId} not found`,
          { id: securityId },
        ),
      );
    }
    return {
      quantity: roundToDecimals(before.quantity, 8),
      costBasis:
        before.basisGap === null
          ? roundMoney(before.costBasis, FIAT_MONEY_DECIMALS)
          : null,
      basisUnknownSince: before.basisUnknownSince,
      currencyCode: before.currencyCode,
    };
  }

  async getHoldingsSummary(userId: string, accountId: string) {
    // An employee option is in no total (SO-4, INV-OPTION-005).
    const holdings = (await this.findAll(userId, accountId)).filter(
      (h) => !isUnvaluedSecurity(h.security),
    );
    const today = await withScopedDb(this.dataSource, (m) =>
      userTodayYMD(m, userId),
    );

    // A held position with no stored average cost has an unknown basis, not a
    // free one; an empty position holds zero cost.
    const rows = holdings.map((h) => {
      const quantity = Number(h.quantity);
      const averageCost =
        h.averageCost === null || h.averageCost === undefined
          ? null
          : Number(h.averageCost);
      const costBasis =
        averageCost !== null
          ? quantity * averageCost
          : quantity === 0
            ? 0
            : null;
      return { h, quantity, averageCost, costBasis };
    });
    const costBasisComplete = rows.every((r) => r.costBasis !== null);

    // An average cost is in the security's own currency, so costs are summed
    // per currency; one total exists only while every holding shares one.
    const byCurrency = new Map<string, typeof rows>();
    for (const r of rows) {
      const code = r.h.security.currencyCode;
      byCurrency.set(code, [...(byCurrency.get(code) ?? []), r]);
    }
    const costBasisByCurrency = [...byCurrency.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([currencyCode, group]) => {
        const known = sumMoney(group.map((r) => r.costBasis ?? 0));
        const complete = group.every((r) => r.costBasis !== null);
        return {
          currencyCode,
          costBasis: complete ? known : null,
          knownCostBasis: known,
          complete,
        };
      });
    const mixed = costBasisByCurrency.length > 1;
    const knownCostBasis = mixed
      ? null
      : sumMoney(rows.map((r) => r.costBasis ?? 0));

    const summary = {
      totalHoldings: holdings.length,
      totalQuantity: holdings.reduce((sum, h) => sum + Number(h.quantity), 0),
      // The single currency of every holding; null when they are mixed (see
      // `currenciesMixed`) or there are none.
      currencyCode: mixed
        ? null
        : (costBasisByCurrency[0]?.currencyCode ?? null),
      // With mixed currencies both totals are null and the per-currency sums are
      // in `costBasisByCurrency`. With one currency, `totalCostBasis` is also
      // null while any basis is unknown; the priced part is `knownCostBasis`.
      totalCostBasis: costBasisComplete ? knownCostBasis : null,
      knownCostBasis,
      // Whether every basis is known, independent of the currencies.
      costBasisComplete,
      currenciesMixed: mixed,
      costBasisByCurrency,
      holdings: rows.map(({ h, quantity, averageCost, costBasis }) => ({
        id: h.id,
        symbol: h.security.symbol,
        name: h.security.name,
        quantity,
        averageCost,
        costBasis,
        currencyCode: h.security.currencyCode,
        securityType: h.security.securityType ?? null,
        contractSize: h.security.contractSize ?? null,
        expirationDate: h.security.expirationDate ?? null,
        // "Expired, still open": read only, nothing closes it (SO-5).
        expiredOpenOption: isExpiredOpenOption(h.security, quantity, today),
      })),
    };

    return summary;
  }

  async remove(userId: string, id: string): Promise<void> {
    const outer = await this.findOne(userId, id);

    await withScopedDb(this.dataSource, async (m) => {
      // "Quantity is zero" is a refusal, so it is checked against the row this
      // statement is about to delete, under the lock every holdings writer
      // takes. Checked outside, a buy committing in between would have its
      // shares deleted by a request that had seen zero.
      await lockHoldingScope(m, [outer.accountId]);

      // Scoped to the owner-verified account, not a bare `id`. Holdings carry no
      // user_id column (ownership is the account's), so the outer
      // findOne(userId, id) established the owner and this re-read stays inside
      // that scope -- the unscoped `where: { id }` was an owner-scope drop even
      // though the lock is on the same account.
      const holding = await m.getRepository(Holding).findOne({
        where: { id, accountId: outer.accountId },
      });
      if (!holding) {
        throw new NotFoundException(
          tr(
            "errors.securities.holdingNotFound",
            `Holding with ID ${id} not found`,
            { id },
          ),
        );
      }

      if (Math.abs(Number(holding.quantity)) >= 0.0001) {
        throw new ForbiddenException(
          tr(
            "errors.securities.cannotDeleteNonZeroHolding",
            "Cannot delete holding with non-zero quantity",
          ),
        );
      }

      await m.getRepository(Holding).remove(holding);
    });
  }

  /**
   * Replay the user's investment transactions in chronological order and
   * throw BadRequestException if any (account, security) pair would have a
   * negative running quantity at any date. Used after editing or deleting a
   * past investment transaction to ensure the change does not retroactively
   * cause an oversell on any historical date.
   */
  /**
   * Replay a user's investment transactions in chronological order and
   * throw BadRequestException if any (account, security) pair would have a
   * negative running quantity at any date. Used after editing or deleting a
   * past investment transaction to ensure the change does not retroactively
   * cause an oversell on any historical date.
   *
   * When `accountIds` is provided, only those accounts are validated. The
   * caller should pass the accounts touched by the edit so pre-existing
   * inconsistencies in unrelated accounts (for example, from historical
   * imports) don't get blamed on this change.
   *
   * When `securityIds` is provided, only those securities are validated
   * within the in-scope accounts. Same rationale: editing a 2026 trade in
   * security A should never surface a 2009 oversell of security B that
   * existed before this edit.
   *
   * A short position is the one way below zero
   * (`docs/specs/money-investment-activities.md` section 2): a short sale
   * (`SHORT_OPENING_ACTIONS`, SELL_TO_OPEN writing an option among them) may
   * take a position there, and so may a TRANSFER_OUT whose paired TRANSFER_IN
   * reduces a short in the other account (a short moved between accounts).
   * A row that leaves a short where it was or raises it (a partial cover, a
   * split scaling it) is not an oversell. Anything else that takes a position
   * below zero, a SELL included, is refused.
   */
  async validateNoNegativeHoldingsHistory(
    userId: string,
    manager?: EntityManager,
    accountIds?: string[],
    securityIds?: string[],
  ): Promise<void> {
    const transactions = await this.inScope(manager, async (m) => {
      let eligibleAccountIds: string[];
      if (accountIds && accountIds.length > 0) {
        eligibleAccountIds = accountIds;
      } else {
        const investmentAccounts = await m.getRepository(Account).find({
          where: {
            userId,
            accountType: AccountType.INVESTMENT,
          },
        });

        eligibleAccountIds = investmentAccounts
          .filter(
            (a) =>
              a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
              !a.accountSubType,
          )
          .map((a) => a.id);
      }

      if (eligibleAccountIds.length === 0) {
        return [];
      }

      const where: Record<string, unknown> = {
        userId,
        accountId: In(eligibleAccountIds),
        // Rows as effects: a VOID transaction moved no shares, so it cannot
        // be what oversells a position.
        status: NON_VOID_INVESTMENT_STATUS,
      };
      if (securityIds && securityIds.length > 0) {
        where.securityId = In(securityIds);
      }
      return m.getRepository(InvestmentTransaction).find({
        where,
        relations: ["security"],
        order: INVESTMENT_REPLAY_ORDER,
      });
    });

    const balances = new Map<string, number>();
    const securityFilter =
      securityIds && securityIds.length > 0 ? new Set(securityIds) : null;

    for (const tx of transactions) {
      if (!tx.securityId) continue;
      if (securityFilter && !securityFilter.has(tx.securityId)) continue;

      const key = `${tx.accountId}:${tx.securityId}`;
      const current = balances.get(key) || 0;
      const quantity = Number(tx.quantity) || 0;

      if (!SHARE_MOVING_ACTIONS.includes(tx.action)) continue;
      // An expiry stores the whole position it closed. An edit of an earlier
      // row that leaves it closing anything else (part of the position, more
      // than it, or nothing) is refused: the expiry would leave a residue or
      // cross zero (`docs/specs/stock-options.md` section 7).
      if (expiryNoLongerCloses(current, tx.action, quantity)) {
        const symbol = tx.security?.symbol || "this security";
        throw new BadRequestException(
          tr(
            "errors.securities.expirationNoLongerCloses",
            `This change would leave the expiry of ${symbol} on ${tx.transactionDate} closing a position it does not match. Delete or re-enter that expiry first.`,
            { symbol, transactionDate: tx.transactionDate },
          ),
        );
      }
      // An assignment closes units of a written option and no more: it never
      // takes the position above zero (`docs/specs/stock-options.md` 7).
      if (assignmentCrossesZero(current, tx.action, quantity)) {
        const symbol = tx.security?.symbol || "this security";
        throw new BadRequestException(
          tr(
            "errors.securities.assignmentExceedsShort",
            `This change would leave the assignment of ${symbol} on ${tx.transactionDate} closing more than the written position open on that date.`,
            { symbol, transactionDate: tx.transactionDate },
          ),
        );
      }
      const next = applyActionToQuantity(current, tx.action, quantity);

      // Only a row that takes the position lower can oversell it: a cover of
      // part of a short leaves it below zero and is not refused, and a split
      // scales a short that is already there.
      const lowers = next < current - HOLDING_QUANTITY_EPSILON;
      const scalesShort =
        baseInvestmentAction(tx.action) === InvestmentAction.SPLIT &&
        current < -HOLDING_QUANTITY_EPSILON;
      if (
        next < -0.00000001 &&
        lowers &&
        !scalesShort &&
        !(await this.mayGoShort(userId, manager, tx, transactions))
      ) {
        const symbol = tx.security?.symbol || "this security";
        throw new BadRequestException(
          tr(
            "errors.securities.holdingsWouldGoNegative",
            `This change would cause holdings of ${symbol} to go negative on ${tx.transactionDate}. A ${tx.action} transaction on that date would reduce the balance below zero.`,
            { symbol, transactionDate: tx.transactionDate, action: tx.action },
          ),
        );
      }

      balances.set(key, next);
    }
  }

  /**
   * Whether `tx` may take its position below zero: a short sale, or the leg
   * of a short moved in from another account, whose paired TRANSFER_IN
   * reduces a short position (a short sale's, not an oversold one) there.
   */
  private async mayGoShort(
    userId: string,
    manager: EntityManager | undefined,
    tx: InvestmentTransaction,
    loaded: readonly InvestmentTransaction[],
  ): Promise<boolean> {
    if (SHORT_OPENING_ACTIONS.has(tx.action)) return true;
    if (
      baseInvestmentAction(tx.action) !== InvestmentAction.TRANSFER_OUT ||
      !tx.linkedTransactionId
    ) {
      return false;
    }
    return this.inScope(manager, async (m) => {
      const leg =
        loaded.find((row) => row.id === tx.linkedTransactionId) ??
        (await m.getRepository(InvestmentTransaction).findOne({
          where: {
            id: tx.linkedTransactionId as string,
            userId,
            status: NON_VOID_INVESTMENT_STATUS,
          },
        }));
      if (
        !leg ||
        baseInvestmentAction(leg.action) !== InvestmentAction.TRANSFER_IN ||
        leg.securityId !== tx.securityId
      ) {
        return false;
      }
      const ledger = await m.getRepository(InvestmentTransaction).find({
        where: {
          userId,
          accountId: leg.accountId,
          securityId: leg.securityId as string,
          status: NON_VOID_INVESTMENT_STATUS,
        },
        order: INVESTMENT_REPLAY_ORDER,
      });
      // The position the leg arrives in must be a short, as the cost-basis
      // replay reads one (`replayPositionBasis`): below zero because a short
      // sale, or a short moved in, took it there. One below zero only because
      // history oversold it is no short to move. A linked TRANSFER_OUT here is
      // read as a moved short without following its own pair: it was stored
      // past this same check.
      // In the replay's order, which moves a transfer's legs within an
      // instant (`orderTransferOutBeforeIn`), so the position at the leg is
      // the one the replay sees there.
      let before = 0;
      let short = false;
      for (const row of orderTransferOutBeforeIn(ledger)) {
        if (row.id === leg.id) {
          return short && before < -HOLDING_QUANTITY_EPSILON;
        }
        if (!SHARE_MOVING_ACTIONS.includes(row.action)) continue;
        before = applyActionToQuantity(
          before,
          row.action,
          Number(row.quantity) || 0,
        );
        if (opensShortPosition(row, before)) short = true;
        if (before >= -HOLDING_QUANTITY_EPSILON) short = false;
      }
      return false;
    });
  }

  /**
   * Compare one user's stored holdings against a replay of their ledger, and
   * return only the positions that disagree.
   *
   * **Reads only.** Nothing here writes, deletes or locks: the answer is
   * evidence for a human, and the repair is `POST /holdings/rebuild`, which the
   * owner runs when they have looked at what is reported. A rebuild is the
   * right repair for drift that predates the ledger-projection rule and the
   * wrong response to a replay that disagrees for some other reason, which is
   * why this refuses to make the choice.
   *
   * The replay is `computeHoldingsMap` over `INVESTMENT_REPLAY_ORDER` -- the
   * same fold `rebuildScopesFromTransactions` writes from -- and the comparison
   * is against `projectedHoldingRow`, the same projection of that fold the
   * rebuild writers store, so a position this reports is exactly one a rebuild
   * would change.
   */
  async findLedgerDiscrepancies(
    userId: string,
    manager: EntityManager,
    asOfDate?: string,
  ): Promise<HoldingDiscrepancy[]> {
    const accounts = await manager.find(Account, {
      where: { userId, accountType: AccountType.INVESTMENT },
    });
    const eligibleIds = accounts
      .filter(
        (a) =>
          a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
          !a.accountSubType,
      )
      .map((a) => a.id);
    if (eligibleIds.length === 0) return [];

    const stored = await manager.find(Holding, {
      where: { accountId: In(eligibleIds) },
    });
    if (stored.length === 0) return [];

    const transactions = await manager.find(InvestmentTransaction, {
      where: {
        userId,
        accountId: In(eligibleIds),
        transactionDate: LessThanOrEqual(
          asOfDate ?? (await userTodayYMD(manager, userId)),
        ),
        // Rows as effects: a VOID transaction moved no shares.
        status: NON_VOID_INVESTMENT_STATUS,
      },
      order: INVESTMENT_REPLAY_ORDER,
    });
    const replayed = this.computeHoldingsMap(transactions);

    const discrepancies: HoldingDiscrepancy[] = [];
    for (const row of stored) {
      const data = replayed.get(row.accountId)?.get(row.securityId);
      const storedQuantity = Number(row.quantity);
      const storedAverageCost =
        row.averageCost === null ? null : Number(row.averageCost);
      // What a rebuild would store for this position, through the same helper
      // the rebuild writers use. Deriving the expected average here instead
      // reported every short position as disagreeing -- the writers store
      // `averageCost = 0` for a negative quantity, so `POST /holdings/rebuild`
      // wrote back exactly what was already there and the finding came back at
      // the next boot. `null` is a rebuild that would store no row at all.
      const projected = projectedHoldingRow(data);
      const replayedQuantity = projected ? projected.quantity : null;
      const replayedAverageCost = projected ? projected.averageCost : null;

      // Both figures are stored to a fixed scale (quantity 8, average cost 10),
      // so the comparison is against the smallest difference the column can
      // hold rather than an exact equality no float round-trip survives.
      const quantityDiffers =
        replayedQuantity === null ||
        Math.abs(replayedQuantity - storedQuantity) > 0.00000001;
      const costDiffers =
        (storedAverageCost === null) !== (replayedAverageCost === null) ||
        (storedAverageCost !== null &&
          replayedAverageCost !== null &&
          Math.abs(replayedAverageCost - storedAverageCost) > 0.0000000001);

      if (quantityDiffers || costDiffers) {
        discrepancies.push({
          accountId: row.accountId,
          securityId: row.securityId,
          storedQuantity,
          storedAverageCost,
          replayedQuantity,
          replayedAverageCost,
        });
      }
    }
    return discrepancies;
  }

  /**
   * The per-share basis the TRANSFER_OUT leg `outLegId` relieves from its
   * source position, read from the ledger as the caller's transaction sees it
   * (A26-M22). `transferSecurity` and the transfer edit call this under
   * `lockHoldingScope`, after the OUT leg is written, and store the answer as
   * the price of both legs: the carried basis is the source's at the transfer's
   * own position in the replay, not today's stored average and not a figure
   * the client sent.
   *
   * It is `computeHoldingsMap` over every row of the security -- the fold that
   * writes `holdings`, not a second one -- so a source that itself received
   * the shares by an earlier transfer is replayed with that transfer's carry.
   * `null` when the basis is not knowable: the leg is not in the ledger (VOID
   * or absent), or the source held fewer units than it moved, in which case
   * `validateNoNegativeHoldingsHistory` is the refusal and the caller keeps its
   * fallback until then.
   */
  async releasedBasisPerShare(
    userId: string,
    securityId: string,
    outLegId: string,
    manager: EntityManager,
  ): Promise<number | null> {
    const ledger = await manager.find(InvestmentTransaction, {
      where: {
        userId,
        securityId,
        // Rows as effects: a VOID transaction moved no shares.
        status: NON_VOID_INVESTMENT_STATUS,
      },
      order: INVESTMENT_REPLAY_ORDER,
    });
    const releasedByTransferOut = new Map<string, number>();
    this.computeHoldingsMap(ledger, releasedByTransferOut);

    const released = releasedByTransferOut.get(outLegId);
    const quantity = Number(ledger.find((tx) => tx.id === outLegId)?.quantity);
    if (released === undefined || !(quantity > 0)) return null;
    return released / quantity;
  }

  /**
   * Fold a chronologically-ordered list of investment transactions into a
   * holdings map (accountId -> securityId -> { quantity, totalCost }). Shared by
   * every rebuild path so the share-count and cost-basis math stays identical.
   */
  private computeHoldingsMap(
    transactions: InvestmentTransaction[],
    releasedByTransferOut: Map<string, number> = new Map(),
  ): Map<string, Map<string, { quantity: number; totalCost: number }>> {
    const holdingsMap = new Map<
      string,
      Map<string, { quantity: number; totalCost: number }>
    >();

    // A transferred-in lot takes the basis its paired TRANSFER_OUT relieved
    // (A26-M22), so the OUT leg has to be folded before its IN leg when the two
    // share an instant. `releasedByTransferOut` is keyed by the OUT leg's id,
    // which the IN leg names in `linkedTransactionId`; it holds only OUT legs
    // that relieved ALL their units, and a caller may pass its own map to read
    // what each leg released.
    // The positions that are shorts (`opensShortPosition`), by
    // `${accountId}:${securityId}`: a cover's cost does not join the long
    // position after it.
    const shorts = new Set<string>();
    for (const tx of orderTransferOutBeforeIn(transactions)) {
      // A return of capital and a cost basis adjustment move no shares but do
      // move the basis, so this fold must read them too.
      const returnsCapital = tx.action === InvestmentAction.RETURN_OF_CAPITAL;
      const adjustsBasis = isBasisAdjustment(tx.action);
      if (
        (!SHARE_MOVING_ACTIONS.includes(tx.action) &&
          !returnsCapital &&
          !adjustsBasis) ||
        !tx.securityId
      ) {
        continue;
      }

      const quantity = Number(tx.quantity) || 0;

      // Whether this action moved shares in or out, used only to pick the basis
      // treatment below -- the quantity itself folds through the shared reducer.
      const quantityChange =
        applyActionToQuantity(0, tx.action, quantity) < 0
          ? -quantity
          : quantity;

      // Get or create account map
      if (!holdingsMap.has(tx.accountId)) {
        holdingsMap.set(tx.accountId, new Map());
      }
      const accountHoldings = holdingsMap.get(tx.accountId)!;

      // Get or create security holding
      if (!accountHoldings.has(tx.securityId)) {
        accountHoldings.set(tx.securityId, { quantity: 0, totalCost: 0 });
      }
      const holding = accountHoldings.get(tx.securityId)!;
      const shortKey = `${tx.accountId}:${tx.securityId}`;

      // The position before this row, for the basis a TRANSFER_OUT relieves.
      const quantityBefore = holding.quantity;
      const costBefore = holding.totalCost;
      // A TRANSFER_IN is not a purchase: it takes what its paired OUT leg
      // relieved, when that leg is in this fold and relieved every unit.
      // Otherwise (the OUT leg is outside the rows or VOID, or the source held
      // fewer units than it moved) it falls back to its own row's price.
      // An acquisition's cost as the position takes it: on a short, only the
      // units beyond the short (`costBeyondShort`).
      const beyondShort = (cost: number): number =>
        costBeyondShort(cost, quantity, quantityBefore, shorts.has(shortKey));
      const carried =
        baseInvestmentAction(tx.action) === InvestmentAction.TRANSFER_IN &&
        tx.linkedTransactionId
          ? releasedByTransferOut.get(tx.linkedTransactionId)
          : undefined;

      // Quantity always moves through the shared reducer; only the basis
      // treatment varies by action. Note that a disposal subtracts in full
      // rather than drawing down to zero: an over-sell is history the import
      // cross-check (`check-holdings.ts`, which mirrors this fold and always
      // subtracted) and `recomputeAsOf` both already carry as negative, and
      // clamping it here made the same position reconcile in one replay and
      // not another.
      if (returnsCapital) {
        // Pays back cost, never below zero, in the security's currency.
        holding.totalCost = basisAfterReturnOfCapital(holding.totalCost, tx);
      } else if (adjustsBasis) {
        // A correction of what the units cost, in the security's currency.
        holding.totalCost = basisAfterAdjustment(
          holding.quantity,
          holding.totalCost,
          tx,
        );
      } else if (tx.action === InvestmentAction.EXPIRATION) {
        // An expired option leaves at zero: a long gives up its basis, as a
        // sale at 0 does (`expirePosition`, the replay's own rule).
        holding.totalCost = expirePosition(
          holding.quantity,
          holding.totalCost,
          quantity,
        ).costBasis;
      } else if (isExerciseOrAssignment(tx.action)) {
        // Option units closed with nothing realized (`exercisePosition`): a
        // long's basis goes to the linked stock leg.
        holding.totalCost = exercisePosition(
          holding.quantity,
          holding.totalCost,
          quantity,
          tx.action,
        ).costBasis;
      } else if (tx.action === InvestmentAction.SPLIT) {
        // Total cost basis is preserved across a split; the per-share cost
        // falls out of totalCost / quantity once the ratio is applied.
      } else if (isUnknownCostShareMovement(tx)) {
        // REMOVE_SHARES, or an ADD_SHARES with no price: quantity only, no
        // cost basis change. A priced ADD_SHARES is an acquisition and takes
        // the branch below, at its own `acquisitionCost`.
      } else if (quantityChange > 0) {
        // Includes the acquisition commission, so average cost is what a share
        // actually cost to acquire: 10 shares at 100 with 10 commission is
        // 101.00 per share, not 100.00: leaving it out reported the commission
        // as gain on the disposal (P5-006). Prices here are in the security's
        // currency, as is `averageCost`, so the row's rate is not applied.
        const cost = acquiredBasis(tx, carried);
        if (cost !== null) holding.totalCost += beyondShort(cost);
      } else if (holding.quantity > 0) {
        // Relieve basis proportionally, for at most the shares actually held.
        const avgCost = holding.totalCost / holding.quantity;
        const relieved = Math.min(Math.abs(quantityChange), holding.quantity);
        holding.totalCost -= relieved * avgCost;
      }

      holding.quantity = applyActionToQuantity(
        holding.quantity,
        tx.action,
        quantity,
      );
      if (opensShortPosition(tx, holding.quantity)) shorts.add(shortKey);
      if (holding.quantity >= -HOLDING_QUANTITY_EPSILON) {
        shorts.delete(shortKey);
      }

      // What a TRANSFER_OUT relieved, kept for its paired IN leg -- only when
      // the source held every unit the leg moved (A26-M22).
      if (
        baseInvestmentAction(tx.action) === InvestmentAction.TRANSFER_OUT &&
        quantityBefore > 0 &&
        quantityBefore >= quantity - HOLDING_QUANTITY_EPSILON
      ) {
        releasedByTransferOut.set(tx.id, costBefore - holding.totalCost);
      }

      // Snap a rounding residue to exactly zero, at the stored scale (8 dp).
      // It used to be 0.0001 at every step, so purchases under 0.0001 shares
      // (a daily 0.00009 BTC) each started from a snapped zero and never
      // formed a holding while their cash left the account (A26-M23). A real
      // fractional position is not a ghost; `projectedHoldingRow` decides at
      // the end with the same epsilon.
      if (Math.abs(holding.quantity) <= HOLDING_QUANTITY_EPSILON) {
        holding.quantity = 0;
        holding.totalCost = 0;
      }
    }

    return holdingsMap;
  }

  /**
   * Re-derive the stored holding of each (account, security) scope from the
   * ledger, inside the caller's open transaction and under the same advisory
   * lock every other holdings writer takes.
   *
   * This is the door every investment-transaction write path goes through
   * after it has finished writing the ledger. A holding is a projection of
   * `investment_transactions`, not an accumulator: an incremental
   * `new = old + delta` blends a purchase into the average cost in INSERTION
   * order, so a back-dated SELL entered after a later BUY relieved basis that
   * the replay says it never held. The lock gives economic order no protection
   * at all -- it serializes writers, and the defect is a single writer's
   * arithmetic (issue #1388).
   *
   * A scope the ledger has no rows for projects to "no holding": the row is
   * deleted, exactly as `POST /holdings/rebuild` has always done. The ledger is
   * the record; a holding with no rows behind it is a residue, not an opening
   * position, and an opening position is imported as an ADD_SHARES row.
   *
   * Only the named scopes are touched, so a write in one security cannot
   * rewrite an unrelated position in the same account.
   */
  async rebuildScopesFromTransactions(
    userId: string,
    scopes: readonly HoldingScope[],
    manager: EntityManager,
    asOfDate?: string,
  ): Promise<void> {
    const requested = new Map<string, HoldingScope>();
    for (const scope of scopes) {
      if (!scope.accountId || !scope.securityId) continue;
      requested.set(`${scope.accountId}:${scope.securityId}`, scope);
    }
    if (requested.size === 0) return;

    // SO-6: an option's rows decide what its exercises hand their stock
    // legs, so those adjustments are re-derived first, under the lock, and a
    // stock leg whose adjustment moved joins the positions rebuilt. The stock
    // legs' accounts are locked with the positions' own, before the sync
    // row-locks a leg: a caller whose first statement is this rebuild (the
    // Add Shares refresh) then takes no new advisory lock behind a row lock
    // (`docs/concurrency-and-idempotency.md` section 5).
    await lockHoldingScope(manager, [
      ...new Set(Array.from(requested.values(), (s) => s.accountId)),
      ...(await exerciseLegAccountIds(
        manager,
        userId,
        Array.from(requested.values()),
      )),
    ]);
    for (const leg of await syncExerciseBasisAdjustments(manager, userId, {
      pairs: Array.from(requested.values()),
    })) {
      requested.set(`${leg.accountId}:${leg.securityId}`, leg);
    }

    const accountIds = Array.from(
      new Set(Array.from(requested.values()).map((s) => s.accountId)),
    );

    // Taken before the ledger is read, same namespace as every other holdings
    // writer: the thing a rebuild must not lose is a concurrent *trade*, which
    // no holdings row locks (audit P4-006).
    await lockHoldingScope(manager, accountIds);

    // Only brokerage / standalone investment accounts track holdings; the cash
    // sleeve is excluded from every other rebuild, so its rows must not be
    // deleted here either.
    const accounts = await manager.find(Account, {
      where: {
        id: In(accountIds),
        userId,
        accountType: AccountType.INVESTMENT,
      },
    });
    const eligibleIds = new Set(
      accounts
        .filter(
          (a) =>
            a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
            !a.accountSubType,
        )
        .map((a) => a.id),
    );
    const inScope = Array.from(requested.values()).filter((s) =>
      eligibleIds.has(s.accountId),
    );
    if (inScope.length === 0) return;

    const securityIds = Array.from(new Set(inScope.map((s) => s.securityId)));
    const cutoff = asOfDate ?? (await userTodayYMD(manager, userId));

    // Only the requested pairs are written below, but every account's rows of
    // their securities are folded: shares transferred in cost what the source
    // released, as the full rebuild, the lots and the figure a cost basis
    // adjustment is judged against all read it. The leg's own price is that
    // figure as it was on the day of the transfer.
    const wanted = new Set(
      inScope.map((s) => `${s.accountId}:${s.securityId}`),
    );
    const ledger = await manager.find(InvestmentTransaction, {
      where: {
        userId,
        securityId: In(securityIds),
        transactionDate: LessThanOrEqual(cutoff),
        // Rows as effects: a VOID transaction moved no shares.
        status: NON_VOID_INVESTMENT_STATUS,
      },
      order: INVESTMENT_REPLAY_ORDER,
    });

    const holdingsMap = this.computeHoldingsMap(ledger);

    const repo = manager.getRepository(Holding);
    const existing = await repo.find({
      where: {
        accountId: In(Array.from(eligibleIds)),
        securityId: In(securityIds),
      },
    });
    const existingByScope = new Map<string, Holding>(
      existing
        .filter((h) => wanted.has(`${h.accountId}:${h.securityId}`))
        .map((h) => [`${h.accountId}:${h.securityId}`, h]),
    );

    for (const scope of inScope) {
      const key = `${scope.accountId}:${scope.securityId}`;
      const data = holdingsMap.get(scope.accountId)?.get(scope.securityId);
      const row = existingByScope.get(key);
      const projected = projectedHoldingRow(data);

      if (!projected) {
        // No shares the ledger can account for: the projection is "no holding".
        if (row) await repo.remove(row);
        continue;
      }

      if (row) {
        row.quantity = projected.quantity;
        row.averageCost = projected.averageCost;
        await repo.save(row);
      } else {
        await repo.save(
          repo.create({
            accountId: scope.accountId,
            securityId: scope.securityId,
            quantity: projected.quantity,
            averageCost: projected.averageCost,
          }),
        );
      }
    }
  }

  /**
   * Rebuild holdings for a specific set of accounts from their transaction
   * history, operating within the caller's open transaction.
   *
   * Unlike `rebuildFromTransactions` (which opens its own transaction and
   * rebuilds every eligible account), this participates in the caller's
   * transaction so the rebuild commits or rolls back atomically with the
   * operation that triggered it. Callers that must not silently leave stale or
   * misattributed holdings (e.g. a security-transfer edit, where the
   * incremental reverse/re-apply can misattribute average cost across a zero
   * crossing) use this instead of a best-effort post-commit rebuild.
   */
  async rebuildAccountsFromTransactions(
    userId: string,
    accountIds: string[],
    manager: EntityManager,
    asOfDate?: string,
  ): Promise<void> {
    if (accountIds.length === 0) return;

    // Same lock namespace as the incremental mutators, taken before the ledger
    // is read. A rebuild replays investment_transactions and replaces the
    // holdings derived from them, so the thing it must not lose is a *trade* --
    // an insert into investment_transactions, which no holdings row locks. Only
    // an account-level lock shared with the trade path serializes the two
    // (audit P4-006).
    await lockHoldingScope(manager, accountIds);

    // SO-6, before the ledger is read: the accounts' option exercises hand
    // their stock legs what they relieved now. A stock leg settled in another
    // account is rebuilt below, after these accounts.
    const movedLegs = await syncExerciseBasisAdjustments(manager, userId, {
      accountIds,
    });

    // Only brokerage / standalone investment accounts track holdings; the cash
    // sleeve of an investment account is excluded everywhere else, so it must be
    // excluded here too or its rows would be deleted but never rebuilt.
    const accounts = await manager.find(Account, {
      where: {
        id: In(accountIds),
        userId,
        accountType: AccountType.INVESTMENT,
      },
    });
    const eligibleIds = accounts
      .filter(
        (a) =>
          a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
          !a.accountSubType,
      )
      .map((a) => a.id);
    if (eligibleIds.length === 0) return;

    const cutoff = asOfDate ?? (await userTodayYMD(manager, userId));
    const transactions = await manager.find(InvestmentTransaction, {
      where: {
        userId,
        accountId: In(eligibleIds),
        transactionDate: LessThanOrEqual(cutoff),
        // Rows as effects: a VOID transaction moved no shares.
        status: NON_VOID_INVESTMENT_STATUS,
      },
      order: INVESTMENT_REPLAY_ORDER,
    });

    const holdingsMap = this.computeHoldingsMap(transactions);

    // Delete + recreate holdings for these accounts only.
    const existing = await manager.find(Holding, {
      where: { accountId: In(eligibleIds) },
    });
    if (existing.length > 0) {
      await manager.remove(existing);
    }

    const holdingsRepo = manager.getRepository(Holding);
    const holdingsToCreate: Holding[] = [];
    for (const [accountId, securities] of holdingsMap) {
      for (const [securityId, data] of securities) {
        const projected = projectedHoldingRow(data);
        if (projected) {
          holdingsToCreate.push(
            holdingsRepo.create({
              accountId,
              securityId,
              quantity: projected.quantity,
              averageCost: projected.averageCost,
            }),
          );
        }
      }
    }
    if (holdingsToCreate.length > 0) {
      await holdingsRepo.save(holdingsToCreate);
    }

    const elsewhere = movedLegs.filter(
      (leg) => !eligibleIds.includes(leg.accountId),
    );
    if (elsewhere.length > 0) {
      await this.rebuildScopesFromTransactions(
        userId,
        elsewhere,
        manager,
        asOfDate,
      );
    }
  }

  /**
   * Rebuild all holdings from existing investment transactions.
   * This recalculates all holdings based on transaction history,
   * useful for fixing data after imports that didn't create holdings.
   * Wrapped in a single scoped transaction for atomicity.
   */
  async rebuildFromTransactions(
    userId: string,
    asOfDate?: string,
  ): Promise<{
    holdingsCreated: number;
    holdingsUpdated: number;
    holdingsDeleted: number;
  }> {
    // Account discovery, the ledger read, the delete and the recreate all in ONE
    // transaction, with the account lock taken first.
    //
    // Reading the accounts and the ledger in separate transactions and writing
    // in a third made this idempotent only against an unchanged ledger: a trade
    // committing after the ledger read was replaced by a snapshot that never saw
    // it, so the rebuild *deleted* a holding the trade had just updated (audit
    // P4-006). The lock is the same one createOrUpdate takes, which is what
    // makes the two protocols exclusive rather than merely both careful.
    let holdingsDeleted = 0;
    let holdingsCreated = 0;

    await withScopedDb(this.dataSource, async (m) => {
      const cutoff = asOfDate ?? (await userTodayYMD(m, userId));
      // M14: Get all investment accounts (brokerage + standalone) for the user
      const investmentAccounts = await m.getRepository(Account).find({
        where: {
          userId,
          accountType: AccountType.INVESTMENT,
        },
      });

      // Include brokerage accounts and standalone investment accounts (null subType)
      const eligibleAccounts = investmentAccounts.filter(
        (a) =>
          a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
          !a.accountSubType,
      );

      if (eligibleAccounts.length === 0) return;

      const brokerageAccountIds = eligibleAccounts.map((a) => a.id);
      await lockHoldingScope(m, brokerageAccountIds);

      // SO-6, before the ledger is read: every exercise's stock leg carries
      // what its option leg relieves now.
      await syncExerciseBasisAdjustments(m, userId, {
        accountIds: brokerageAccountIds,
      });

      // Get all investment transactions for these accounts up to the cutoff
      // date, ordered by date. Future-dated transactions are excluded so they
      // don't affect current holdings. Callers materializing matured
      // transactions (the hourly cron) pass the user's timezone-correct "today"
      // so a transfer dated today in a timezone ahead of the server isn't
      // wrongly treated as future.
      const transactions = await m.getRepository(InvestmentTransaction).find({
        where: {
          userId,
          accountId: In(brokerageAccountIds),
          transactionDate: LessThanOrEqual(cutoff),
          // Rows as effects: a VOID transaction moved no shares.
          status: NON_VOID_INVESTMENT_STATUS,
        },
        order: INVESTMENT_REPLAY_ORDER,
      });

      // Map: accountId -> securityId -> { quantity, totalCost }
      const holdingsMap = this.computeHoldingsMap(transactions);

      // Delete all existing holdings for these accounts
      const existingHoldings = await m.find(Holding, {
        where: { accountId: In(brokerageAccountIds) },
      });
      holdingsDeleted = existingHoldings.length;
      if (existingHoldings.length > 0) {
        await m.remove(existingHoldings);
      }

      // Create new holdings from the calculated values (batched)
      const holdingsRepo = m.getRepository(Holding);
      const holdingsToCreate: Holding[] = [];
      for (const [accountId, securities] of holdingsMap) {
        for (const [securityId, data] of securities) {
          // Only create a holding the ledger accounts for shares in.
          const projected = projectedHoldingRow(data);
          if (projected) {
            holdingsToCreate.push(
              holdingsRepo.create({
                accountId,
                securityId,
                quantity: projected.quantity,
                averageCost: projected.averageCost,
              }),
            );
          }
        }
      }
      if (holdingsToCreate.length > 0) {
        await holdingsRepo.save(holdingsToCreate);
      }
      holdingsCreated = holdingsToCreate.length;
    });

    return {
      holdingsCreated,
      holdingsUpdated: 0, // We deleted and recreated, so no updates
      holdingsDeleted,
    };
  }

  /**
   * Apply matured future-dated investment transactions to holdings.
   *
   * Future-dated investment transactions skip the holdings update at creation
   * time. The hourly cash-balance cron rolls cash forward when their date
   * arrives, but it never touches holdings -- and a security transfer has no
   * cash side at all, so without this nothing would ever move the shares.
   * Once per hour we rebuild holdings for any user with an investment
   * transaction that was future-dated when written and matured in the last
   * `MATURED_HOLDINGS_LOOKBACK_DAYS` days up to
   * "today" (per their timezone), so a run missed on the row's day is caught
   * up. The rebuild is idempotent, so re-running it is harmless.
   */
  @Cron("30 * * * *")
  async applyMaturedInvestmentHoldings(): Promise<void> {
    // RLS (task C2): the timezone/matured-user fan-out queries span users, so
    // the body runs under a system context; each per-user rebuild re-enters a
    // user context below.
    return withSystemContext(() =>
      this.applyMaturedInvestmentHoldingsWithinContext(),
    );
  }

  private async applyMaturedInvestmentHoldingsWithinContext(): Promise<void> {
    try {
      const userIdsByTz = await getUsersByEffectiveTimezone(this.dataSource);
      if (userIdsByTz.size === 0) return;

      let rebuilt = 0;
      for (const [tz, userIds] of userIdsByTz) {
        const today = todayInTimezone(tz);
        if (!today) continue;

        // Future-dated when written, in every zone: compare with the creation
        // date in UTC-12, which is never after it in any other zone.
        // `created_at` is a UTC wall clock (see UTC_INSTANT_TEXT_FORMAT).
        const maturedRows: { user_id: string }[] = await withScopedDb(
          this.dataSource,
          (m) =>
            m.query(
              `SELECT DISTINCT user_id
             FROM investment_transactions
             WHERE user_id = ANY($1)
               AND transaction_date BETWEEN ($2::date - $3::int) AND $2::date
               AND transaction_date > ((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Etc/GMT+12')::date
               AND status != 'VOID'`,
              [userIds, today, MATURED_HOLDINGS_LOOKBACK_DAYS],
            ),
        );

        for (const { user_id } of maturedRows) {
          // Pass the user's timezone-correct today as the cutoff so the rebuild
          // includes the transaction that just matured -- without it the rebuild
          // would re-filter against the server's local date and could exclude a
          // transfer dated today in a timezone ahead of the server.
          try {
            await withUserContext(user_id, () =>
              this.rebuildFromTransactions(user_id, today),
            );
            rebuilt += 1;
          } catch (error) {
            // One user's failure must not stop every later user.
            this.logger.error(
              `Failed to rebuild holdings for user ${user_id}: ${(error as Error).message}`,
            );
          }
        }
      }

      if (rebuilt > 0) {
        this.logger.log(
          `Rebuilt holdings for ${rebuilt} user(s) with matured investment transactions`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to apply matured investment holdings: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Delete all holdings for a user's brokerage accounts.
   */
  async removeAllForUser(userId: string): Promise<number> {
    // Get all brokerage accounts for the user
    return withScopedDb(this.dataSource, async (m) => {
      const brokerageAccounts = await m.getRepository(Account).find({
        where: {
          userId,
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        },
      });

      if (brokerageAccounts.length === 0) {
        return 0;
      }

      const brokerageAccountIds = brokerageAccounts.map((a) => a.id);
      // Same lock namespace: a wipe racing a trade would otherwise delete a
      // holding the trade just wrote, leaving the ledger and the holdings
      // disagreeing with no rebuild scheduled.
      await lockHoldingScope(m, brokerageAccountIds);

      // Delete all holdings for these accounts
      const holdingsRepo = m.getRepository(Holding);
      const holdings = await holdingsRepo.find({
        where: { accountId: In(brokerageAccountIds) },
      });

      const count = holdings.length;
      if (holdings.length > 0) {
        await holdingsRepo.remove(holdings);
      }

      return count;
    });
  }
}
