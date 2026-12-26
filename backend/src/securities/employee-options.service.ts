import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from "@nestjs/common";
import {
  BOUNDARY_LAG_DAYS,
  withLeadDays,
} from "../common/time-series/price-boundary.util";
import { beginClosedLedgerGuard } from "./closed-ledger-guard";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { lockHoldingScope } from "../common/db/locks";
import { userTodayYMD } from "../common/users-by-timezone.util";
import { tr } from "../i18n/translate";
import { ActionHistoryService } from "../action-history/action-history.service";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import { Security } from "./entities/security.entity";
import { InvestmentTransactionsService } from "./investment-transactions.service";
import { HoldingsService } from "./holdings.service";
import { SecurityPriceService } from "./security-price.service";
import { SecuritiesService } from "./securities.service";
import { assertSecuritiesActiveIn } from "./inactive-security.util";
import { fitInvestmentCategories } from "./investment-charge-lines";
import {
  resolveChargePlan,
  resolveIncomeCategoryId,
} from "./investment-charges.util";
import { OPTION_EVENT_ACTIONS } from "./investment-replay.util";
import {
  assertUnderlyingSecurity,
  resolveOptionTerms,
} from "./security-option-terms";
import { buildVestingSchedule } from "./employee-option-schedule.util";
import {
  EmployeeOptionMissingReason,
  foldEmployeeOption,
} from "./employee-option-summary.util";
import {
  assertEmployeeOptionAccount,
  EMPLOYEE_OPTION_TYPE,
  EmployeeExerciseRequest,
  resolveEmployeeExercise,
} from "./employee-option-write";
import {
  CreateEmployeeOptionGrantDto,
  EmployeeOptionExerciseDto,
} from "./dto/employee-option.dto";

/** One grant (an EMPLOYEE_OPTION security in one account), as the summary reads it. */
export interface EmployeeOptionGrantSummary {
  securityId: string;
  accountId: string;
  accountName: string;
  name: string;
  symbol: string;
  currencyCode: string;
  grantDate: string | null;
  strikePrice: number | null;
  expirationDate: string | null;
  taxKind: "NSO" | "ISO" | null;
  /** The company stock, with the currency its price is in. */
  underlying: {
    id: string;
    symbol: string;
    name: string;
    currencyCode: string;
  } | null;
  granted: number;
  vested: number;
  exercised: number;
  expired: number;
  outstanding: number;
  vestedOutstanding: number;
  unvested: number;
  nextVest: { date: string; quantity: number } | null;
  underlyingPrice: number | null;
  underlyingPriceDate: string | null;
  vestedIntrinsicValue: number | null;
  unvestedIntrinsicValue: number | null;
  valuationComplete: boolean;
  missingReason: EmployeeOptionMissingReason | null;
}

export interface EmployeeOptionSummaryResponse {
  asOf: string;
  grants: EmployeeOptionGrantSummary[];
}

export interface EmployeeOptionGrantResult {
  securityId: string;
  grantTransactionId: string;
  vestTransactionIds: string[];
}

export interface EmployeeOptionExerciseResult {
  exerciseTransactionId: string;
  legTransactionIds: string[];
}

/**
 * The charge lines and income category of an option event row, decided by the
 * rules every writer of an investment row applies (INV-CHARGE-003): an
 * `OPTION_*` row takes neither, so it stores a commission of 0, no line and no
 * income category.
 */
function optionEventCharges(action: InvestmentAction): {
  commission: number;
  incomeCategoryId: string | null;
} {
  const { commission } = resolveChargePlan({
    action,
    storedLines: [],
    storedCommission: 0,
    charges: [],
  });
  return {
    commission,
    incomeCategoryId: resolveIncomeCategoryId({
      action,
      stored: null,
      requested: null,
    }),
  };
}

/** The symbol column's width (`securities.symbol`, VARCHAR(20)). */
const SYMBOL_MAX_LENGTH = 20;
const DEFAULT_SYMBOL_SUFFIX = " ESO";

/**
 * Employee stock options (`docs/specs/stock-options.md` sections 6.4 and 8):
 * the summary of every grant, the grant with its vesting rows, and the three
 * exercises. The rows are ordinary investment rows; this service writes them
 * as one entry each, every refusal before the first write, and reads them back
 * through the employee option fold. Nothing here joins a valuation total
 * (SO-4, INV-OPTION-005).
 */
@Injectable()
export class EmployeeOptionsService {
  private readonly logger = new Logger(EmployeeOptionsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => InvestmentTransactionsService))
    private readonly investmentTransactionsService: InvestmentTransactionsService,
    @Inject(forwardRef(() => HoldingsService))
    private readonly holdingsService: HoldingsService,
    private readonly securityPriceService: SecurityPriceService,
    private readonly securitiesService: SecuritiesService,
    private readonly actionHistoryService: ActionHistoryService,
  ) {}

  /**
   * Every grant the person holds rows for, as of `asOf` (default their
   * today): one entry per EMPLOYEE_OPTION security and account. The price is
   * the underlying's newest stored close on or before `asOf`; nothing is
   * fetched on a read. No cross-grant total: grants may differ in currency,
   * and nothing here joins a total (SO-4).
   */
  async getSummary(
    userId: string,
    asOf?: string,
  ): Promise<EmployeeOptionSummaryResponse> {
    return withScopedDb(this.dataSource, async (m) => {
      const day = asOf || (await userTodayYMD(m, userId));
      // includes VOID: records read, each with its status; the fold skips a
      // VOID row.
      const rows: Array<{
        security_id: string;
        account_id: string;
        account_name: string;
        action: string;
        transaction_date: string;
        quantity: string | null;
        status: string;
      }> = await m.query(
        `SELECT it.security_id, it.account_id, a.name AS account_name,
                it.action,
                TO_CHAR(it.transaction_date, 'YYYY-MM-DD') AS transaction_date,
                it.quantity, it.status
           FROM investment_transactions it
           JOIN securities s ON s.id = it.security_id AND s.user_id = it.user_id
           JOIN accounts a ON a.id = it.account_id
          WHERE it.user_id = $1
            AND s.security_type = $2
            AND it.action = ANY($3)`,
        [userId, EMPLOYEE_OPTION_TYPE, [...OPTION_EVENT_ACTIONS]],
      );
      if (rows.length === 0) return { asOf: day, grants: [] };

      const grouped = new Map<string, typeof rows>();
      for (const row of rows) {
        const key = `${row.security_id}:${row.account_id}`;
        grouped.set(key, [...(grouped.get(key) ?? []), row]);
      }
      const securityIds = [...new Set(rows.map((row) => row.security_id))];
      const securities = await m.getRepository(Security).find({
        where: securityIds.map((id) => ({ id, userId })),
      });
      const byId = new Map(securities.map((s) => [s.id, s]));
      const underlyingIds = [
        ...new Set(
          securities
            .map((s) => s.underlyingSecurityId)
            .filter((id): id is string => !!id),
        ),
      ];
      const underlyings =
        underlyingIds.length > 0
          ? await m.getRepository(Security).find({
              where: underlyingIds.map((id) => ({ id, userId })),
              select: ["id", "symbol", "name", "currencyCode"],
            })
          : [];
      const underlyingById = new Map(underlyings.map((u) => [u.id, u]));
      const closes = await this.closesOnOrBefore(m, underlyingIds, day);

      const grants: EmployeeOptionGrantSummary[] = [];
      for (const groupRows of grouped.values()) {
        const first = groupRows[0];
        const security = byId.get(first.security_id);
        if (!security) continue;
        const underlying = security.underlyingSecurityId
          ? (underlyingById.get(security.underlyingSecurityId) ?? null)
          : null;
        const strike =
          security.strikePrice === null || security.strikePrice === undefined
            ? null
            : Number(security.strikePrice);
        const fold = foldEmployeeOption(
          groupRows.map((row) => ({
            action: row.action,
            transactionDate: row.transaction_date,
            quantity: row.quantity,
            status: row.status,
          })),
          {
            strikePrice: strike,
            expirationDate: security.expirationDate,
            hasUnderlying: underlying !== null,
            currencyMismatch:
              underlying !== null &&
              underlying.currencyCode !== security.currencyCode,
          },
          day,
          underlying ? (closes.get(underlying.id) ?? null) : null,
        );
        grants.push({
          securityId: security.id,
          accountId: first.account_id,
          accountName: first.account_name,
          name: security.name,
          symbol: security.symbol,
          currencyCode: security.currencyCode,
          grantDate: security.grantDate,
          strikePrice: strike,
          expirationDate: security.expirationDate,
          taxKind: security.optionTaxKind ?? null,
          underlying: underlying
            ? {
                id: underlying.id,
                symbol: underlying.symbol,
                name: underlying.name,
                currencyCode: underlying.currencyCode,
              }
            : null,
          ...fold,
        });
      }
      grants.sort(
        (a, b) =>
          (a.grantDate ?? "").localeCompare(b.grantDate ?? "") ||
          a.symbol.localeCompare(b.symbol) ||
          a.accountName.localeCompare(b.accountName),
      );
      return { asOf: day, grants };
    });
  }

  /**
   * The newest stored close of each security on or before `day`, above zero,
   * struck within `BOUNDARY_LAG_DAYS` of it: an older close is no price for
   * the day (`docs/time-series-contract.md`), and the summary asks for one.
   */
  private async closesOnOrBefore(
    m: EntityManager,
    securityIds: readonly string[],
    day: string,
  ): Promise<Map<string, { price: number; date: string }>> {
    if (securityIds.length === 0) return new Map();
    const rows: Array<{
      security_id: string;
      price_date: string;
      close_price: string;
    }> = await m.query(
      `SELECT s.security_id::text AS security_id,
              TO_CHAR(p.price_date, 'YYYY-MM-DD') AS price_date,
              p.close_price
         FROM unnest($1::uuid[]) AS s(security_id)
         CROSS JOIN LATERAL (
           SELECT sp.price_date, sp.close_price
             FROM security_prices sp
            WHERE sp.security_id = s.security_id
              AND sp.price_date <= $2::date
              AND sp.price_date >= $3::date
              AND sp.close_price > 0
            ORDER BY sp.price_date DESC
            LIMIT 1
         ) p`,
      [[...securityIds], day, withLeadDays(day, BOUNDARY_LAG_DAYS)],
    );
    return new Map(
      rows.map((row) => [
        row.security_id,
        { price: Number(row.close_price), date: row.price_date },
      ]),
    );
  }

  /**
   * Record a grant: the EMPLOYEE_OPTION security, its OPTION_GRANT row and
   * every OPTION_VEST row of the schedule (future-dated ones included), in one
   * transaction with every refusal before the first write. The rows move no
   * cash and no shares (SO-4), so no cash row and no holding is written.
   */
  async createGrant(
    userId: string,
    dto: CreateEmployeeOptionGrantDto,
  ): Promise<EmployeeOptionGrantResult> {
    if (dto.expirationDate <= dto.grantDate) {
      throw new BadRequestException(
        tr(
          "errors.securities.employeeOptionExpiryBeforeGrant",
          `The expiration date ${dto.expirationDate} must be after the grant date ${dto.grantDate}.`,
          { expirationDate: dto.expirationDate, grantDate: dto.grantDate },
        ),
      );
    }
    const schedule = buildVestingSchedule({
      grantDate: dto.grantDate,
      quantity: dto.quantity,
      expirationDate: dto.expirationDate,
      ...dto.vesting,
    });

    return withScopedDb(this.dataSource, async (m) => {
      await lockHoldingScope(m, [dto.accountId]);
      const closedLedgers = await beginClosedLedgerGuard(m, userId);
      await assertEmployeeOptionAccount(m, userId, dto.accountId);
      await assertUnderlyingSecurity(m, userId, null, dto.underlyingSecurityId);
      const underlying = await m.getRepository(Security).findOneOrFail({
        where: { id: dto.underlyingSecurityId, userId },
      });
      // A deactivated security takes no new rows (#2323): the grant's rows
      // name a new security, its underlying is the one to check.
      await assertSecuritiesActiveIn(m, userId, [underlying.id]);
      const symbol = await this.grantSymbol(m, userId, dto.symbol, underlying);
      const { terms } = resolveOptionTerms(EMPLOYEE_OPTION_TYPE, {
        underlyingSecurityId: underlying.id,
        strikePrice: dto.strikePrice,
        expirationDate: dto.expirationDate,
        contractSize: 1,
        grantDate: dto.grantDate,
        optionTaxKind: dto.taxKind,
      });

      const security = await m.save(
        m.create(Security, {
          userId,
          symbol,
          name: dto.name,
          securityType: EMPLOYEE_OPTION_TYPE,
          currencyCode: underlying.currencyCode,
          exchange: null,
          isActive: true,
          // An employee option has no market quote of its own.
          skipPriceUpdates: true,
          ...terms,
        }),
      );

      const base = new Date();
      const write = (
        action: InvestmentAction,
        transactionDate: string,
        quantity: number,
        price: number | null,
        order: number,
      ) =>
        m.save(
          m.create(InvestmentTransaction, {
            userId,
            accountId: dto.accountId,
            securityId: security.id,
            fundingAccountId: null,
            action,
            transactionDate,
            quantity,
            price,
            ...optionEventCharges(action),
            totalAmount: 0,
            exchangeRate: 1,
            description: null,
            status: TransactionStatus.UNRECONCILED,
            createdAt: new Date(base.getTime() + order),
          }),
        );

      // The grant row carries the strike as its price, as Money's does.
      const grant = await write(
        InvestmentAction.OPTION_GRANT,
        dto.grantDate,
        dto.quantity,
        dto.strikePrice,
        0,
      );
      const vestTransactionIds: string[] = [];
      for (const [index, tranche] of schedule.entries()) {
        const vest = await write(
          InvestmentAction.OPTION_VEST,
          tranche.date,
          tranche.quantity,
          null,
          index + 1,
        );
        vestTransactionIds.push(vest.id);
      }
      await closedLedgers.verify();
      return {
        securityId: security.id,
        grantTransactionId: grant.id,
        vestTransactionIds,
      };
    });
  }

  /**
   * The grant's symbol: the one given, or the underlying's followed by " ESO",
   * numbered when the person already has a security of that symbol. A given
   * symbol already in use is refused.
   */
  private async grantSymbol(
    m: EntityManager,
    userId: string,
    requested: string | undefined,
    underlying: Security,
  ): Promise<string> {
    const taken = async (symbol: string) =>
      (await m.getRepository(Security).count({ where: { userId, symbol } })) >
      0;
    if (requested) {
      if (await taken(requested)) {
        throw new ConflictException(
          tr(
            "errors.securities.symbolAlreadyExists",
            `Security with symbol ${requested} already exists`,
            { symbol: requested },
          ),
        );
      }
      return requested;
    }
    const stem = underlying.symbol.slice(
      0,
      SYMBOL_MAX_LENGTH - DEFAULT_SYMBOL_SUFFIX.length - 3,
    );
    let symbol = `${stem}${DEFAULT_SYMBOL_SUFFIX}`;
    for (let n = 2; await taken(symbol); n++) {
      symbol = `${stem}${DEFAULT_SYMBOL_SUFFIX} ${n}`;
    }
    return symbol;
  }

  /**
   * Exercise vested options (spec section 8): one OPTION_EXERCISE row on the
   * grant (the units, the strike as price, total 0, no cash) and its legs in
   * the settlement account, each written by the ordinary BUY / SELL /
   * MISC_EXPENSE write path with its cash row, charges, rate, holdings and
   * oversell check, all in this one transaction:
   *
   * - HOLD: a BUY of the units at the strike, the commission on it;
   * - SAME_DAY_SALE: that BUY without a fee, then a SELL of the units at the
   *   sale price with the commission;
   * - SELL_TO_COVER: that BUY, a SELL of the shares sold with the commission,
   *   and a MISC_EXPENSE of the withholding under the chosen Expense category
   *   (spec section 14, choice 4: an expense, not a selling cost).
   *
   * The BUY's `basis_adjustment` is the spread for an NSO, 0 for an ISO; a
   * SELL stores 0. Every leg links to the OPTION_EXERCISE row, which links to
   * the BUY, and is marked `exerciseLeg`. Every refusal runs before the first write
   * (`resolveEmployeeExercise`, the categories, the active securities).
   */
  async exercise(
    userId: string,
    securityId: string,
    dto: EmployeeOptionExerciseDto,
  ): Promise<EmployeeOptionExerciseResult> {
    const request: EmployeeExerciseRequest = { ...dto, securityId };
    const settlementAccountId = dto.settlementAccountId || dto.accountId;
    const written = await withScopedDb(this.dataSource, async (m) => {
      await lockHoldingScope(m, [dto.accountId, settlementAccountId]);
      const closedLedgers = await beginClosedLedgerGuard(m, userId);
      const plan = await resolveEmployeeExercise(m, userId, request);
      await fitInvestmentCategories(m, userId, {
        charges: plan.withholding
          ? [{ categoryId: plan.withholding.categoryId }]
          : [],
      });
      await assertSecuritiesActiveIn(m, userId, [
        plan.grantSecurityId,
        plan.underlyingSecurityId,
      ]);

      // Rows of one transaction share `created_at`; each leg is stamped one
      // millisecond after the one before so the replay reads the BUY ahead of
      // the SELL it funds (INVESTMENT_REPLAY_ORDER).
      const base = new Date();
      const at = (order: number) => new Date(base.getTime() + order);
      const nested = (order: number) => ({
        outerWrite: true,
        recordHistory: false,
        deferBondRecompute: true,
        createdAt: at(order),
      });
      const fundingAccountId = dto.fundingAccountId || undefined;

      const buy = await this.investmentTransactionsService.create(
        userId,
        {
          accountId: plan.settlementAccountId,
          action: InvestmentAction.BUY,
          transactionDate: dto.transactionDate,
          securityId: plan.underlyingSecurityId,
          quantity: plan.quantity,
          price: plan.strike,
          commission: dto.form === "HOLD" ? plan.commission : 0,
          fundingAccountId,
          exchangeRate: dto.exchangeRate,
        },
        nested(0),
      );
      const exercise = await m.save(
        m.create(InvestmentTransaction, {
          userId,
          accountId: dto.accountId,
          securityId: plan.grantSecurityId,
          fundingAccountId: null,
          action: InvestmentAction.OPTION_EXERCISE,
          transactionDate: dto.transactionDate,
          quantity: plan.quantity,
          price: plan.strike,
          ...optionEventCharges(InvestmentAction.OPTION_EXERCISE),
          totalAmount: 0,
          exchangeRate: 1,
          description: null,
          status: TransactionStatus.UNRECONCILED,
          linkedTransactionId: buy.id,
          createdAt: at(0),
        }),
      );
      await m.update(
        InvestmentTransaction,
        { id: buy.id, userId },
        {
          linkedTransactionId: exercise.id,
          exerciseLeg: true,
          basisAdjustment: plan.basisAdjustment,
        },
      );
      const legs: InvestmentTransaction[] = [buy];

      if (plan.sale) {
        const sell = await this.investmentTransactionsService.create(
          userId,
          {
            accountId: plan.settlementAccountId,
            action: InvestmentAction.SELL,
            transactionDate: dto.transactionDate,
            securityId: plan.underlyingSecurityId,
            quantity: plan.sale.quantity,
            price: plan.sale.price,
            commission: plan.commission,
            fundingAccountId,
            exchangeRate: dto.exchangeRate,
          },
          nested(1),
        );
        // A SELL leg's adjustment is a known nothing: NULL would read as an
        // unknown option basis (spec 6.3).
        await m.update(
          InvestmentTransaction,
          { id: sell.id, userId },
          {
            linkedTransactionId: exercise.id,
            exerciseLeg: true,
            basisAdjustment: 0,
          },
        );
        legs.push(sell);
      }

      if (plan.withholding) {
        const expense = await this.investmentTransactionsService.create(
          userId,
          {
            accountId: plan.settlementAccountId,
            action: InvestmentAction.MISC_EXPENSE,
            transactionDate: dto.transactionDate,
            securityId: plan.underlyingSecurityId,
            charges: [
              {
                kind: InvestmentChargeKind.TAX,
                amount: plan.withholding.amount,
                categoryId: plan.withholding.categoryId,
              },
            ],
            fundingAccountId,
            exchangeRate: dto.exchangeRate,
          },
          nested(2),
        );
        await m.update(
          InvestmentTransaction,
          { id: expense.id, userId },
          { linkedTransactionId: exercise.id, exerciseLeg: true },
        );
        legs.push(expense);
      }

      // The stock position with its legs linked and adjusted, and the grant's
      // (which holds no shares and stores no holding: SO-4).
      await this.holdingsService.rebuildScopesFromTransactions(
        userId,
        [
          {
            accountId: plan.settlementAccountId,
            securityId: plan.underlyingSecurityId,
          },
          { accountId: dto.accountId, securityId: plan.grantSecurityId },
        ],
        m,
      );
      await this.holdingsService.validateNoNegativeHoldingsHistory(
        userId,
        m,
        [plan.settlementAccountId],
        [plan.underlyingSecurityId],
      );
      await closedLedgers.verify();
      return { plan, exerciseId: exercise.id, legIds: legs.map((l) => l.id) };
    });

    await this.afterExercise(userId, dto, written);
    return {
      exerciseTransactionId: written.exerciseId,
      legTransactionIds: written.legIds,
    };
  }

  /**
   * After the exercise's transaction committed: the recalculation of the
   * accounts it moved, the SELL's market price as a transaction-derived close
   * (the BUY at the strike is not one, `notExerciseStockLegSql`), the bond
   * recompute, and one history entry whose undo removes every row and whose
   * redo restores them (`linkedGroupLegs`).
   */
  private async afterExercise(
    userId: string,
    dto: EmployeeOptionExerciseDto,
    written: {
      plan: Awaited<ReturnType<typeof resolveEmployeeExercise>>;
      exerciseId: string;
      legIds: string[];
    },
  ): Promise<void> {
    const { plan } = written;
    this.investmentTransactionsService.triggerRecalcWithCashAccount(
      plan.settlementAccountId,
      userId,
      dto.fundingAccountId,
    );
    if (plan.sale) {
      this.securityPriceService
        .upsertTransactionPrice(plan.underlyingSecurityId, dto.transactionDate)
        .catch((err) =>
          this.logger.warn(
            `Failed to update transaction-derived price: ${err.message}`,
          ),
        );
    }
    await this.securitiesService.recomputeBondPricesAfterWrite(userId, [
      plan.underlyingSecurityId,
    ]);

    // Each row as `findOne` returns it, charge lines included, so the redo
    // restores the lines its commission is the sum of (INV-CHARGE-001).
    const exercise = await this.investmentTransactionsService.findOne(
      userId,
      written.exerciseId,
    );
    const legs: Record<string, unknown>[] = [];
    for (const id of written.legIds) {
      const leg = await this.investmentTransactionsService.findOne(userId, id);
      const entry: Record<string, unknown> = { ...leg };
      if (leg.transactionId) {
        const cash = await withScopedDb(this.dataSource, (m) =>
          m.getRepository(Transaction).findOne({
            where: { id: leg.transactionId!, userId },
          }),
        );
        if (cash) entry.linkedCashTransaction = { ...cash };
      }
      legs.push(entry);
    }
    const snapshot = { ...exercise, linkedGroupLegs: legs };
    // Awaited, so an Undo right after the exercise finds its entry.
    await this.actionHistoryService.record(userId, {
      entityType: "investment_transaction",
      entityId: written.exerciseId,
      action: "create",
      afterData: snapshot,
      description: `Created ${InvestmentAction.OPTION_EXERCISE} transaction`,
      descriptionKey: "createdInvestmentTransaction",
      descriptionParams: { action: InvestmentAction.OPTION_EXERCISE },
    });
  }
}
