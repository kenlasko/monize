import {
  actionTakesIncomeCategory,
  assertChargesWithinGross,
  isCashDistribution,
  resolveImportedCharges,
} from "../securities/investment-charges.util";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import { writeImportedChargeLines } from "../securities/investment-charge-lines";
import {
  categoryIdForCategoryRow,
  categoryIdForInvestmentHolder,
  categoryRowFit,
} from "../categories/category-row-gate";
import { statusFromQifFlags } from "./qif-status.util";
import { Injectable, Logger } from "@nestjs/common";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { Security } from "../securities/entities/security.entity";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "../securities/entities/investment-transaction.entity";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import {
  ImportContext,
  bondStateOf,
  currencyMoneyDecimals,
  recordSkippedRow,
  resolveImportedSeriesMemo,
  updateAccountBalance,
} from "./import-context";
import { assertAmountPrecision } from "../common/amount-precision.util";
import {
  FIAT_MONEY_DECIMALS,
  roundMoney,
  roundToDecimals,
} from "../common/round.util";
import { resolveFxRateOrNull } from "../common/fx-entry.util";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import {
  baseInvestmentAction,
  OPTION_EVENT_ACTIONS,
} from "../securities/investment-replay.util";
import {
  deriveInvestmentTotal,
  derivePriceFromTotal,
} from "../securities/investment-amount.util";
import {
  formatInvestmentActionLabel,
  resolveInvestmentCashLegText,
} from "../securities/investment-cash-payee.util";
import { isDescriptionCashPayeeEnabled } from "../securities/investment-cash-payee-preference";
import { isQifCashTransfer } from "./qif-cash-transfer-action";
import { qifCashOnlySign, qifInvestmentAction } from "./qif-investment-actions";
import {
  isOptionEventAction,
  typeImportedOptionEventSecurity,
  assertOptionEventSecurity,
} from "../securities/employee-option-write";
import { assertSecuritiesActiveIn } from "../securities/inactive-security.util";

/** Actions whose direction the action itself names (each has an opposite). */
const DIRECTED_QUANTITY_ACTIONS: ReadonlySet<string> = new Set([
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.TRANSFER_IN,
  InvestmentAction.TRANSFER_OUT,
  InvestmentAction.ADD_SHARES,
  InvestmentAction.REMOVE_SHARES,
]);

@Injectable()
export class ImportInvestmentProcessorService {
  private readonly logger = new Logger(ImportInvestmentProcessorService.name);

  constructor(private readonly exchangeRateService: ExchangeRateService) {}

  /**
   * A trade's cash effect, expressed in the CASH ACCOUNT's currency.
   *
   * `totalAmount` on an imported investment row is denominated in the security's
   * currency. It used to be written straight onto the cash transaction with
   * `exchangeRate: 1`, the row labelled with the *security's* currency, and the
   * cash account's balance moved by that raw number -- so a 1,000 USD purchase
   * settled from a CAD account took 1,000 CAD out and left a USD-labelled row
   * sitting in a CAD account. Both halves of audit P5-003, plus the silent 1:1 of
   * P5-009, in a path the audit could not execute.
   *
   * QIF and OFX carry no exchange rate, so the rate is resolved from stored
   * history. Returns `null` when the pair cannot be resolved: a cash posting that
   * cannot be denominated is worse than an absent one the user is warned about,
   * because it silently moves a real balance by the wrong number.
   */
  private async resolveCashAmountInAccountCurrency(
    ctx: ImportContext,
    amount: number,
    securityCurrencyCode: string | null,
    cashAccountCurrencyCode: string,
    transactionDate: string | Date,
  ): Promise<{ amount: number; exchangeRate: number } | null> {
    // The result is in the cash account's currency, so it rounds at that
    // currency's money precision.
    const decimals = await currencyMoneyDecimals(ctx, cashAccountCurrencyCode);
    if (
      !securityCurrencyCode ||
      securityCurrencyCode === cashAccountCurrencyCode
    ) {
      return { amount: roundMoney(amount, decimals), exchangeRate: 1 };
    }

    const dateStr =
      typeof transactionDate === "string"
        ? transactionDate.substring(0, 10)
        : transactionDate.toISOString().substring(0, 10);

    const rate = await resolveFxRateOrNull(
      this.exchangeRateService,
      securityCurrencyCode,
      cashAccountCurrencyCode,
      dateStr,
    );
    if (rate === null) return null;

    const exchangeRate = rate;
    return {
      amount: roundMoney(amount * exchangeRate, decimals),
      exchangeRate,
    };
  }

  async processTransaction(ctx: ImportContext, qifTx: any): Promise<void> {
    // XIn/XOut are cash-only transfers between the investment account and
    // another account; they carry no security data and must be handled as
    // regular linked transactions rather than investment transactions.
    // The "Cash" action with a transfer account (L[Account Name]) is also
    // a pure cash transfer and must be handled the same way; otherwise it
    // gets incorrectly mapped to an INTEREST investment transaction.
    // WithdrwX and ContribX are Quicken actions where the X suffix indicates
    // a transfer to/from another account; when a transfer account is present
    // they must be routed through the cash transfer path as well.
    const qifActionRaw = (qifTx.action || "").toLowerCase();
    if (
      isQifCashTransfer(
        qifActionRaw,
        qifTx.isTransfer ? qifTx.transferAccount : null,
      )
    ) {
      // Withdrw(X) means money leaving the account (like XOut)
      if (qifActionRaw === "withdrwx" || qifActionRaw === "withdrw") {
        qifTx.action = "xout";
      } else if (qifActionRaw === "contribx" || qifActionRaw === "contrib") {
        qifTx.action = "xin";
      }
      await this.processCashTransfer(ctx, qifTx);
      return;
    }

    // Quicken's cash-only actions have no Monize investment action: they are
    // plain cash transactions in the cash account and write no investment row.
    // (Withdrw/Contrib naming a mapped account were routed above as transfers.)
    const hasSecurity = Boolean(qifTx.security);
    const cashOnlySign = qifCashOnlySign(qifActionRaw, hasSecurity);
    if (cashOnlySign !== undefined) {
      const amount = qifTx.amount || 0;
      await this.processCashTransfer(
        ctx,
        {
          ...qifTx,
          action: "cashonly",
          isTransfer: false,
          transferAccount: null,
          // Quicken writes these amounts unsigned; Cash keeps the file's sign.
          amount: cashOnlySign === 0 ? amount : cashOnlySign * Math.abs(amount),
        },
        (qifTx.category && ctx.categoryMap.get(qifTx.category)) || null,
      );
      return;
    }

    const qifAction = (qifTx.action || "").toLowerCase();
    const mapped = qifInvestmentAction(qifAction, hasSecurity);
    // A named action the map does not know (NReprice, NStkDiv, a typo) is
    // refused, not stored as a BUY that spends cash. The row's savepoint rolls
    // back and the file's errorMessages name it. An empty action (no N line)
    // keeps the BUY default.
    if (!mapped && qifAction !== "") {
      throw new Error(
        `Unknown investment action "${qifTx.action}" (amount ${qifTx.amount ?? 0}); the row was not imported`,
      );
    }
    const action = mapped || InvestmentAction.BUY;

    // Resolve security
    let securityId = qifTx.security
      ? ctx.securityMap.get(qifTx.security) || null
      : null;

    if (!securityId && qifTx.security) {
      securityId = await this.autoCreateSecurity(ctx, qifTx.security);
    }
    // A row for a deactivated security is refused, as every other write of
    // one is (#2323); the row's savepoint rolls it back and the file names it.
    await assertSecuritiesActiveIn(ctx.manager, ctx.userId, [securityId]);
    // An employee option event lives on an EMPLOYEE_OPTION security
    // (docs/specs/stock-options.md section 6.2): an untyped or OPTION one
    // with no other rows is typed so, any other refuses the row. Every other
    // row is refused on an EMPLOYEE_OPTION, as the form refuses it (SO-4), so
    // a Buy after a grant on one security does not land on the grant. The
    // grant's history is recorded as the file has it: no over-exercise or
    // expiry refusal here (spec section 8, INV-OPTION-005).
    if (isOptionEventAction(action)) {
      await typeImportedOptionEventSecurity(
        ctx.manager,
        ctx.userId,
        securityId,
      );
    } else {
      await assertOptionEventSecurity(
        ctx.manager,
        ctx.userId,
        action,
        securityId,
      );
    }

    // Calculate amounts
    // An action with an opposite carries the direction, so its share count is
    // stored unsigned; any other row (a split's ratio, a reinvestment whose
    // negative count reverses one) keeps the file's sign.
    const rawQuantity = qifTx.quantity || 0;
    const quantity = DIRECTED_QUANTITY_ACTIONS.has(baseInvestmentAction(action))
      ? Math.abs(rawQuantity)
      : rawQuantity;
    let price = qifTx.price || 0;
    // A distribution's income category is the file's `L` category, mapped as
    // every other row's is, when it is the person's Income category
    // (INV-CHARGE-004). A mapped category of another type is left off, the row
    // imports with none and is counted in `incomeCategoriesNotFitting` so the
    // summary says why; a category the wizard created for the file is Expense
    // unless its parent is Income, so it is left off unless created under an
    // Income parent. One the person left unmapped is left off as before. This
    // never refuses the row. Any other action takes none
    // (`actionTakesIncomeCategory`).
    const mappedIncomeCategoryId =
      actionTakesIncomeCategory(action) && qifTx.category && !qifTx.isTransfer
        ? (ctx.categoryMap.get(qifTx.category) ?? null)
        : null;
    const incomeCategoryId = await categoryIdForInvestmentHolder(
      ctx.manager,
      ctx.userId,
      mappedIncomeCategoryId,
      "investmentIncome",
    );
    // The file's charges under the same-action rules every importer applies
    // (resolveImportedCharges, INV-CHARGE-003): a CSV's commission and tax
    // columns as a FEE and a TAX line, else the one commission (QIF `O`) as
    // one FEE line, none on an action that takes none. A file names no
    // category for either.
    // An other expense (MiscExp naming a security) is one charge line of the
    // whole amount, under the file's category when it is an Expense one
    // (INV-CHARGE-004), else uncategorized; never a refusal.
    const expenseCategoryId =
      action === InvestmentAction.MISC_EXPENSE
        ? await categoryIdForInvestmentHolder(
            ctx.manager,
            ctx.userId,
            qifTx.category && !qifTx.isTransfer
              ? (ctx.categoryMap.get(qifTx.category) ?? null)
              : null,
            "investmentCharge",
          )
        : null;
    const charges =
      action === InvestmentAction.MISC_EXPENSE
        ? resolveImportedCharges({
            action,
            charges: [
              {
                kind: InvestmentChargeKind.FEE,
                amount: roundMoney(
                  Math.abs(qifTx.amount || 0),
                  FIAT_MONEY_DECIMALS,
                ),
                categoryId: expenseCategoryId,
                memo: null,
              },
            ],
          })
        : resolveImportedCharges({
            action,
            commission: qifTx.commission || 0,
            incomeCategoryId,
            ...(Array.isArray(qifTx.charges)
              ? {
                  charges: (
                    qifTx.charges as {
                      kind: InvestmentChargeKind;
                      amount: number;
                    }[]
                  ).map((line) => ({
                    kind: line.kind,
                    amount: line.amount,
                    categoryId: null,
                    memo: null,
                  })),
                }
              : {}),
          });
    const commission = charges.commission;
    // A QIF `T`/`$` amount is what the trade actually came to.
    // The trade total is in the security's currency, fiat by construction
    // (INV-CRYPTO-001), so it rounds at the fiat precision.
    const sourceTotal = qifTx.amount
      ? roundMoney(Math.abs(qifTx.amount), FIAT_MONEY_DECIMALS)
      : null;
    let totalAmount =
      sourceTotal ?? roundToDecimals(quantity * price + commission, 2);

    const base = baseInvestmentAction(action);
    if (base === InvestmentAction.BUY || base === InvestmentAction.SELL) {
      // REDEEM included: a redemption's proceeds are a sale's.
      //
      // The file's amount is kept and the per-share price is derived from it.
      // Recomputing the total from the file's two-decimal `I` price threw the
      // difference away on every fill that did not divide evenly: 141 shares
      // for 820.91 came back as 141 x 5.82 = 820.62.
      if (sourceTotal !== null) {
        price =
          derivePriceFromTotal({
            action,
            totalAmount: sourceTotal,
            quantity,
            commission,
          }) ?? price;
        totalAmount = sourceTotal;
      } else {
        totalAmount = deriveInvestmentTotal({
          action,
          quantity,
          price,
          commission,
        });
      }
    } else if (isCashDistribution(action) && sourceTotal === null) {
      // A distribution the file gives no amount for: its total is the net
      // that arrived, the gross less its commission (INV-CHARGE-002). The
      // commission used to be added here, as it is for an acquisition, which
      // every income reader would now add a second time.
      totalAmount = deriveInvestmentTotal({
        action,
        quantity,
        price,
        commission,
      });
    } else if (base === InvestmentAction.MISC_EXPENSE) {
      // Its total is its charges: the cash it paid out.
      totalAmount = commission;
    } else if (
      base === InvestmentAction.SPLIT ||
      base === InvestmentAction.ADD_SHARES ||
      base === InvestmentAction.REMOVE_SHARES ||
      OPTION_EVENT_ACTIONS.includes(base as InvestmentAction)
    ) {
      totalAmount = 0;
    }
    // A distribution whose derived net is below zero states charges above
    // what it paid: no deposit can be negative, so the row is refused as the
    // API refuses it (spec 7.3), its savepoint rolls it back and the file
    // names it. A stated amount is never negative here.
    assertChargesWithinGross(action, totalAmount, commission);

    // The parsed cleared/reconciled/void state, through the same derivation
    // the regular processor uses. This path used to hard-code CLEARED on both
    // cash legs and carry nothing on the investment row, so a reconciled QIF
    // trade imported downgraded and an unreconciled one imported cleared.
    const status = statusFromQifFlags(qifTx);

    // Create investment transaction
    const investmentTx = new InvestmentTransaction();
    investmentTx.userId = ctx.userId;
    investmentTx.accountId = ctx.accountId;
    investmentTx.securityId = securityId;
    // INV-BOND-007: a program-linked security's BUY or REINVEST takes the series
    // on sale on its date (a file carries none); any other acquisition, or one
    // with no series on sale that day, is stored with NULL and counted, and the
    // lots report it (SERIES_NOT_DETERMINED) instead of the row failing. The
    // program is looked up once per security per run, and the guard refuses the
    // file after which a removal is not covered by the lots (checked once at the
    // end of the block, because a file is not in date order).
    const bond = bondStateOf(ctx);
    if (securityId) await bond.guard.track([securityId]);
    const series = await resolveImportedSeriesMemo(
      ctx.manager,
      ctx.userId,
      { securityId, action, transactionDate: qifTx.date },
      bond,
    );
    investmentTx.bondInstrumentId = series.id;
    investmentTx.action = action;
    investmentTx.transactionDate = qifTx.date;
    investmentTx.quantity = quantity || null;
    investmentTx.price = price || null;
    investmentTx.commission = commission;
    investmentTx.totalAmount = totalAmount;
    investmentTx.description = qifTx.memo || qifTx.payee || null;
    investmentTx.status = status;
    investmentTx.incomeCategoryId = charges.incomeCategoryId;

    await ctx.manager.save(investmentTx);
    // The lines `charges` decided, whose sum is the commission stored above
    // (INV-CHARGE-001).
    await writeImportedChargeLines(ctx.manager, ctx.userId, [
      {
        id: investmentTx.id,
        action: investmentTx.action,
        commission: investmentTx.commission,
        charges: charges.lines,
      },
    ]);

    // Handle cash transaction
    await this.processCashTransaction(
      ctx,
      investmentTx,
      action,
      quantity,
      price,
      totalAmount,
      securityId,
    );

    // Counted only now, once nothing after the row's write can throw: the
    // caller rolls the whole row back to its savepoint on a failure, and a
    // count taken before the cash leg stayed behind for a row that is gone.
    if (series.unresolved) {
      ctx.importResult.bondRowsWithoutSeries =
        (ctx.importResult.bondRowsWithoutSeries ?? 0) + 1;
    }
    if (mappedIncomeCategoryId !== null && incomeCategoryId === null) {
      ctx.importResult.incomeCategoriesNotFitting =
        (ctx.importResult.incomeCategoriesNotFitting ?? 0) + 1;
    }
    // An option event is a record (docs/specs/money-investment-activities.md
    // invariant 7): an amount the file gave it moved nothing here, so the
    // person is told rather than finding a balance off by it.
    if (
      OPTION_EVENT_ACTIONS.includes(action) &&
      Math.abs(Number(qifTx.amount) || 0) > 0
    ) {
      ctx.importResult.optionEventsWithAmount =
        (ctx.importResult.optionEventsWithAmount ?? 0) + 1;
    }

    // Holdings are NOT written per row. An import arrives in file order, which
    // is not date order, and an incremental average cost blended in file order
    // disagrees with the ledger replay (issue #1388). `ImportService` rebuilds
    // the imported account's positions from the ledger once the block is
    // written, in the same transaction. A VOID row is excluded there by the
    // same filter every other rebuild uses.

    ctx.importResult.imported++;
  }

  private async autoCreateSecurity(
    ctx: ImportContext,
    securityName: string,
  ): Promise<string> {
    const words = securityName.trim().split(/\s+/);
    let generatedSymbol = words
      .map((word) => word.charAt(0).toUpperCase())
      .join("");

    if (generatedSymbol.length < 2) {
      generatedSymbol = securityName
        .substring(0, 4)
        .toUpperCase()
        .replace(/[^A-Z]/g, "");
    }
    generatedSymbol = generatedSymbol.substring(0, 9);
    generatedSymbol = `${generatedSymbol}*`;

    let existingSecurity = await ctx.manager.findOne(Security, {
      where: { symbol: generatedSymbol, userId: ctx.userId },
    });

    if (existingSecurity && existingSecurity.name !== securityName) {
      let counter = 2;
      let uniqueSymbol = `${generatedSymbol}${counter}`;
      while (
        await ctx.manager.findOne(Security, {
          where: { symbol: uniqueSymbol, userId: ctx.userId },
        })
      ) {
        counter++;
        uniqueSymbol = `${generatedSymbol}${counter}`;
      }
      generatedSymbol = uniqueSymbol;
      existingSecurity = null;
    }

    if (existingSecurity) {
      const securityId = existingSecurity.id;
      ctx.securityMap.set(securityName, securityId);
      return securityId;
    }

    const newSecurity = new Security();
    newSecurity.userId = ctx.userId;
    newSecurity.symbol = generatedSymbol;
    newSecurity.name = securityName;
    newSecurity.securityType = null;
    newSecurity.exchange = null;
    newSecurity.currencyCode = ctx.account.currencyCode;
    newSecurity.isActive = true;
    newSecurity.skipPriceUpdates = true;
    const savedSecurity = await ctx.manager.save(newSecurity);

    ctx.importResult.securitiesCreated++;
    this.logger.log(
      `Auto-created security: ${generatedSymbol} for "${securityName}" (price updates disabled)`,
    );

    ctx.securityMap.set(securityName, savedSecurity.id);
    return savedSecurity.id;
  }

  private async processCashTransfer(
    ctx: ImportContext,
    qifTx: any,
    categoryId: string | null = null,
  ): Promise<void> {
    // Determine the cash account to credit/debit.
    // For brokerage accounts with a linked cash account, cash goes there.
    let cashAccountId = ctx.accountId;
    let cashCurrencyCode = ctx.account.currencyCode;
    if (
      ctx.account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
      ctx.account.linkedAccountId
    ) {
      cashAccountId = ctx.account.linkedAccountId;
      ctx.affectedAccountIds.add(cashAccountId);
      const linkedAccount = await ctx.manager.findOne(Account, {
        where: { id: ctx.account.linkedAccountId },
      });
      if (linkedAccount) {
        cashCurrencyCode = linkedAccount.currencyCode;
      }
    }

    // Quicken XOut uses positive amounts even though money is leaving the
    // account.  Normalise to negative so the cash transaction correctly
    // decreases the source balance and the duplicate-detection query matches
    // the linked transaction created by the counterpart XIn entry.
    const actionLower = (qifTx.action || "").toLowerCase();
    let cashAmount = qifTx.amount || 0;
    if (actionLower === "xout" && cashAmount > 0) {
      cashAmount = -cashAmount;
    }
    // Shared derivation -- unlike the old inline ternary this honours a
    // source-flagged void, so a cancelled transfer never lands live.
    const status = statusFromQifFlags(qifTx);

    // The cash leg is an amount in the cash account's currency: refused, not
    // rounded, when the file carries more places than that currency does.
    const cashDecimals = await currencyMoneyDecimals(ctx, cashCurrencyCode);
    assertAmountPrecision(
      cashAmount,
      { code: cashCurrencyCode, decimalPlaces: cashDecimals },
      "amount",
    );

    let transferAccountId: string | null =
      qifTx.isTransfer && qifTx.transferAccount
        ? (ctx.accountMap.get(qifTx.transferAccount) ?? null)
        : null;
    // Case-insensitive fallback (matches resolveTransactionTarget behavior)
    if (!transferAccountId && qifTx.isTransfer && qifTx.transferAccount) {
      const lowerName = qifTx.transferAccount.toLowerCase();
      for (const [name, id] of ctx.accountMap) {
        if (id && name.toLowerCase() === lowerName) {
          transferAccountId = id;
          break;
        }
      }
    }

    // Self-referencing transfer: when the transfer account resolves to the
    // same account as the cash account (e.g. brokerage XIn with L field
    // pointing to its own account), treat it as a simple cash deposit rather
    // than a transfer pair — otherwise we create +/- entries that net to zero.
    if (transferAccountId === cashAccountId) {
      transferAccountId = null;
    }

    // Duplicate detection using the same counting approach as the regular
    // processor: compare how many matching linked transfers already exist in
    // the DB against how many same-signature entries we have seen so far in
    // this import block, and only skip when the seen count does not exceed
    // the existing count.
    if (transferAccountId) {
      const existingCount = await ctx.manager
        .createQueryBuilder(Transaction, "t")
        .innerJoin(Transaction, "linked", "t.linked_transaction_id = linked.id")
        .where("t.user_id = :userId", { userId: ctx.userId })
        .andWhere("t.account_id = :accountId", { accountId: cashAccountId })
        .andWhere("t.is_transfer = true")
        .andWhere("t.transaction_date = :date", { date: qifTx.date })
        .andWhere("t.amount = :amount", { amount: cashAmount })
        .andWhere("linked.account_id = :linkedAccountId", {
          linkedAccountId: transferAccountId,
        })
        .getCount();

      // Always count every QIF entry with this signature, including ones where
      // existingCount is zero (i.e. a fresh import where this QIF entry itself
      // creates the first DB record). This ensures that when the next entry
      // with the same signature arrives and finds existingCount=1, seenSoFar
      // is already 1 so seenSoFar+1=2 > 1 and it is not incorrectly skipped.
      const sigKey = `xfer|${qifTx.date}|${cashAmount}|${transferAccountId}`;
      const seenSoFar = ctx.transferDupCounts.get(sigKey) || 0;
      ctx.transferDupCounts.set(sigKey, seenSoFar + 1);
      if (existingCount > 0 && seenSoFar + 1 <= existingCount) {
        recordSkippedRow(
          ctx.importResult,
          qifTx,
          "duplicateTransfer",
          ctx.account.currencyCode,
        );
        return;
      }
    }

    // A cash-only row is a category row: a Transfer category the file's
    // category maps to is left off, the row imported uncategorized and counted
    // (INV-CATEGORY-001). A transfer takes a category of any type.
    const fittedCategoryId = transferAccountId
      ? categoryId
      : await categoryIdForCategoryRow(ctx.manager, ctx.userId, categoryId);
    // Counted only for a Transfer category, which is what the notice says
    // (the same cached lookup).
    if (
      categoryId &&
      !fittedCategoryId &&
      (await categoryRowFit(ctx.manager, ctx.userId, categoryId)) === "transfer"
    ) {
      ctx.importResult.categoriesNotFitting =
        (ctx.importResult.categoriesNotFitting ?? 0) + 1;
    }
    const cashTx = ctx.manager.create(Transaction, {
      userId: ctx.userId,
      accountId: cashAccountId,
      transactionDate: qifTx.date,
      amount: cashAmount,
      payeeName: qifTx.payee || null,
      description: qifTx.memo || null,
      status,
      currencyCode: cashCurrencyCode,
      categoryId: fittedCategoryId,
      isTransfer: !!transferAccountId,
    });
    const savedCashTx = await ctx.manager.save(cashTx);
    // A VOID row moves no balance (INV-TRANSFER-001), but still takes the
    // closed-account refusal the call makes.
    await updateAccountBalance(
      ctx.manager,
      cashAccountId,
      status === TransactionStatus.VOID ? 0 : cashAmount,
      cashDecimals,
    );

    if (transferAccountId) {
      ctx.affectedAccountIds.add(transferAccountId);
      const targetAccount = await ctx.manager.findOne(Account, {
        where: { id: transferAccountId },
      });
      const targetCurrency = targetAccount?.currencyCode || cashCurrencyCode;

      // The linked leg lives in the target account, so it is denominated
      // there. `-cashAmount` labelled with the target's code posted equal
      // magnitudes across two different currencies with no conversion (the
      // P5-003 shape); convert it, or leave the cash leg standing alone
      // rather than moving the target's balance by a mislabelled number.
      const counterpart = await this.resolveCashAmountInAccountCurrency(
        ctx,
        -cashAmount,
        cashCurrencyCode,
        targetCurrency,
        qifTx.date,
      );
      if (counterpart === null) {
        const pair = `${cashCurrencyCode} -> ${targetCurrency}`;
        const message = `No exchange rate for ${pair}: the transfer counterpart in the target account was not created; the cash movement stands alone. Import an exchange rate for that pair and re-import, or record the counterpart manually.`;
        ctx.importResult.warnings = [
          ...(ctx.importResult.warnings ?? []),
          message,
        ];
        this.logger.warn(message);
        await ctx.manager.update(Transaction, savedCashTx.id, {
          isTransfer: false,
        });
      } else {
        const linkedTx = ctx.manager.create(Transaction, {
          userId: ctx.userId,
          accountId: transferAccountId,
          transactionDate: qifTx.date,
          amount: counterpart.amount,
          // Blank transfer payees are persisted blank (issue #1214); the
          // label resolves from the linked leg at read time.
          payeeName: qifTx.payee || null,
          description: qifTx.memo || null,
          status,
          currencyCode: targetCurrency,
          exchangeRate: counterpart.exchangeRate,
          isTransfer: true,
          linkedTransactionId: savedCashTx.id,
        });
        const savedLinkedTx = await ctx.manager.save(linkedTx);

        await ctx.manager.update(Transaction, savedCashTx.id, {
          linkedTransactionId: savedLinkedTx.id,
        });
        // A VOID row moves no balance (INV-TRANSFER-001), but still takes the
        // closed-account refusal the call makes.
        await updateAccountBalance(
          ctx.manager,
          transferAccountId,
          status === TransactionStatus.VOID ? 0 : counterpart.amount,
          await currencyMoneyDecimals(ctx, targetCurrency),
        );
      }
    }

    ctx.importResult.imported++;
  }

  private async processCashTransaction(
    ctx: ImportContext,
    investmentTx: InvestmentTransaction,
    action: InvestmentAction,
    quantity: number,
    price: number,
    totalAmount: number,
    securityId: string | null,
  ): Promise<void> {
    let cashAccountId = ctx.accountId;
    let cashAccountCurrency = ctx.account.currencyCode;

    if (
      ctx.account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
      ctx.account.linkedAccountId
    ) {
      cashAccountId = ctx.account.linkedAccountId;
      ctx.affectedAccountIds.add(cashAccountId);
      const linkedAccount = await ctx.manager.findOne(Account, {
        where: { id: ctx.account.linkedAccountId },
      });
      if (linkedAccount) {
        cashAccountCurrency = linkedAccount.currencyCode;
      }
    }

    const cashAffectingActions = [
      InvestmentAction.BUY,
      InvestmentAction.SELL,
      InvestmentAction.DIVIDEND,
      InvestmentAction.INTEREST,
      InvestmentAction.CAPITAL_GAIN,
      InvestmentAction.RETURN_OF_CAPITAL,
      InvestmentAction.MISC_EXPENSE,
    ];

    // Base-normalized: REDEEM and the term'd gain distributions move cash as
    // their base does, and the reinvest refinements stay cash-free.
    if (
      !cashAffectingActions.includes(
        baseInvestmentAction(action) as InvestmentAction,
      )
    ) {
      return;
    }

    // Money out for a purchase (a cover included) and an other expense.
    const base = baseInvestmentAction(action);
    const cashAmountInSecurityCurrency =
      base === InvestmentAction.BUY || base === InvestmentAction.MISC_EXPENSE
        ? -totalAmount
        : totalAmount;

    let securitySymbol = "Unknown";
    let securityCurrency: string | null = null;
    if (securityId) {
      const security = await ctx.manager.findOne(Security, {
        where: { id: securityId },
      });
      if (security) {
        securitySymbol = security.symbol;
        securityCurrency = security.currencyCode;
      }
    }

    // The label is rendered in the security's currency, because the price and
    // total it quotes are denominated there -- this used to hard-code a `$`
    // over an amount the very next block converts out of that currency.
    const { payeeName, description: cashDescription } =
      resolveInvestmentCashLegText(
        {
          action,
          symbol: securitySymbol,
          quantity,
          price,
          totalAmount,
          currencyCode: securityCurrency ?? cashAccountCurrency,
        },
        investmentTx.description,
        await isDescriptionCashPayeeEnabled(ctx.manager, ctx.userId),
      );
    const actionLabel = formatInvestmentActionLabel(action);

    // The cash leg lives in the cash account, so it is denominated there.
    const converted = await this.resolveCashAmountInAccountCurrency(
      ctx,
      cashAmountInSecurityCurrency,
      securityCurrency,
      cashAccountCurrency,
      investmentTx.transactionDate,
    );
    if (converted === null) {
      const pair = `${securityCurrency} -> ${cashAccountCurrency}`;
      const message = `No exchange rate for ${pair}: the cash effect of ${actionLabel} ${securitySymbol} was not posted. Import an exchange rate for that pair and re-import, or record the cash movement manually.`;
      ctx.importResult.warnings = [
        ...(ctx.importResult.warnings ?? []),
        message,
      ];
      this.logger.warn(message);
      // The trade itself is still recorded -- quantities and cost are valid --
      // but no balance is moved by a number in the wrong currency.
      await ctx.manager.save(investmentTx);
      return;
    }
    const cashAmount = converted.amount;

    // One plain row in the cash account, referenced by the investment row's
    // `transaction_id`: the shape `InvestmentTransactionsService.create` and
    // the Money writer produce. A brokerage with a linked cash account used to
    // get a transfer pair instead, with the investment row pointing at the
    // brokerage-side counterpart. An edit tears down the row `transaction_id`
    // names and writes a fresh cash leg, so it deleted the counterpart, left
    // the real cash row orphaned and added a second one beside it (#2436).
    const cashTx = new Transaction();
    cashTx.userId = ctx.userId;
    cashTx.accountId = cashAccountId;
    cashTx.transactionDate = investmentTx.transactionDate;
    cashTx.amount = cashAmount;
    cashTx.currencyCode = cashAccountCurrency;
    cashTx.exchangeRate = converted.exchangeRate;
    cashTx.payeeName = payeeName;
    cashTx.payeeId = null;
    cashTx.description = cashDescription;
    // The cash leg is the same event as the investment row, so it carries the
    // row's own parsed status rather than a hard-coded CLEARED.
    cashTx.status = investmentTx.status ?? TransactionStatus.UNRECONCILED;
    cashTx.isTransfer = false;

    const savedCashTx = await ctx.manager.save(cashTx);

    investmentTx.transactionId = savedCashTx.id;
    // The row carries the rate its cash leg was converted at, as a natively
    // entered one does, so an edit re-derives the same cash amount instead of
    // converting at the column's default of 1 (INV-FX-002).
    investmentTx.exchangeRate = converted.exchangeRate;
    await ctx.manager.save(investmentTx);

    // A VOID row moves no balance (INV-TRANSFER-001), but still takes the
    // closed-account refusal the call makes.
    await updateAccountBalance(
      ctx.manager,
      cashAccountId,
      cashTx.status === TransactionStatus.VOID ? 0 : cashAmount,
      await currencyMoneyDecimals(ctx, cashAccountCurrency),
    );
  }
}
