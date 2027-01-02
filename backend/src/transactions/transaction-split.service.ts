import {
  EmbeddedSeriesCarry,
  matchCarriedRows,
  readEmbeddedSeriesCarry,
} from "../bonds/embedded-series-carry";
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import {
  BondWriteGuard,
  createBondWriteGuard,
} from "../bonds/bond-write-guard";
import { beginClosedLedgerGuard } from "../securities/closed-ledger-guard";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import {
  carryProvisionalSplitLegs,
  readProvisionalSplitLegs,
} from "./provisional-split-legs";
import {
  carrySplitLegDates,
  readSplitLegDates,
  transferDateMove,
  type SplitLegDate,
} from "./transfer-leg-dates";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { SplitKind } from "./entities/split-kind.enum";
import {
  fitCategories,
  fitCategory,
  holderOfSplitLine,
} from "../categories/category-fit";
import { CreateTransactionSplitDto } from "./dto/create-transaction-split.dto";
import { statedSplitTransferCounterpart } from "./split-transfer-stated-amount";
import {
  assertActionAllowedInSplit,
  investmentSplitLineCharges,
  splitLineReadsCategory,
} from "./investment-split-line.util";
import {
  linkedBrokerageOf,
  resolveLineBrokerages,
} from "./split-line-brokerage";
import { AccountsService } from "../accounts/accounts.service";
import { Account } from "../accounts/entities/account.entity";
import { isTransactionInFuture } from "../common/date-utils";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { computeInvestmentCashImpact } from "../securities/cash-impact.util";
import { NetWorthService } from "../net-worth/net-worth.service";
import { moneyDecimalsFor, roundMoney, sumMoney } from "../common/round.util";
import {
  applyFxConversion,
  resolveFxRateOrNull,
} from "../common/fx-entry.util";
import {
  AmountPrecisionCurrency,
  assertAmountPrecision,
} from "../common/amount-precision.util";
import {
  loadCurrencyPlaces,
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { validateSplitAmountSum } from "../common/split-amount.util";
import { tr } from "../i18n/translate";
import { applyActionToQuantity } from "../securities/investment-replay.util";
import { withScopedDb } from "../common/db/scoped-db";
import {
  readSplitLegs,
  supersedeReplacedSplitLegs,
} from "../common/db/delete-audit";
import {
  lockCategoryOwnerShared,
  lockHoldingScope,
  lockTransactionRow,
  lockTransactionRows,
  LockedTransactionRow,
} from "../common/db/locks";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";
import { assertNoInvestmentCashLeg } from "./void-status-transition.util";
import { removeLockedTransactionLeg } from "./remove-transaction-leg";
import { retotalSplitParent } from "./split-parent-total";
import { carryRecordedReceivedAmounts } from "./split-received-amount.util";

function inferSplitKind(split: CreateTransactionSplitDto): SplitKind {
  if (split.splitKind) return split.splitKind;
  if (split.investment) return SplitKind.INVESTMENT;
  if (split.transferAccountId) return SplitKind.TRANSFER;
  return SplitKind.CATEGORY;
}

/**
 * A received amount describes a transfer's other leg; on any other line there
 * is no leg for it to land on, so it is refused rather than dropped.
 */
function assertTargetAmountOnTransfer(split: CreateTransactionSplitDto): void {
  if (
    split.transferTargetAmount === undefined ||
    split.transferTargetAmount === null
  ) {
    return;
  }
  if (inferSplitKind(split) === SplitKind.TRANSFER && split.transferAccountId) {
    return;
  }
  throw new BadRequestException(
    tr(
      "errors.transactions.splitTransferTargetAmountRequiresTransfer",
      "Only a transfer split can carry a received amount",
    ),
  );
}

/**
 * The places an operation has loaded, plus the codes it has already asked for.
 * A code with no `currencies` row is absent from the map yet asked for, so it
 * is never queried a second time (it reads as the column default).
 */
class LoadedCurrencyPlaces extends Map<string, number> {
  constructor(
    entries: Iterable<readonly [string, number]>,
    readonly queried: ReadonlySet<string>,
  ) {
    super(entries);
  }
}

/**
 * `known` with the `decimal_places` of every one of `codes` it has not asked
 * for yet, read in one query on `m`: a split write meets its target currencies
 * one line at a time, and each code is queried at most once per operation,
 * whether or not it has a row, never once per line.
 */
async function withCurrencyPlaces(
  m: EntityManager,
  known: ReadonlyMap<string, number>,
  codes: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const queried: ReadonlySet<string> =
    known instanceof LoadedCurrencyPlaces
      ? known.queried
      : new Set(known.keys());
  const missing = [
    ...new Set(
      codes
        .map((code) => code.toUpperCase())
        .filter((code) => !known.has(code) && !queried.has(code)),
    ),
  ];
  if (missing.length === 0) return known;
  const loaded = await loadCurrencyPlaces(m, missing);
  return new LoadedCurrencyPlaces(
    [...known, ...loaded],
    new Set([...queried, ...missing]),
  );
}

/** The brokerage position a removed embedded row traded in. */
export interface RemovedPosition {
  accountId: string;
  securityId: string;
}

/**
 * The position an embedded row leaves short when it goes, or null for a row
 * that added no shares: only one that did can uncover a later sale.
 */
function positionLosingShares(
  row: Pick<
    InvestmentTransaction,
    "accountId" | "securityId" | "status" | "action" | "quantity"
  >,
): RemovedPosition | null {
  const { accountId, securityId, status, action, quantity } = row;
  return securityId &&
    status !== TransactionStatus.VOID &&
    applyActionToQuantity(0, action, Number(quantity) || 0) > 0
    ? { accountId, securityId }
    : null;
}

@Injectable()
export class TransactionSplitService {
  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    @Inject(forwardRef(() => InvestmentTransactionsService))
    private investmentTransactionsService: InvestmentTransactionsService,
    @Inject(forwardRef(() => NetWorthService))
    private netWorthService: NetWorthService,
    private dataSource: DataSource,
    private exchangeRateService: ExchangeRateService,
  ) {}

  /**
   * The counterpart amount for a transfer child, in the TARGET account's
   * currency, plus the rate used.
   *
   * A split's amounts are denominated in the parent account's currency. The
   * counterpart used to be created at exactly `-split.amount` with
   * `exchangeRate: 1` while being labelled with the target account's currency,
   * so a 40 USD transfer child into a EUR account credited 40 EUR and recorded
   * the pair as if the currencies were at par. That is the transfer-split half of
   * audit P5-002, and it is the same silent 1:1 as the rest of that finding.
   *
   * Refuses rather than posting at par when the pair has no determinable rate.
   *
   * `suppliedTargetAmount` is the split's `transferTargetAmount`: what the
   * user says arrived, unsigned, in the target currency. Across currencies it
   * wins over the market rate and its implied rate is stored, exactly as a
   * plain transfer's `toAmount` does (`TransactionTransferService.resolveTransferFx`);
   * between two accounts in one currency it must equal the split amount.
   *
   * Each side is in its own currency and rounds at that currency's money
   * precision (`places`, loaded once by the caller): a stated received amount
   * is refused when it carries more places than the target currency does, and
   * is otherwise stored as given (INV-SPLITFX-001); a converted one rounds at
   * the target's precision, so a CAD line into a BTC wallet keeps its eighth
   * place (INV-MONEY-001).
   */
  private async resolveSplitTransferAmount(
    amount: number,
    sourceCurrencyCode: string,
    targetCurrencyCode: string,
    transactionDate: string,
    suppliedTargetAmount: number | undefined,
    places: ReadonlyMap<string, number>,
  ): Promise<{ amount: number; exchangeRate: number }> {
    const stated = statedSplitTransferCounterpart(
      amount,
      sourceCurrencyCode,
      targetCurrencyCode,
      suppliedTargetAmount,
      places,
    );
    if (stated) return stated;
    const targetDecimals = moneyDecimalsForCode(places, targetCurrencyCode);

    const rate = await resolveFxRateOrNull(
      this.exchangeRateService,
      sourceCurrencyCode,
      targetCurrencyCode,
      transactionDate || null,
    );
    if (rate === null) {
      throw new BadRequestException(
        tr(
          "errors.transactions.transferRateUnavailable",
          `Could not determine an exchange rate for ${sourceCurrencyCode} -> ${targetCurrencyCode}. Supply an exchangeRate or a destination amount so the transfer posts correctly.`,
          { from: sourceCurrencyCode, to: targetCurrencyCode },
        ),
      );
    }

    const exchangeRate = rate;
    return {
      amount: applyFxConversion(-amount, exchangeRate, null, {
        toDecimals: targetDecimals,
      }).amount,
      exchangeRate,
    };
  }

  /**
   * Resolve -- and thereby store -- the market rate for every cross-currency
   * transfer child BEFORE the caller opens its write transaction.
   *
   * A missing rate makes `getRateForDate` fetch a provider window over HTTP
   * and persist it. Done lazily inside `createSplits`, that happened while
   * holding the locked parent row, keeping the lock and the transaction's
   * connection open for the provider's latency and serializing every
   * concurrent writer of that split set. After this warm-up the
   * in-transaction resolution is a plain database read.
   *
   * Best-effort by design: failures are swallowed because the transactional
   * resolver remains authoritative -- it re-resolves and refuses with the
   * proper error when the pair is genuinely unresolvable.
   */
  async prewarmSplitTransferRates(
    userId: string,
    splits: Pick<
      CreateTransactionSplitDto,
      "transferAccountId" | "transferTargetAmount"
    >[],
    sourceAccountId: string,
    transactionDate: string | Date | null | undefined,
  ): Promise<void> {
    // A line that states what arrived converts at its own implied rate and
    // needs no market rate.
    const transferSplits = splits.filter(
      (s) =>
        s.transferAccountId &&
        (s.transferTargetAmount === undefined ||
          s.transferTargetAmount === null),
    );
    if (transferSplits.length === 0) return;
    const dateStr = !transactionDate
      ? null
      : typeof transactionDate === "string"
        ? transactionDate.substring(0, 10)
        : transactionDate.toISOString().substring(0, 10);
    try {
      const source = await this.accountsService.findOne(
        userId,
        sourceAccountId,
      );
      for (const split of transferSplits) {
        const target = await this.accountsService.findOne(
          userId,
          split.transferAccountId!,
        );
        if (target.currencyCode === source.currencyCode) continue;
        await resolveFxRateOrNull(
          this.exchangeRateService,
          source.currencyCode,
          target.currencyCode,
          dateStr,
        );
      }
    } catch {
      // Ownership and rate errors surface from the transactional path.
    }
  }

  /**
   * Refuse a split set that cannot be written: too few lines, lines that do
   * not sum to the parent, a line with more places than the parent's currency
   * carries, a received amount off a transfer line, an inconsistent investment
   * payload.
   *
   * `currency` is the parent account's (code and `decimal_places`, from
   * `loadCurrencyPlaces` inside the caller's write transaction): every line is
   * in it, so every line is held to its money precision and the sum is
   * compared at it (INV-MONEY-001). Without it the fiat four is assumed and no
   * line is refused for its places; every caller that writes the set passes it.
   *
   * `replacesStoredLines` is set by an edit that rebuilds a parent's existing
   * lines: an investment line there that states neither its charges nor a
   * commission keeps the row it replaces (spec 7.2), which only
   * `createEmbeddedForSplit` knows, so its amount is left to that check. A
   * new set (a create, a rule, a preview of a create) has no such row, and
   * the line's charges are zero.
   */
  validateSplits(
    splits: CreateTransactionSplitDto[],
    transactionAmount: number,
    currency?: AmountPrecisionCurrency,
    options: { readonly replacesStoredLines?: boolean } = {},
  ): void {
    const decimals = moneyDecimalsFor(currency?.decimalPlaces);
    if (currency) {
      for (const [index, split] of splits.entries()) {
        assertAmountPrecision(
          split.amount,
          currency,
          `splits[${index}].amount`,
        );
      }
    }
    validateSplitAmountSum(splits, transactionAmount, {
      allowSinglePassthrough: true,
      isPassthrough: (s) => {
        const split = s as CreateTransactionSplitDto;
        return Boolean(split.transferAccountId || split.investment);
      },
      decimals,
    });

    for (const split of splits) {
      const kind = inferSplitKind(split);
      assertTargetAmountOnTransfer(split);
      if (kind !== SplitKind.INVESTMENT) continue;

      const inv = split.investment;
      if (!inv) {
        throw new BadRequestException(
          tr(
            "errors.transactions.investmentSplitRequiresPayload",
            "Investment split requires an investment payload",
          ),
        );
      }
      assertActionAllowedInSplit(inv.action);
      if (split.categoryId || split.transferAccountId) {
        throw new BadRequestException(
          tr(
            "errors.transactions.investmentSplitCannotSetCategoryOrTransfer",
            "Investment splits cannot also set categoryId or transferAccountId",
          ),
        );
      }

      // A line that states its fees and taxes is charged their sum; the
      // legacy `commission` otherwise (spec 7.2). A cash distribution's
      // amount is its gross less them (INV-CHARGE-002).
      const cashImpactInSecurity = computeInvestmentCashImpact(
        inv.action,
        Number(inv.quantity ?? 0),
        Number(inv.price ?? 0),
        investmentSplitLineCharges(inv),
      );
      // Only an internal-consistency check on the payload, and only when the
      // payload states a rate. It used to default to 1 and demand that the
      // split's cash amount equal the UNCONVERTED cash impact -- so for a USD
      // security in a CAD account it required the wrong number and rejected the
      // right one, while `createEmbeddedForSplit` went on to store the investment
      // row at the properly resolved rate. The two halves of one split then
      // disagreed by the whole FX spread. The authoritative check lives where the
      // rate is resolved (`createEmbeddedForSplit`), against the rate actually
      // stored.
      if (inv.exchangeRate === undefined || inv.exchangeRate === null) continue;
      // Nor, on an edit, when the line states neither its charges nor a
      // commission: it keeps the replaced row's (`replacesStoredLines`).
      if (
        options.replacesStoredLines === true &&
        (inv.charges === undefined || inv.charges === null) &&
        (inv.commission === undefined || inv.commission === null)
      ) {
        continue;
      }
      const exchangeRate = Number(inv.exchangeRate);
      const expectedAmount = cashImpactInSecurity * exchangeRate;

      const expectedRounded = roundMoney(expectedAmount, decimals);
      const actualRounded = roundMoney(Number(split.amount), decimals);

      if (expectedRounded !== actualRounded) {
        throw new BadRequestException(
          tr(
            "errors.transactions.investmentSplitAmountMismatch",
            `Investment split amount (${split.amount}) does not match the cash impact ` +
              `of ${inv.action} ${inv.quantity ?? 0} @ ${inv.price ?? 0} ` +
              `(expected ${expectedAmount.toFixed(decimals)})`,
            {
              amount: split.amount,
              action: inv.action,
              quantity: inv.quantity ?? 0,
              price: inv.price ?? 0,
              expected: expectedAmount.toFixed(decimals),
            },
          ),
        );
      }
    }
  }

  /**
   * `validateSplits` for a set in `currencyCode`, reading that currency's
   * places itself: for a preview that writes nothing (the AI and MCP tool
   * preparation), so its refusals are the commit's.
   */
  async validateSplitsInCurrency(
    splits: CreateTransactionSplitDto[],
    transactionAmount: number,
    currencyCode: string,
  ): Promise<void> {
    const places = await withScopedDb(this.dataSource, (m) =>
      loadCurrencyPlacesForRead(m, [currencyCode]),
    );
    this.validateSplits(
      splits,
      transactionAmount,
      precisionCurrencyFor(places, currencyCode),
    );
  }

  /**
   * Create the split rows (and their transfer counterparts / embedded
   * investment rows). Runs in its own transaction when called standalone;
   * called from inside a caller's `withScopedDb` (transaction create/update,
   * updateSplits) it joins that transaction via re-entrancy.
   */
  async createSplits(
    transactionId: string,
    splits: CreateTransactionSplitDto[],
    userId?: string,
    sourceAccountId?: string,
    transactionDate?: Date,
    parentPayeeName?: string | null,
    parentPayeeId?: string | null,
    /**
     * The parent's status. A VOID parent describes something that did not
     * happen, so its transfer counterpart must be VOID too and must move no
     * balance -- this used to be unknown here, so a void split still credited
     * the target account and left an ACTIVE counterpart leg behind it.
     */
    options?: {
      parentStatus?: TransactionStatus;
      /**
       * The embedded investment rows this parent had before an edit rebuilt
       * them (`readEmbeddedSeriesCarry`): a recreated row that names no bond
       * series keeps its predecessor's (INV-BOND-007).
       */
      carriedSeries?: readonly EmbeddedSeriesCarry[];
      /**
       * Collects the securities of the embedded investment rows this created,
       * for the caller's bond price recompute after the commit (INV-BOND-005).
       */
      touchedSecurityIds?: Set<string>;
      /** The replaced split's transfer legs, whose dates the new ones keep. */
      legDates?: readonly SplitLegDate[];
    },
    /**
     * Every account this touched besides the parent's, so the caller can
     * invalidate their balance-derived state after commit. A transfer child
     * creates a counterpart in an account the parent never named, and an
     * investment child moves the brokerage account -- both went stale in
     * net worth because only the parent account was invalidated (recheck
     * RR5-002). Populated, never triggered from in here: the recalculation must
     * wait for the caller's commit.
     */
    affectedAccountIds?: Set<string>,
  ): Promise<TransactionSplit[]> {
    return withScopedDb(this.dataSource, (m) =>
      this.createSplitsInternal(
        m,
        transactionId,
        splits,
        userId,
        sourceAccountId,
        transactionDate,
        parentPayeeName,
        parentPayeeId,
        options,
        affectedAccountIds,
      ),
    );
  }

  /**
   * A closed account takes no counterpart that moves money, whatever the
   * parent's date: a past date is refused by `updateBalance`, a future one
   * skipped it and reached the account later through the due-balance cron.
   * A VOID parent's counterpart moves nothing and is left as it was. Same
   * refusal as `TransactionsService.assertAccountOpen`.
   */
  private assertTransferTargetOpen(
    account: { isClosed?: boolean },
    parentStatus: TransactionStatus | undefined,
  ): void {
    if (account.isClosed && parentStatus !== TransactionStatus.VOID) {
      throw new BadRequestException(
        tr(
          "errors.accounts.modifyBalanceClosed",
          "Cannot modify balance of a closed account",
        ),
      );
    }
  }

  private async createSplitsInternal(
    m: EntityManager,
    transactionId: string,
    splits: CreateTransactionSplitDto[],
    userId?: string,
    sourceAccountId?: string,
    transactionDate?: Date,
    parentPayeeName?: string | null,
    parentPayeeId?: string | null,
    options?: {
      parentStatus?: TransactionStatus;
      carriedSeries?: readonly EmbeddedSeriesCarry[];
      touchedSecurityIds?: Set<string>;
      legDates?: readonly SplitLegDate[];
    },
    affectedAccountIds?: Set<string>,
  ): Promise<TransactionSplit[]> {
    if (userId) {
      // Every line's category is the person's and fits the line: a category
      // line takes only Income or Expense, a transfer line any type
      // (INV-CATEGORY-001). Refused before the first line is written.
      await fitCategories(
        m,
        userId,
        splits.map((split) => ({
          categoryId: split.categoryId,
          holder: holderOfSplitLine(split),
        })),
      );
    }

    const hasInvestment = splits.some(
      (s) => inferSplitKind(s) === SplitKind.INVESTMENT,
    );
    // One for each investment line, in line order.
    let lineBrokerageIds: string[] = [];
    let parentDateStr = "";

    if (hasInvestment) {
      if (!userId || !sourceAccountId) {
        throw new BadRequestException(
          tr(
            "errors.transactions.investmentSplitRequiresSourceAccount",
            "Investment splits require a known source account",
          ),
        );
      }
      const sourceAccount = await this.accountsService.findOne(
        userId,
        sourceAccountId,
      );
      // Which brokerage each line trades in, refused before the first line is
      // written. Their holdings locks are taken together, in one order: two
      // splits naming the same two brokerages the other way round would
      // otherwise each hold the lock the other wants next (40P01).
      lineBrokerageIds = await resolveLineBrokerages(
        m,
        userId,
        sourceAccount,
        splits
          .filter((s) => inferSplitKind(s) === SplitKind.INVESTMENT)
          .map((s) => s.investment?.brokerageAccountId),
        {
          historyAccountIds: new Set(
            (options?.carriedSeries ?? []).flatMap((row) =>
              row.accountId ? [row.accountId] : [],
            ),
          ),
        },
      );
      await lockHoldingScope(m, lineBrokerageIds);
      parentDateStr = transactionDate
        ? transactionDate.toISOString().substring(0, 10)
        : "";
    }

    // Saved rows are placed back at their original input position so callers
    // that pair splits[i] with the result (e.g. split-level tag assignment) stay
    // aligned regardless of the batched/looped save ordering below.
    const savedSplits: TransactionSplit[] = new Array(splits.length);
    const keptLegDates = carrySplitLegDates(options?.legDates ?? [], splits);

    // Plain category splits (and transfers without userId/sourceAccountId
    // context, e.g. import flows) are batch-saved together. Each bucket keeps
    // the split's original index.
    const regularSplits: { split: CreateTransactionSplitDto; index: number }[] =
      [];
    const transferSplits: {
      split: CreateTransactionSplitDto;
      index: number;
    }[] = [];
    const investmentSplits: {
      split: CreateTransactionSplitDto;
      index: number;
    }[] = [];
    splits.forEach((split, index) => {
      const k = inferSplitKind(split);
      if (k === SplitKind.INVESTMENT) {
        investmentSplits.push({ split, index });
      } else if (
        k === SplitKind.TRANSFER &&
        split.transferAccountId &&
        userId &&
        sourceAccountId
      ) {
        transferSplits.push({ split, index });
      } else {
        regularSplits.push({ split, index });
      }
    });

    if (regularSplits.length > 0) {
      const regularEntities = regularSplits.map(({ split }) => {
        const kind = split.transferAccountId
          ? SplitKind.TRANSFER
          : SplitKind.CATEGORY;
        return m.create(TransactionSplit, {
          transactionId,
          kind,
          categoryId: split.categoryId || null,
          transferAccountId: split.transferAccountId || null,
          amount: split.amount,
          memo: split.memo || null,
        });
      });
      const batchSaved = await m.save(regularEntities);
      batchSaved.forEach((saved, j) => {
        savedSplits[regularSplits[j].index] = saved;
      });
    }

    // Each currency's places are read once for the whole set, as the lines
    // name them (`withCurrencyPlaces`).
    let places: ReadonlyMap<string, number> = new Map();
    for (const { split, index } of transferSplits) {
      // A transfer line carries a category, and the row it links holds the
      // same one (INV-CATEGORY-002).
      const lineCategoryId = split.categoryId || null;
      const splitEntity = m.create(TransactionSplit, {
        transactionId,
        kind: SplitKind.TRANSFER,
        categoryId: lineCategoryId,
        transferAccountId: split.transferAccountId,
        amount: split.amount,
        memo: split.memo || null,
      });

      const targetAccount = await this.accountsService.findOne(
        userId!,
        split.transferAccountId!,
      );
      this.assertTransferTargetOpen(targetAccount, options?.parentStatus);
      const savedSplit = await m.save(splitEntity);

      const sourceAccount = await this.accountsService.findOne(
        userId!,
        sourceAccountId!,
      );

      // Persist the transfer counterpart's date as a plain yyyy-MM-dd string,
      // not the Date object. The Date arrives as UTC midnight
      // (new Date("2024-01-05")), so saving it directly lets node-postgres
      // serialize it in the server's local time and Postgres truncates it to
      // the previous calendar day west of UTC -- shifting every split transfer
      // (e.g. loan payments) a day earlier than its parent. The ISO date part
      // recovers the intended day and matches the parent transaction.
      const dateStr = transactionDate
        ? transactionDate.toISOString().substring(0, 10)
        : "";

      // The counterpart is denominated in the TARGET account's currency, so a
      // split amount in the parent's currency has to be converted rather than
      // copied across with `exchangeRate: 1` (audit P5-002, transfer-split half).
      places = await withCurrencyPlaces(m, places, [
        sourceAccount.currencyCode,
        targetAccount.currencyCode,
      ]);
      const counterpart = await this.resolveSplitTransferAmount(
        split.amount,
        sourceAccount.currencyCode,
        targetAccount.currencyCode,
        dateStr,
        split.transferTargetAmount,
        places,
      );

      const legDate = keptLegDates.get(index) ?? dateStr;

      // A VOID parent's counterpart is VOID: the two rows describe one movement
      // of money, and every balance and report predicate excludes a VOID row, so
      // an active counterpart under a void parent is money from nowhere.
      const parentIsVoid = options?.parentStatus === TransactionStatus.VOID;

      const linkedTransaction = m.create(Transaction, {
        userId,
        accountId: split.transferAccountId,
        transactionDate: (legDate || null) as any,
        amount: counterpart.amount,
        currencyCode: targetAccount.currencyCode,
        exchangeRate: counterpart.exchangeRate,
        description: split.memo || null,
        isTransfer: true,
        categoryId: lineCategoryId,
        status: options?.parentStatus,
        payeeId: parentPayeeId || null,
        // A blank payee is persisted blank (issue #1214): the display resolves
        // "Transfer from <source>" from the linked parent's account at read
        // time, so it follows renames and the reader's language.
        payeeName: parentPayeeName || null,
      });

      const savedLinkedTransaction = await m.save(linkedTransaction);
      affectedAccountIds?.add(split.transferAccountId!);

      await m.update(TransactionSplit, savedSplit.id, {
        linkedTransactionId: savedLinkedTransaction.id,
      });

      await m.update(Transaction, savedLinkedTransaction.id, {
        linkedTransactionId: transactionId,
      });

      if (parentIsVoid) {
        // Recorded, not applied.
      } else if (legDate && isTransactionInFuture(legDate)) {
        // The transfer counterpart is created under `userId` above, so its
        // account is the caller's -- scope the balance-write lock to that owner.
        // Checked open under that lock, as updateBalance checks it on a
        // past-dated line: assertTransferTargetOpen read the account before
        // it (INV-BALANCE-001).
        await this.accountsService.recalculateCurrentBalance(
          userId!,
          split.transferAccountId!,
          { openOnly: true },
        );
      } else {
        await this.accountsService.updateBalance(
          split.transferAccountId!,
          counterpart.amount,
        );
      }

      savedSplit.linkedTransactionId = savedLinkedTransaction.id;
      savedSplits[index] = savedSplit;
    }

    // Each recreated row's predecessor: its bond series and charge lines.
    const carry = matchCarriedRows(
      options?.carriedSeries ?? [],
      investmentSplits.map(({ split }, position) => ({
        accountId: lineBrokerageIds[position],
        securityId: split.investment!.securityId,
        action: split.investment!.action,
        quantity: split.investment!.quantity,
        price: split.investment!.price,
        transactionDate: parentDateStr,
      })),
    );
    for (const [position, { split, index }] of investmentSplits.entries()) {
      const splitEntity = m.create(TransactionSplit, {
        transactionId,
        kind: SplitKind.INVESTMENT,
        categoryId: null,
        transferAccountId: null,
        amount: split.amount,
        memo: split.memo || null,
      });
      const savedSplit = await m.save(splitEntity);

      const embedded =
        await this.investmentTransactionsService.createEmbeddedForSplit(
          m,
          userId!,
          parentDateStr,
          savedSplit.id,
          lineBrokerageIds[position],
          sourceAccountId!,
          split.investment!,
          // Checked against the resolved rate there: this amount and the
          // investment row have to describe the same money.
          Number(split.amount),
          // A VOID parent's embedded investment row is created VOID (no
          // holdings), for the same reason its transfer counterparts are.
          options?.parentStatus,
          carry.series[position],
          carry.charges[position],
          carry.priceCurrencies[position],
        );
      if (embedded?.securityId) {
        options?.touchedSecurityIds?.add(embedded.securityId);
      }

      savedSplits[index] = savedSplit;
    }

    if (userId) {
      for (const brokerageAccountId of new Set(lineBrokerageIds)) {
        if (affectedAccountIds) {
          // Collected for the caller to invalidate after commit; see the param doc.
          affectedAccountIds.add(brokerageAccountId);
        } else {
          // No collector supplied (a caller that owns no post-commit hook): keep
          // the original best-effort trigger rather than dropping the invalidation.
          this.netWorthService.triggerDebouncedRecalc(
            brokerageAccountId,
            userId,
          );
        }
      }
    }

    return savedSplits;
  }

  /**
   * Recategorize the category-kind lines of a set of split parents in one
   * statement, returning what each changed line held before the write so the
   * caller can record an undoable snapshot.
   *
   * Invariants owned here (docs/specs/split-bulk-update.md):
   * - I2: only `kind = 'category'` rows are written; transfer and investment
   *   lines are never touched.
   * - I3: the pre-read joins back to `transactions` on `user_id`; the UPDATE
   *   then writes only ids that pre-read proved (join is defense-in-depth).
   * - I6: the parent rows are locked first (`lockTransactionRows`), the same
   *   lock `updateSplits`/`addSplit` take, so split-set writers serialize.
   *
   * A category ID array is the descendant-expanded category filter set.
   * A report selection supplies the exact split IDs from the register query;
   * `undefined` means all category-kind lines. Joins the caller's ambient
   * transaction when called from inside one (bulk update).
   */
  async bulkRecategorizeCategorySplits(
    userId: string,
    parentIds: string[],
    newCategoryId: string | null,
    restriction?: string[] | { splitIds: string[] },
  ): Promise<
    {
      splitId: string;
      transactionId: string;
      previousCategoryId: string | null;
    }[]
  > {
    if (parentIds.length === 0) return [];
    const ids = Array.isArray(restriction)
      ? restriction
      : restriction?.splitIds;
    if (ids?.length === 0) return [];

    return withScopedDb(this.dataSource, async (m) => {
      // Only category lines are written here, and a category line takes only
      // Income or Expense (INV-CATEGORY-001): a Transfer category is refused,
      // and bulk update skips every split parent before it comes here with
      // one. Before the row locks, as the shared owner lock goes.
      await fitCategory(m, userId, newCategoryId, "category");
      // Parents only, never the full eligible set: locking a parent together
      // with its own counterpart leg is refused by lockTransactionRows.
      await lockTransactionRows(m, parentIds, userId);

      const params: unknown[] = [userId, parentIds];
      let restrictClause = "";
      if (ids !== undefined) {
        params.push(ids);
        restrictClause = Array.isArray(restriction)
          ? " AND s.category_id = ANY($3)"
          : " AND s.id = ANY($3)";
      }

      const rows: {
        id: string;
        transaction_id: string;
        category_id: string | null;
      }[] = await m.query(
        `SELECT s.id, s.transaction_id, s.category_id
           FROM transaction_splits s
           JOIN transactions t ON t.id = s.transaction_id
          WHERE t.user_id = $1
            AND s.transaction_id = ANY($2)
            AND s.kind = 'category'${restrictClause}
          ORDER BY s.id
            FOR UPDATE OF s`,
        params,
      );

      if (rows.length === 0) return [];

      await m.query(
        `UPDATE transaction_splits SET category_id = $1 WHERE id = ANY($2)`,
        [newCategoryId, rows.map((r) => r.id)],
      );

      return rows.map((r) => ({
        splitId: r.id,
        transactionId: r.transaction_id,
        previousCategoryId: r.category_id,
      }));
    });
  }

  /**
   * Reverse a split transaction's side effects (embedded investment holdings,
   * transfer counterpart rows and their balance impact) ahead of deleting or
   * rebuilding its splits. Joins the caller's ambient transaction; every call
   * site runs inside one (transaction update/remove, updateSplits).
   */
  /**
   * Apply a split parent's inclusion status to every transfer counterpart its
   * children created, moving each counterpart's balance exactly once.
   *
   * A split parent and the counterparts created from its transfer children are
   * one economic event. `parentStatus` reaches the counterpart when children are
   * created or rebuilt, but a status-only edit does not rebuild them -- so
   * voiding a mixed category/transfer split restored the source balance and left
   * the target holding the transferred amount, with an ACTIVE counterpart row
   * under a VOID parent (review finding FR-002).
   *
   * Runs inside the caller's transaction so the parent's own status change and
   * every counterpart's move commit together.
   */
  /**
   * Take the holdings advisory lock for every brokerage account an embedded
   * investment row of these split parents sits in.
   *
   * A path that writes a split parent calls this as the first statement of its
   * transaction, before it row-locks the parent and before the parent's balance
   * write row-locks `accounts`. The embedded rows' rebuild takes the advisory
   * lock afterwards, and `InvestmentTransactionsService.update()` reaches the
   * same parent the other way round -- advisory lock first, then that parent's
   * `FOR UPDATE` -- so an advisory lock taken after either row lock is a
   * deadlock for both (`common/db/locks.ts`, 40P01).
   *
   * The read inside it is unlocked, so it may precede the advisory lock, and
   * `pg_advisory_xact_lock` is re-entrant, so a path that cannot know in advance
   * whether the row is a split parent calls this unconditionally: a row with no
   * embedded investment legs locks nothing.
   *
   * `incoming` is the split set about to be written and the account it is
   * written on: the brokerages its lines name are locked in the same sorted
   * call. A split's lines may trade in several, so a lock taken for each line
   * later could meet another split taking the same ones in another order, or a
   * trade that holds one and waits for the paying account's row. Nothing is
   * refused here; `createSplits` judges the accounts.
   */
  async lockEmbeddedInvestmentScopes(
    m: EntityManager,
    userId: string,
    parentTransactionIds: readonly string[],
    incoming?: {
      readonly accountId: string;
      readonly splits: readonly CreateTransactionSplitDto[];
    },
  ): Promise<void> {
    const lines = (incoming?.splits ?? []).flatMap((split) =>
      split.investment ? [split.investment] : [],
    );
    const named = lines.flatMap((line) =>
      line.brokerageAccountId ? [line.brokerageAccountId.toLowerCase()] : [],
    );
    if (incoming && named.length < lines.length) {
      const parent = await m.getRepository(Account).findOne({
        where: { id: incoming.accountId, userId },
      });
      const linked = parent ? linkedBrokerageOf(parent) : null;
      if (linked) named.push(linked);
    }
    await this.investmentTransactionsService.lockEmbeddedHoldingScopes(
      m,
      userId,
      parentTransactionIds,
      named,
    );
  }

  async applyParentStatusToTransferCounterparts(
    m: EntityManager,
    transactionId: string,
    userId: string,
    newStatus: TransactionStatus,
    /**
     * Collects the securities whose lots a crossing of the VOID boundary moved,
     * for the caller's bond price recompute after the commit (INV-BOND-005).
     */
    touchedSecurityIds?: Set<string>,
  ): Promise<Set<string>> {
    const splits = await m.getRepository(TransactionSplit).find({
      where: { transactionId },
      select: ["id", "transferAccountId", "linkedTransactionId"],
    });
    const counterpartIds = splits
      .filter((split) => split.transferAccountId)
      .map((split) => split.linkedTransactionId)
      .filter((id): id is string => id !== null);

    // Returned so the caller can invalidate the balance-derived state of every
    // account this touched. Returning `void` left the caller invalidating only the
    // accounts it already knew about -- the parent's -- so a target account came
    // out with a corrected live balance beside a stale net-worth snapshot, and it
    // stayed stale until something unrelated wrote to that account (recheck
    // RR4-003). The recalculation is deliberately NOT dispatched from in here: this
    // runs inside the caller's transaction, and a rollback must not leave a
    // recompute queued for state that was never committed.
    const affectedAccountIds = new Set<string>();

    // Embedded investment rows are the parent's event too: their holdings
    // effect follows the parent across the VOID boundary exactly as a transfer
    // counterpart's balance does. Same transaction, same rollback.
    const embeddedAffected =
      await this.investmentTransactionsService.applyParentStatusToEmbeddedRows(
        m,
        userId,
        transactionId,
        newStatus,
        touchedSecurityIds,
      );
    for (const accountId of embeddedAffected) {
      affectedAccountIds.add(accountId);
    }

    if (counterpartIds.length === 0) return affectedAccountIds;

    // The status the transition is decided from and the amount the balance
    // moves by are read under the row lock, like every other delta in this
    // codebase (P4-003/FV4-002): an unlocked relation read raced a concurrent
    // leg edit, so propagation subtracted an amount the edit had already
    // replaced and the stored balance drifted from the recomputable one. A
    // counterpart that does not lock is not this user's row and is skipped --
    // inclusion there is per ledger.
    const lockedCounterparts = await lockTransactionRows(
      m,
      counterpartIds,
      userId,
    );

    for (const counterpart of lockedCounterparts.values()) {
      const wasVoid = counterpart.status === TransactionStatus.VOID;
      const isVoid = newStatus === TransactionStatus.VOID;
      if (wasVoid === isVoid) continue;

      // Only VOID-ness is shared (INV-TRANSFER-001): leaving VOID returns the
      // counterpart to UNRECONCILED, never the parent's new status -- CLEARED
      // and RECONCILED are per-ledger, matching applyVoidTransitionToMirrorLeg.
      await m.update(
        Transaction,
        counterpart.id,
        isVoid
          ? { status: TransactionStatus.VOID }
          : { status: TransactionStatus.UNRECONCILED, reconciledDate: null },
      );
      affectedAccountIds.add(counterpart.accountId);

      if (isTransactionInFuture(counterpart.transactionDate)) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          counterpart.accountId,
        );
      } else {
        await this.accountsService.updateBalance(
          counterpart.accountId,
          isVoid ? -counterpart.amount : counterpart.amount,
        );
      }
    }

    return affectedAccountIds;
  }

  /**
   * Move a split's transfer legs to the date the split was moved to, for an
   * edit that does not resend its lines (`createSplits` dates the legs of one
   * that does). Returns their accounts, whose derived state the caller
   * invalidates after the commit.
   */
  async moveTransferLegs(
    m: EntityManager,
    transactionId: string,
    userId: string,
    transactionDate: string,
  ): Promise<Set<string>> {
    const lines = await m.getRepository(TransactionSplit).find({
      where: { transactionId },
      select: ["id", "transferAccountId", "linkedTransactionId"],
    });
    const legIds = lines
      .filter((line) => line.transferAccountId)
      .map((line) => line.linkedTransactionId)
      .filter((id): id is string => id !== null);
    if (legIds.length === 0) return new Set();
    const locked = await lockTransactionRows(m, legIds, userId);
    const legs = [...locked.values()].filter(
      (leg) => leg.transactionDate !== transactionDate,
    );
    await assertReconciledRowsMutable(m, userId, legs);
    for (const leg of legs) {
      await m.update(Transaction, leg.id, { transactionDate });
    }
    // Sorted: the lock order of every account-balance writer.
    const accountIds = [...new Set(legs.map((leg) => leg.accountId))].sort();
    for (const accountId of accountIds) {
      const { anyFuture } = transferDateMove(
        legs.filter((leg) => leg.accountId === accountId),
        transactionDate,
      );
      if (anyFuture) {
        await this.accountsService.recalculateCurrentBalance(userId, accountId);
      } else {
        // The balance is unchanged; its monthly snapshots are not.
        await this.accountsService.touchAccount(userId, accountId);
      }
    }
    return new Set(accountIds);
  }

  /**
   * Returns every account whose balance this reversed, besides the parent's, so
   * the caller can invalidate their derived state after commit -- a transfer
   * child's counterpart account and an investment child's brokerage account both
   * went stale in net worth because only the parent account was invalidated
   * (recheck RR5-002).
   */
  async deleteSplitSideEffects(
    transactionId: string,
    userId: string,
    bond?: {
      /** Collects the securities of the removed embedded rows (INV-BOND-005). */
      touchedSecurityIds?: Set<string>;
      /**
       * The caller recreates the embedded rows and verifies once at the end
       * (a split replacement): it is tracked here, before the first removal.
       */
      bondGuard?: BondWriteGuard;
      /**
       * The caller has more to write that can cover a sale these rows leave
       * short (a replacement's successors, a batch's other splits): the
       * position of each removed row that added shares is collected here, and
       * the caller runs `assertRemovedLinesCovered` once it is done. Without
       * it the check runs here, after the last removal.
       */
      removedPositions?: RemovedPosition[];
    },
  ): Promise<Set<string>> {
    return withScopedDb(this.dataSource, async (m) => {
      const affectedAccountIds = new Set<string>();
      const splits = await m.getRepository(TransactionSplit).find({
        where: { transactionId },
        relations: ["linkedTransaction", "investmentTransaction"],
      });

      // The transfer legs first, before anything is written: locked, re-read
      // and conditionally deleted below, exactly like the single-leg path. An
      // unlocked `find` followed by `remove(entity)` reversed whatever amount
      // the snapshot happened to hold and reversed it whether or not this call
      // was the one that removed the row -- a split replacement racing a
      // counterpart edit, or racing another replacement, each moved the target
      // account's balance once for one deleted row (audit FV4-002).
      //
      // Each leg is a row in another account that this deletes, so it answers
      // the strict reconciled lock its parent answered (issue #2039): a
      // replacement, an edit with splits, a delete or a conversion of the
      // parent no longer takes a reconciled counterpart with it.
      const linkedTxIds = splits
        .filter((s) => s.linkedTransactionId && s.transferAccountId)
        .map((s) => s.linkedTransactionId!);
      const linked =
        linkedTxIds.length > 0
          ? await lockTransactionRows(m, linkedTxIds, userId)
          : new Map<string, LockedTransactionRow>();
      await assertReconciledRowsMutable(m, userId, [...linked.values()]);

      // One guard for every embedded row of the parent, verified after the last
      // one is gone: a parent holding both the BUY and the SELL it covers is not
      // refused because one was removed before the other (INV-BOND-007).
      const bondGuard = bond?.bondGuard ?? createBondWriteGuard(m, userId);
      // A caller that brings its own bond guard writes the successors itself
      // and holds closed accounts' shares over the whole replacement.
      const closedLedgers = bond?.bondGuard
        ? null
        : await beginClosedLedgerGuard(m, userId, { unlocked: true });
      await bondGuard.track(
        splits.map((s) => s.investmentTransaction?.securityId),
      );

      // Reverse investment splits' holdings effects before the split rows are
      // deleted.
      const removedPositions = bond?.removedPositions ?? [];
      for (const s of splits) {
        if (s.kind === SplitKind.INVESTMENT && s.investmentTransaction) {
          if (s.investmentTransaction.accountId) {
            affectedAccountIds.add(s.investmentTransaction.accountId);
          }
          await this.investmentTransactionsService.reverseAndRemoveEmbedded(
            m,
            userId,
            s.investmentTransaction,
            { touchedSecurityIds: bond?.touchedSecurityIds, bondGuard },
          );
          const position = positionLosingShares(s.investmentTransaction);
          if (position) removedPositions.push(position);
        }
      }
      if (!bond?.bondGuard) await bondGuard.verify();
      await closedLedgers?.verify();
      if (!bond?.removedPositions) {
        await this.assertRemovedLinesCovered(m, userId, removedPositions);
      }

      // Each locked leg's account is collected so the caller can invalidate its
      // net-worth state after commit -- the counterpart lives in an account the
      // parent never named (recheck RR5-002).
      for (const leg of linked.values()) {
        affectedAccountIds.add(leg.accountId);
        await removeLockedTransactionLeg(m, leg, userId, this.accountsService);
      }

      return affectedAccountIds;
    });
  }

  /**
   * Refuse a write that leaves a position it took shares from oversold: a
   * purchase line removed, moved to another brokerage, or deleted with its
   * split after its shares were sold, as deleting a standalone purchase is
   * refused. A replacement's successors check the positions they land in,
   * which are not the ones the old lines left. Runs after the write's last
   * change to a position, inside its transaction, so a refusal writes nothing.
   */
  async assertRemovedLinesCovered(
    m: EntityManager,
    userId: string,
    removed: readonly RemovedPosition[],
  ): Promise<void> {
    await this.investmentTransactionsService.assertPositionsNotOversold(
      m,
      userId,
      removed,
    );
  }

  /**
   * Find the split that owns a given transfer counterpart (the leg living in the
   * target account), or null if the transaction is not a split-transfer leg.
   * Used to mirror edits made on the counterpart back onto its split.
   */
  async getTransferSplitByLinkedTransaction(
    linkedTransactionId: string,
  ): Promise<TransactionSplit | null> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(TransactionSplit).findOne({
        where: { linkedTransactionId },
      }),
    );
  }

  async getSplits(transactionId: string): Promise<TransactionSplit[]> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(TransactionSplit).find({
        where: { transactionId },
        relations: ["category", "transferAccount", "investmentTransaction"],
        order: { createdAt: "ASC" },
      }),
    );
  }

  async updateSplits(
    transaction: Transaction,
    splits: CreateTransactionSplitDto[],
    userId: string,
  ): Promise<TransactionSplit[]> {
    // Provider rate lookups happen out here, never while holding the parent
    // lock below; see prewarmSplitTransferRates.
    await this.prewarmSplitTransferRates(
      userId,
      splits,
      transaction.accountId,
      transaction.transactionDate,
    );
    // Every transfer target and brokerage account this replace touched besides
    // the parent's, invalidated after the commit so a rollback leaves nothing
    // queued (recheck RR5-002).
    const affectedAccountIds = new Set<string>();
    // The securities of the embedded rows torn down and recreated, repriced by
    // the bond engine after the commit (INV-BOND-005, INV-CACHE-001).
    const touchedSecurityIds = new Set<string>();
    const newSplits = await withScopedDb(this.dataSource, async (m) => {
      // A category line's category, and an investment line's charge and
      // income categories, are read under the shared category-owner lock,
      // before any row lock (`common/db/locks.ts`). It precedes the holdings
      // lock below, where a standalone investment write takes it after
      // (spec 7.5). The two writes take it shared, so they do not wait on
      // each other for it; a category type change queued for it exclusive
      // between them can make a soft wait cycle, which PostgreSQL's deadlock
      // detector resolves by reordering that lock's wait queue after
      // `deadlock_timeout`: a stall of about a second rather than an error.
      if (splits.some(splitLineReadsCategory)) {
        await lockCategoryOwnerShared(m, userId);
      }
      // Advisory before row locks (`common/db/locks.ts`): the first lock of
      // the transaction but the category-owner one. A replacement tears the parent's existing
      // embedded investment rows down (`deleteSplitSideEffects` ->
      // `reverseAndRemoveEmbedded` -> the rebuild) and builds the new ones
      // (`createEmbeddedForSplit`), both under the holdings advisory lock, while
      // `InvestmentTransactionsService.update()` reaches the same parent the
      // other way round -- advisory lock first, then
      // `updateEmbeddedSplitParent`'s `lockTransactionRow` on that parent.
      // Taking the advisory lock after the parent's row lock below left the two
      // paths each holding the other's next lock (40P01).
      //
      // Unconditional: a parent with no embedded investment legs locks nothing,
      // and the helper's own `SELECT` is unlocked so it may precede the advisory
      // lock. The brokerages the incoming lines name are taken with them.
      await this.lockEmbeddedInvestmentScopes(m, userId, [transaction.id], {
        accountId: transaction.accountId,
        splits,
      });

      // Same parent lock as addSplit, so full replacement and incremental
      // addition serialize against each other, and validated against the
      // parent's committed amount rather than the caller's snapshot of it.
      const parent = await lockTransactionRow(m, transaction.id, userId);
      if (!parent) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${transaction.id} not found`,
            { id: transaction.id },
          ),
        );
      }
      // Strict reconciled lock: replacing a reconciled parent's split set
      // rewrites the row the statement was matched against.
      await assertReconciledRowsMutable(m, userId, [parent]);
      // An investment's cash leg is the trade's: a split line on it would
      // move money the trade never paid, or re-total the leg away from the
      // trade's total (INV-TRANSFER-001), so it is refused before any write.
      await assertNoInvestmentCashLeg(m, [parent.id]);

      // Every line is in the parent account's currency, held to its places.
      const places = await loadCurrencyPlaces(m, [transaction.currencyCode]);
      const currency = precisionCurrencyFor(places, transaction.currencyCode);
      this.validateSplits(splits, parent.amount, currency, {
        replacesStoredLines: true,
      });

      // Read before the embedded rows are torn down: the recreated rows keep
      // the bond series of the rows they replace.
      const carriedSeries = await readEmbeddedSeriesCarry(
        m,
        userId,
        transaction.id,
      );
      // Likewise before the counterparts go: a line that continues a recorded
      // one keeps what arrived rather than being re-converted.
      const replacement = await this.withRecordedReceivedAmounts(
        m,
        userId,
        parent,
        parent.accountId,
        splits,
        moneyDecimalsFor(currency.decimalPlaces),
      );

      // And whether a counterpart's amount is still the importer's estimate:
      // resending the lines is not a statement about it.
      const provisionalLegs = await readProvisionalSplitLegs(m, parent.id);
      // Nor about when the other account received them.
      const legDates = await readSplitLegDates(
        m,
        parent,
        parent.transactionDate,
      );

      // One guard for the whole replacement: the old embedded rows are removed
      // and their successors written before it verifies, so a replacement that
      // leaves the lots as they were is not refused half way, and one that
      // leaves a removal uncovered rolls everything back (INV-BOND-007).
      const bondGuard: BondWriteGuard = createBondWriteGuard(m, userId);
      const closedLedgers = await beginClosedLedgerGuard(m, userId);
      // The old transfer legs are recorded as deletions, then marked superseded
      // once their successors exist (a dropped line stays one).
      const legsBefore = await readSplitLegs(m, transaction.id);
      const removedPositions: RemovedPosition[] = [];
      for (const acc of await this.deleteSplitSideEffects(
        transaction.id,
        userId,
        { touchedSecurityIds, bondGuard, removedPositions },
      )) {
        affectedAccountIds.add(acc);
      }

      await m.delete(TransactionSplit, {
        transactionId: transaction.id,
      });

      // Every field the new splits are built from comes off the locked parent,
      // not off the caller's copy of it. The counterpart rows and embedded
      // investment rows *describe* the parent -- its account, its date, its payee
      // -- so a concurrent parent edit that committed after the caller read it
      // would otherwise be written into rows claiming the old values, with no
      // error and nothing to reconcile against (audit FV4-002).
      const created = await this.createSplits(
        parent.id,
        replacement,
        userId,
        parent.accountId,
        new Date(parent.transactionDate),
        parent.payeeName,
        parent.payeeId,
        // The parent's status reaches the recreated counterparts, exactly as it
        // does on the create and update paths in `TransactionsService`. This was
        // the third route into a VOID parent with ACTIVE counterparts (the
        // FR-002 family): replacing the split set of a voided transaction --
        // reachable from `PUT /transactions/:id/splits`, the AI action and the
        // MCP tool -- deleted the VOID legs and recreated them active, so the
        // target account was credited money the source still showed as not sent.
        //
        // The status is the LOCKED parent's: the caller's copy was read before
        // this transaction, and a VOID that committed in between would recreate
        // the counterparts active against a VOID parent (A26-M09).
        {
          parentStatus: parent.status as TransactionStatus,
          carriedSeries,
          touchedSecurityIds,
          legDates,
        },
        affectedAccountIds,
      );

      await carryProvisionalSplitLegs(m, parent.id, provisionalLegs);
      await supersedeReplacedSplitLegs(m, userId, legsBefore, parent.id);
      await bondGuard.verify();
      await closedLedgers.verify();
      await this.assertRemovedLinesCovered(m, userId, removedPositions);

      await m.update(Transaction, transaction.id, {
        isSplit: true,
        categoryId: null,
      });

      return created;
    });

    // After the commit, so a rollback leaves nothing queued: every transfer
    // target and brokerage account this replace touched had its net-worth state
    // invalidated (recheck RR5-002), not only the parent account the caller knows.
    this.invalidateNetWorth(affectedAccountIds, userId);
    await this.recomputeBondPricesAfterWrite(userId, touchedSecurityIds);
    return newSplits;
  }

  /**
   * `splits` with each continuing cross-currency transfer line's recorded
   * received amount filled in where the caller sent none
   * (`carryRecordedReceivedAmounts`). Reads the parent's current lines and
   * their counterparts, so it runs inside the replacement's transaction,
   * before those counterparts are deleted.
   */
  async withRecordedReceivedAmounts(
    m: EntityManager,
    userId: string,
    parent: { id: string; accountId: string },
    nextAccountId: string,
    splits: CreateTransactionSplitDto[],
    /** The parent currency's money precision, which line amounts are compared at. */
    sourceDecimals: number,
  ): Promise<CreateTransactionSplitDto[]> {
    const wantsCarry = splits.some(
      (split) =>
        split.transferAccountId &&
        (split.transferTargetAmount === undefined ||
          split.transferTargetAmount === null),
    );
    if (!wantsCarry || nextAccountId !== parent.accountId) return splits;
    const current = await m.getRepository(TransactionSplit).find({
      where: { transactionId: parent.id },
      relations: ["linkedTransaction"],
    });
    if (!current.some((split) => split.linkedTransaction)) return splits;
    const source = await this.accountsService.findOne(userId, parent.accountId);
    return carryRecordedReceivedAmounts(
      current.map((split) => ({
        transferAccountId: split.transferAccountId,
        amount: split.amount,
        counterpartAmount: split.linkedTransaction?.amount ?? null,
        counterpartCurrencyCode: split.linkedTransaction?.currencyCode ?? null,
      })),
      splits,
      {
        sourceCurrencyCode: source.currencyCode,
        sourceDecimals,
        parentAccountUnchanged: nextAccountId === parent.accountId,
      },
    );
  }

  /**
   * Reprice the bond-linked securities among these after a split write's
   * commit: its embedded investment rows changed their lots. Never called from
   * inside a transaction (INV-CACHE-001); a failure is logged by the bond
   * price service, not thrown, so it cannot contradict the committed write.
   */
  async recomputeBondPricesAfterWrite(
    userId: string,
    securityIds: Iterable<string>,
  ): Promise<void> {
    const ids = [...securityIds];
    if (ids.length === 0) return;
    await this.investmentTransactionsService.recomputeBondPricesAfterSplitWrite(
      userId,
      ids,
    );
  }

  /**
   * Queue a net-worth recompute for each account, for use after a split
   * mutation's transaction has committed.
   */
  private invalidateNetWorth(accountIds: Set<string>, userId: string): void {
    for (const accountId of accountIds) {
      this.netWorthService.triggerDebouncedRecalc(accountId, userId);
    }
  }

  async addSplit(
    transaction: Transaction,
    splitDto: CreateTransactionSplitDto,
    userId: string,
  ): Promise<TransactionSplit> {
    if (splitDto.investment) {
      throw new BadRequestException(
        tr(
          "errors.transactions.investmentSplitNoIncremental",
          "Investment splits cannot be added incrementally; replace the full split set instead.",
        ),
      );
    }
    assertTargetAmountOnTransfer(splitDto);

    // Provider rate lookups happen out here, never while holding the parent
    // lock below; see prewarmSplitTransferRates.
    await this.prewarmSplitTransferRates(
      userId,
      [splitDto],
      transaction.accountId,
      transaction.transactionDate,
    );

    // The target account of a transfer child added here, so its net-worth state
    // is invalidated after commit -- the counterpart lives in an account this
    // transaction's parent never named (recheck RR5-002) -- and the parent's
    // own account once the line re-totals it.
    const affectedAccountIds = new Set<string>();
    const savedSplitId = await withScopedDb(this.dataSource, async (m) => {
      // A category line's category is read under the shared category-owner
      // lock, taken before any row lock (`common/db/locks.ts`).
      if (splitDto.categoryId && !splitDto.transferAccountId) {
        await lockCategoryOwnerShared(m, userId);
      }
      // The aggregate check and the insert are one serialized unit.
      //
      // Reading the split set, validating in application code, and inserting in
      // a later transaction is a check-then-act with nothing under it: the schema
      // has no aggregate constraint, and two inserts against the same parent hold
      // compatible foreign-key key-share locks, so both commit. Parent -100.00
      // with -60.00 already split, two concurrent -30.00 additions each
      // validating -90.00, and the splits total -120.00 (audit P4-009).
      //
      // The parent row lock is what serializes them. Every other writer of this
      // split set -- full replacement included -- takes the same lock, so the
      // second request re-reads the set the first one committed and refuses.
      const parent = await lockTransactionRow(m, transaction.id, userId);
      if (!parent) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${transaction.id} not found`,
            { id: transaction.id },
          ),
        );
      }

      // Strict reconciled lock, before the split set is read or written.
      await assertReconciledRowsMutable(m, userId, [parent]);
      // An investment's cash leg is the trade's: a split line on it would
      // move money the trade never paid, or re-total the leg away from the
      // trade's total (INV-TRANSFER-001), so it is refused before any write.
      await assertNoInvestmentCashLeg(m, [parent.id]);

      // The line's category is the person's and fits the line: a category
      // line takes only Income or Expense, a transfer line any type
      // (INV-CATEGORY-001), before anything is written.
      await fitCategory(
        m,
        userId,
        splitDto.categoryId,
        holderOfSplitLine(splitDto),
      );
      const lineCategoryId = splitDto.categoryId || null;

      // The line is in the parent account's currency, held to its places.
      let places = await withCurrencyPlaces(m, new Map(), [
        transaction.currencyCode,
      ]);
      assertAmountPrecision(
        splitDto.amount,
        precisionCurrencyFor(places, transaction.currencyCode),
        "amount",
      );
      const decimals = moneyDecimalsForCode(places, transaction.currencyCode);

      const existingSplits = await m.getRepository(TransactionSplit).find({
        where: { transactionId: transaction.id },
      });
      const existingTotal = sumMoney(
        existingSplits.map((s) => Number(s.amount)),
        decimals,
      );
      const newTotal = sumMoney(
        [existingTotal, Number(splitDto.amount)],
        decimals,
      );
      const transactionAmount = roundMoney(parent.amount, decimals);

      // A whole set -- a parent flagged a split whose lines add up to it --
      // grows by the line, the mirror of `removeSplit` (issue #2039): the
      // parent's amount becomes the new total and its account moves by the
      // line, so the lines still add up to the parent afterwards. Before, the
      // line was refused as exceeding the parent when it shared the parent's
      // sign, and accepted when it did not: a +10.00 line on a -100.00 set left
      // lines of -90.00 under a -100.00 parent. A parent that is not a whole
      // set keeps the incremental rule below: its lines fill it without moving
      // its amount or its account.
      const growsWholeSet =
        parent.isSplit &&
        existingSplits.length > 0 &&
        existingTotal === transactionAmount;

      if (!growsWholeSet && Math.abs(newTotal) > Math.abs(transactionAmount)) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitExceedsTransactionAmount",
            `Adding this split would exceed the transaction amount. ` +
              `Current total: ${existingTotal}, New split: ${splitDto.amount}, ` +
              `Transaction amount: ${transactionAmount}`,
            {
              existingTotal,
              newSplit: splitDto.amount,
              transactionAmount,
            },
          ),
        );
      }

      const splitKind = splitDto.transferAccountId
        ? SplitKind.TRANSFER
        : SplitKind.CATEGORY;
      const split = m.create(TransactionSplit, {
        transactionId: transaction.id,
        kind: splitKind,
        categoryId: lineCategoryId,
        transferAccountId: splitDto.transferAccountId || null,
        amount: splitDto.amount,
        memo: splitDto.memo || null,
      });

      // The target is loaded and checked before the line is saved.
      const targetAccount = splitDto.transferAccountId
        ? await this.accountsService.findOne(userId, splitDto.transferAccountId)
        : null;
      if (targetAccount) {
        this.assertTransferTargetOpen(
          targetAccount,
          parent.status as TransactionStatus,
        );
      }

      const savedSplit = await m.save(split);

      if (splitDto.transferAccountId && targetAccount) {
        // Built from the locked parent, not the caller's snapshot: see the note
        // in `updateSplits` (audit FV4-002).
        const sourceAccount = await this.accountsService.findOne(
          userId,
          parent.accountId,
        );

        places = await withCurrencyPlaces(m, places, [
          sourceAccount.currencyCode,
          targetAccount.currencyCode,
        ]);
        const counterpart = await this.resolveSplitTransferAmount(
          splitDto.amount,
          sourceAccount.currencyCode,
          targetAccount.currencyCode,
          String(transaction.transactionDate),
          splitDto.transferTargetAmount,
          places,
        );

        const linkedTransaction = m.create(Transaction, {
          userId,
          accountId: splitDto.transferAccountId,
          // Date from the locked row (04-02 concurrency convention); amount is the
          // cross-currency-converted counterpart, not a raw negation (audit P5-002).
          transactionDate: parent.transactionDate,
          amount: counterpart.amount,
          currencyCode: targetAccount.currencyCode,
          exchangeRate: counterpart.exchangeRate,
          description: splitDto.memo || null,
          isTransfer: true,
          // The line's category: the row a transfer line links holds the same
          // one (INV-CATEGORY-002).
          categoryId: lineCategoryId,
          // A VOID parent's counterpart is VOID and moves no balance, exactly as
          // on the bulk creation path (FR-002 family). The status and the payee
          // come off the locked parent, not the caller's snapshot (FV4-002): a
          // VOID committed between the caller's read and this lock otherwise
          // wrote an active leg under a VOID parent (A26-M09).
          status: parent.status as TransactionStatus,
          payeeId: parent.payeeId || null,
          // Blank stays blank (issue #1214): the label resolves at read time.
          payeeName: parent.payeeName || null,
        });

        const savedLinkedTransaction = await m.save(linkedTransaction);
        affectedAccountIds.add(splitDto.transferAccountId);

        await m.update(TransactionSplit, savedSplit.id, {
          linkedTransactionId: savedLinkedTransaction.id,
        });
        await m.update(Transaction, savedLinkedTransaction.id, {
          linkedTransactionId: transaction.id,
        });

        // Same two rules as the bulk creation path above: a VOID parent's
        // counterpart moves no balance, and the amount is the converted one.
        if (parent.status === TransactionStatus.VOID) {
          // Recorded, not applied.
        } else if (isTransactionInFuture(parent.transactionDate)) {
          // Open under the lock, as on the bulk creation path above.
          await this.accountsService.recalculateCurrentBalance(
            userId,
            splitDto.transferAccountId,
            { openOnly: true },
          );
        } else {
          await this.accountsService.updateBalance(
            splitDto.transferAccountId,
            counterpart.amount,
          );
        }
      }

      if (
        growsWholeSet &&
        (await retotalSplitParent(
          m,
          userId,
          parent,
          newTotal,
          decimals,
          this.accountsService,
        ))
      ) {
        affectedAccountIds.add(parent.accountId);
      }

      const totalSplits = existingSplits.length + 1;
      if (totalSplits >= 2 && !parent.isSplit) {
        await m.update(Transaction, transaction.id, {
          isSplit: true,
          categoryId: null,
        });
      }

      return savedSplit.id;
    });

    const splitWithRelations = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(TransactionSplit).findOne({
        where: { id: savedSplitId },
        relations: ["category", "transferAccount"],
      }),
    );

    if (!splitWithRelations) {
      throw new NotFoundException(
        tr(
          "errors.transactions.splitNotFoundById",
          `Split with ID ${savedSplitId} not found`,
          { id: savedSplitId },
        ),
      );
    }

    this.invalidateNetWorth(affectedAccountIds, userId);
    return splitWithRelations;
  }

  async removeSplit(
    transaction: Transaction,
    splitId: string,
    userId: string,
  ): Promise<string[]> {
    // Accounts this removal moved, the parent's included once its amount
    // changes, invalidated after commit (recheck RR5-002).
    const affectedAccountIds = new Set<string>();
    const touchedSecurityIds = new Set<string>();
    // The transaction rows this removal deleted: the line's leg, when this call
    // removed it (the conditional DELETE, under the leg's lock).
    const removedIds: string[] = [];
    await withScopedDb(this.dataSource, async (m) => {
      // The parent first, so a concurrent split mutation on the same parent
      // serializes behind this one, and so the split below is read from a state
      // that cannot change under us. The old code read the split in its own
      // autocommit transaction before opening this one, then reversed a balance
      // from that snapshot -- two concurrent removals of the same transfer split
      // each applied the reversal while only one row went away (audit FV4-002).
      const lockedParent = await lockTransactionRow(m, transaction.id, userId);
      if (!lockedParent) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${transaction.id} not found`,
            { id: transaction.id },
          ),
        );
      }

      // Strict reconciled lock, before the split is read or removed.
      await assertReconciledRowsMutable(m, userId, [lockedParent]);
      // An investment's cash leg is the trade's: a split line on it would
      // move money the trade never paid, or re-total the leg away from the
      // trade's total (INV-TRANSFER-001), so it is refused before any write.
      await assertNoInvestmentCashLeg(m, [lockedParent.id]);

      const split = await m.getRepository(TransactionSplit).findOne({
        where: { id: splitId, transactionId: transaction.id },
        relations: ["investmentTransaction"],
      });

      if (!split) {
        // Either it never existed or another request removed it while this one
        // waited for the parent lock. Both are "not found", and neither has left
        // a balance for this call to reverse.
        throw new NotFoundException(
          tr(
            "errors.transactions.splitNotFoundById",
            `Split with ID ${splitId} not found`,
            { id: splitId },
          ),
        );
      }

      // Everything this removal decides is decided here, before its first
      // write, so a refusal below leaves nothing to roll back (issue #2039).
      const remainingSplits = (
        await m.find(TransactionSplit, {
          where: { transactionId: transaction.id },
          relations: ["investmentTransaction"],
          order: { createdAt: "ASC" },
        })
      ).filter((s) => s.id !== split.id);

      // The line's money leaves the parent with it (issue #2025), when the
      // lines added up to the parent before the removal: removing a -60.00 line
      // from a -100.00 parent leaves -40.00, and the parent's account gets back
      // exactly what the line accounted for. Taken off the locked parent, not
      // the caller's copy, through the re-total the edit of a split-transfer
      // leg uses (`retotalSplitParent`).
      //
      // A set that did not add up to the parent was built line by line through
      // `addSplit`, which moves neither the parent's amount nor its account, so
      // its removal moves neither back: the parent's money was never the
      // lines', and taking a line off a plain -100.00 row that had one -30.00
      // line added would otherwise shrink it to -70.00 and credit 30.00 that
      // never left the account. The same holds for a first `addSplit` line
      // equal to the whole parent: `addSplit` flags the parent a split only at
      // its second line, so the lines are the parent's money only once the
      // locked row says it is a split (every path that writes a whole set --
      // create, `updateSplits`, the update with splits -- sets the flag).
      // Judged at the parent currency's precision, so a coin parent keeps the
      // satoshis of every line (INV-MONEY-001).
      const decimals = moneyDecimalsForCode(
        await loadCurrencyPlaces(m, [transaction.currencyCode]),
        transaction.currencyCode,
      );
      const parentAmount = roundMoney(Number(lockedParent.amount), decimals);
      const linesCoveredParent =
        lockedParent.isSplit &&
        sumMoney(
          [
            ...remainingSplits.map((s) => Number(s.amount)),
            Number(split.amount),
          ],
          decimals,
        ) === parentAmount;
      const removedAmount = roundMoney(Number(split.amount), decimals);
      const newParentAmount = linesCoveredParent
        ? roundMoney(parentAmount - removedAmount, decimals)
        : parentAmount;

      // The parent collapses into its last line when that line accounts for
      // the whole re-totalled parent. Not into an investment line, whose
      // representation only makes sense as part of a split parent; nor into a
      // line that does not cover the parent (a set built line by line through
      // `addSplit`, above), which would hand the parent a category or transfer
      // for money the line never held.
      const lastSplit =
        remainingSplits.length === 1 ? remainingSplits[0] : undefined;
      const collapseInto =
        lastSplit &&
        lastSplit.kind !== SplitKind.INVESTMENT &&
        roundMoney(Number(lastSplit.amount), decimals) === newParentAmount
          ? lastSplit
          : undefined;

      const removedLegId =
        split.kind !== SplitKind.INVESTMENT &&
        split.linkedTransactionId &&
        split.transferAccountId
          ? split.linkedTransactionId
          : null;
      const keptLegId =
        collapseInto?.linkedTransactionId && collapseInto.transferAccountId
          ? collapseInto.linkedTransactionId
          : null;

      // Both legs in one ascending batch, after the parent: the by-role order
      // of `common/db/locks.ts`. The removed line's leg is deleted and the kept
      // one is relinked, so both are writes in another account and both answer
      // the strict reconciled lock the parent already answered (issue #2039).
      const legs = await lockTransactionRows(
        m,
        [removedLegId, keptLegId].filter((id): id is string => id !== null),
        userId,
      );
      await assertReconciledRowsMutable(m, userId, [...legs.values()]);
      const keptLeg = keptLegId ? legs.get(keptLegId) : undefined;
      if (keptLegId && !keptLeg) {
        throw new ConflictException(
          tr(
            "errors.transactions.transferChangedConcurrently",
            "This transfer was changed by another request. Reload it and try again.",
          ),
        );
      }

      if (split.kind === SplitKind.INVESTMENT && split.investmentTransaction) {
        if (split.investmentTransaction.accountId) {
          affectedAccountIds.add(split.investmentTransaction.accountId);
        }
        const closedLedgers = await beginClosedLedgerGuard(m, userId, {
          unlocked: true,
        });
        await this.investmentTransactionsService.reverseAndRemoveEmbedded(
          m,
          userId,
          split.investmentTransaction,
          { touchedSecurityIds },
        );
        await closedLedgers.verify();
        const position = positionLosingShares(split.investmentTransaction);
        if (position) {
          await this.assertRemovedLinesCovered(m, userId, [position]);
        }
      } else if (removedLegId) {
        // Absent when another request already removed the leg: nothing is
        // reversed for it here (audit FV4-002).
        const removedLeg = legs.get(removedLegId);
        if (removedLeg) {
          affectedAccountIds.add(removedLeg.accountId);
          if (
            await removeLockedTransactionLeg(
              m,
              removedLeg,
              userId,
              this.accountsService,
            )
          ) {
            removedIds.push(removedLeg.id);
          }
        }
      }

      await m.remove(split);

      if (
        await retotalSplitParent(
          m,
          userId,
          lockedParent,
          newParentAmount,
          decimals,
          this.accountsService,
        )
      ) {
        affectedAccountIds.add(lockedParent.accountId);
      }

      if (remainingSplits.length >= 2) return;
      if (remainingSplits.length === 0) {
        await m.update(Transaction, transaction.id, { isSplit: false });
        return;
      }
      if (!collapseInto) return;

      // The parent becomes the line, so what the line carried moves onto it
      // before the line's row goes (issue #2039): its tags join the parent's
      // (a line's tags are cumulative with its parent's), and its memo fills a
      // parent description that is blank.
      await this.moveLineOntoParent(m, userId, lockedParent.id, collapseInto);

      if (keptLeg) {
        // The last line is a transfer, so the parent becomes that transfer and
        // its counterpart stays where it is. The old path deleted the
        // counterpart -- money recorded as arriving in another account, on a
        // request that never named that line -- and left the parent a plain
        // transaction with no category and no transfer (issue #2025).
        await m.remove(collapseInto);
        // The pair links both ways, as a created transfer's legs do; the
        // parent keeps its own currency at rate 1 and the leg its own
        // converted amount and rate, which is the plain transfer's shape.
        // The parent becomes a transfer holding the line's category, of any
        // type, which the row the line linked already holds
        // (INV-CATEGORY-002); a line that held none leaves it none.
        await m.update(Transaction, transaction.id, {
          isSplit: false,
          isTransfer: true,
          // category-fit-ok: the transfer line's own, onto the transfer it becomes
          categoryId: collapseInto.categoryId ?? null,
          linkedTransactionId: keptLeg.id,
        });
        await m.update(Transaction, keptLeg.id, {
          linkedTransactionId: transaction.id,
        });
        return;
      }

      await m.update(Transaction, transaction.id, {
        isSplit: false,
        // category-fit-ok: the category line's own, which fitted a category row
        categoryId: collapseInto.categoryId,
      });
      await m.remove(collapseInto);
    });

    this.invalidateNetWorth(affectedAccountIds, userId);
    await this.recomputeBondPricesAfterWrite(userId, touchedSecurityIds);
    return removedIds;
  }

  /**
   * Carry a split line's tags and memo onto its parent, for the collapse of a
   * parent into its one remaining line, so they do not go with the line's row.
   *
   * The tags join the parent's in one statement (the pair is the primary key,
   * so a tag both already carry stays one link). The memo becomes the parent's
   * description only where that is blank: a description the person wrote for
   * the whole transaction is not overwritten by one line's note.
   */
  private async moveLineOntoParent(
    m: EntityManager,
    userId: string,
    parentId: string,
    line: TransactionSplit,
  ): Promise<void> {
    await m.query(
      `INSERT INTO transaction_tags (transaction_id, tag_id)
       SELECT $1, st.tag_id
         FROM transaction_split_tags st
         JOIN tags t ON t.id = st.tag_id AND t.user_id = $3
        WHERE st.transaction_split_id = $2
       ON CONFLICT DO NOTHING`,
      [parentId, line.id, userId],
    );
    const memo = line.memo?.trim();
    if (!memo) return;
    await m.query(
      `UPDATE transactions SET description = $3
        WHERE id = $1 AND user_id = $2
          AND COALESCE(TRIM(description), '') = ''`,
      [parentId, userId, memo],
    );
  }
}
