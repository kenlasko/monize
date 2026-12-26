import { BadRequestException } from "@nestjs/common";
import { Account } from "../accounts/entities/account.entity";
import { assertAmountPrecision } from "../common/amount-precision.util";
import {
  applyFxConversion,
  resolveFxRateOrNull,
} from "../common/fx-entry.util";
import { numberFormatterFor } from "../common/number-locale.util";
import type { ExchangeRateService } from "../currencies/exchange-rate.service";
import { tr } from "../i18n/translate";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { assertReconciledRowsMutable } from "../transactions/reconciled-lock.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  currencyMoneyDecimals,
  ImportContext,
  recordSkippedRow,
} from "./import-context";
import {
  confirmProvisionalLeg,
  statedSettlementRates,
} from "./import-provisional-leg";
import {
  filePairsOf,
  ownSideOf,
  planTransfer,
  RecordedLeg,
  StatedTransfer,
} from "./investment-transfer-match";
import { statusFromQifFlags } from "./qif-status.util";

/** One leg of an investment file's cash transfer, or a plain cash row of one. */
export interface CashLeg {
  accountId: string;
  currencyCode: string;
  /** The money precision of `currencyCode`. */
  decimals: number;
  amount: number;
  status: TransactionStatus;
  payeeName: string | null;
  description: string | null;
  /** Absent on the leg an estimate was made from: no settlement rate yet. */
  exchangeRate?: number;
  /** Set on an estimate only. */
  amountIsProvisional?: boolean;
}

/** The two legs of a transfer to write. */
export interface TransferLegs {
  own: CashLeg;
  other: CashLeg;
}

/**
 * Settle an investment file's cash transfer into an account in another currency
 * (issue #3302): answers the two legs to write, or `null` when the ledger
 * already holds them. The row states its own account's amount only;
 * `planTransfer` says where the other side is:
 *
 * - the account already holds the row: nothing;
 * - an earlier file or account block left an estimate in this account: the
 *   row's amount replaces it and the balance moves by the difference
 *   (INV-FX-010);
 * - the same file states the other side: both legs at the stated amounts, with
 *   no rate needed;
 * - nothing states it yet: an estimate at the date's rate, written provisional,
 *   as the regular processor writes one. With no rate the row is refused
 *   (docs/specs/provisional-amounts.md, decision 3), so importing the file
 *   again once there is one does not repeat its cash;
 * - it may belong to a recorded transfer and which one is unknown, or that one
 *   holds another confirmed amount: the row is refused and named.
 *
 * The only estimate for the date, accounts and direction is taken for the row's
 * other side however far apart the two amounts are, as the regular processor
 * does; amounts decide only where there is a choice.
 */
export async function settleCrossCurrencyTransfer(
  ctx: ImportContext,
  rates: ExchangeRateService,
  qifTx: any,
  own: CashLeg,
  target: Account,
): Promise<TransferLegs | null> {
  const index = ctx.investmentTransfers;
  const stated = index?.byRow.get(qifTx);
  if (!index || !stated) {
    throw new Error("The transfer row is missing from the import's index");
  }
  const date: string = qifTx.date;
  // The other leg as the target account holds it, but for its amount.
  const elsewhere: CashLeg = {
    ...own,
    accountId: target.id,
    currencyCode: target.currencyCode,
    decimals: await currencyMoneyDecimals(ctx, target.currencyCode),
  };
  const [paying, receiving] =
    own.amount < 0
      ? [own.currencyCode, target.currencyCode]
      : [target.currencyCode, own.currencyCode];
  const plan = planTransfer(
    stated,
    ownSideOf(index, stated, target.id),
    await filePairsOf(index, stated, target.id, () =>
      resolveFxRateOrNull(rates, paying, receiving, date),
    ),
    await recordedLegs(ctx, date, own, target.id),
  );

  switch (plan.kind) {
    case "recorded":
      recordSkippedRow(
        ctx.importResult,
        qifTx,
        "duplicateTransfer",
        ctx.account.currencyCode,
      );
      return null;
    case "unmatched":
      throw await unmatchedTransferError(ctx, date, own, target);
    case "confirm":
      await confirmEstimate(ctx, qifTx, own, plan.leg.transaction);
      ctx.importResult.imported++;
      return null;
    case "pair":
      return statedLegs(own, { ...elsewhere, ...statedLeg(own, plan.partner) });
    case "estimate":
      return estimatedLegs(rates, date, own, elsewhere);
  }
}

/**
 * Write the row over the estimate `leg` holds. The leg takes the cleared state
 * its own account's file gives it, unless a person has already marked it, and
 * a VOID row does not void it (INV-TRANSFER-001). Refused, before anything is
 * written, when it would change a reconciled row under the strict lock
 * (INV-RECONCILE-001); the other leg is one only when its rate changes.
 */
async function confirmEstimate(
  ctx: ImportContext,
  qifTx: any,
  own: CashLeg,
  leg: Transaction,
): Promise<void> {
  const other = leg.linkedTransaction;
  const otherRate =
    other && !other.isSplit
      ? statedSettlementRates(own.amount, Number(other.amount))?.otherRate
      : undefined;
  const changesOther =
    otherRate !== undefined && otherRate !== Number(other?.exchangeRate);
  await assertReconciledRowsMutable(
    ctx.manager,
    ctx.userId,
    other && changesOther ? [leg, other] : [leg],
  );

  const takesOwnState =
    leg.status === TransactionStatus.UNRECONCILED &&
    own.status !== TransactionStatus.VOID;
  await confirmProvisionalLeg(
    ctx,
    leg,
    {
      amount: own.amount,
      memo: qifTx.memo,
      payee: qifTx.payee,
      status: takesOwnState ? own.status : leg.status,
    },
    { id: own.accountId, decimals: own.decimals },
  );
}

/**
 * The transfer legs the account already holds for the date, direction and
 * other account: live ones before VOID ones, so a live row is not spent on a
 * transfer that moves no balance, and the oldest first. Both legs are
 * row-locked, so a confirmation, an edit or a reconcile in another session
 * cannot change them between this read and the write.
 */
async function recordedLegs(
  ctx: ImportContext,
  date: string,
  own: CashLeg,
  otherAccountId: string,
): Promise<(RecordedLeg & { transaction: Transaction })[]> {
  const legs = await ctx.manager
    .createQueryBuilder(Transaction, "t")
    .innerJoinAndSelect("t.linkedTransaction", "linked")
    .where("t.user_id = :userId", { userId: ctx.userId })
    .andWhere("t.account_id = :accountId", { accountId: own.accountId })
    .andWhere("t.is_transfer = true")
    .andWhere("t.transaction_date = :date", { date })
    .andWhere(own.amount > 0 ? "t.amount > 0" : "t.amount < 0")
    .andWhere("linked.account_id = :linkedAccountId", {
      linkedAccountId: otherAccountId,
    })
    .orderBy("t.createdAt", "ASC")
    .addOrderBy("t.id", "ASC")
    .setLock("pessimistic_write", undefined, ["t", "linked"])
    .getMany();
  const isVoid = (leg: Transaction) => leg.status === TransactionStatus.VOID;
  return [
    ...legs.filter((leg) => !isVoid(leg)),
    ...legs.filter((leg) => isVoid(leg)),
  ].map((transaction) => {
    const other = transaction.linkedTransaction;
    return {
      id: transaction.id,
      amount: Number(transaction.amount),
      otherAmount: !other || other.isSplit ? null : Number(other.amount),
      provisional: transaction.amountIsProvisional,
      otherProvisional: other?.amountIsProvisional ?? false,
      transaction,
    };
  });
}

/**
 * What the file's own row for the other side states about it. The legs share
 * the VOID boundary (INV-TRANSFER-001), which the row being written decides, as
 * it does in one currency; the cleared state is each account's own.
 */
function statedLeg(
  own: CashLeg,
  partner: StatedTransfer,
): Pick<CashLeg, "amount" | "status" | "payeeName" | "description"> {
  const status = statusFromQifFlags(partner.row);
  return {
    amount: partner.amount,
    status:
      own.status === TransactionStatus.VOID
        ? TransactionStatus.VOID
        : status === TransactionStatus.VOID
          ? TransactionStatus.UNRECONCILED
          : status,
    payeeName: partner.row.payee || own.payeeName,
    description: partner.row.memo || null,
  };
}

/** Both legs at the amounts the file states, holding the rate they imply. */
function statedLegs(own: CashLeg, other: CashLeg): TransferLegs {
  assertAmountPrecision(
    other.amount,
    { code: other.currencyCode, decimalPlaces: other.decimals },
    "amount",
  );
  const settlement = statedSettlementRates(own.amount, other.amount);
  if (!settlement) throw new Error("A stated transfer has no zero side");
  return {
    own: { ...own, exchangeRate: settlement.legRate },
    other: { ...other, exchangeRate: settlement.otherRate },
  };
}

/**
 * The row's own leg as stated, and the other at the date's market rate. The
 * estimate shares the VOID state but no cleared one: the other account's file
 * has not listed it yet.
 */
async function estimatedLegs(
  rates: ExchangeRateService,
  date: string,
  own: CashLeg,
  other: CashLeg,
): Promise<TransferLegs> {
  const rate = await resolveFxRateOrNull(
    rates,
    own.currencyCode,
    other.currencyCode,
    date,
  );
  if (rate === null) {
    const pair = `${own.currencyCode} -> ${other.currencyCode}`;
    throw new BadRequestException(
      tr(
        "errors.import.noRateForTransfer",
        `No exchange rate for ${pair} on ${date}: the transfer's other account is in another currency. Add an exchange rate for that pair and date, then import again.`,
        { pair, date },
      ),
    );
  }
  const { amount } = applyFxConversion(-own.amount, rate, null, {
    toDecimals: other.decimals,
  });
  return {
    own,
    other: {
      ...other,
      amount,
      exchangeRate: rate,
      amountIsProvisional: true,
      status:
        own.status === TransactionStatus.VOID
          ? TransactionStatus.VOID
          : TransactionStatus.UNRECONCILED,
    },
  };
}

/** The refusal of a row whose transfer cannot be told from the others. */
async function unmatchedTransferError(
  ctx: ImportContext,
  date: string,
  own: CashLeg,
  target: Account,
): Promise<BadRequestException> {
  const preference = await ctx.manager
    .getRepository(UserPreference)
    .findOne({ where: { userId: ctx.userId } });
  const account = await ctx.manager.findOne(Account, {
    where: { id: own.accountId },
  });
  const n = numberFormatterFor(preference?.numberFormat, preference?.language);
  const amount = `${n.formatCurrencyAmount(Math.abs(own.amount), own.currencyCode)} ${own.currencyCode}`;
  const ownName = account?.name ?? ctx.account.name;
  const [from, to] =
    own.amount < 0 ? [ownName, target.name] : [target.name, ownName];
  return new BadRequestException(
    tr(
      "errors.import.transferNotMatched",
      `The transfer of ${amount} from "${from}" to "${to}" on ${date} was not imported: it could not be matched to one of the transfers already recorded between these accounts on that day. Correct the amount of the one it belongs to.`,
      { amount, from, to, date },
    ),
  );
}
