import type { CreateInvestmentTransactionDto } from "../../securities/dto/create-investment-transaction.dto";
import { basisAdjustmentWriteFields } from "../../securities/basis-adjustment-write";
import type { UpdateInvestmentTransactionDto } from "../../securities/dto/update-investment-transaction.dto";
import type {
  BatchUpdateInvestmentTransactionRow,
  InvestmentTransactionRowDescriptor,
} from "./ai-action.types";

/**
 * The write requests a signed investment descriptor commits, built in one
 * place for every commit path (the assistant's confirm, its batch rows, and
 * every MCP commit), so no path drops a field the card showed: the charge
 * lines and the income category travel exactly as the descriptor signed them
 * (`docs/specs/investment-charges.md` section 7.4).
 */
export function createInvestmentCommitArgs(
  d: InvestmentTransactionRowDescriptor & { totalAmount?: number },
): CreateInvestmentTransactionDto {
  return {
    accountId: d.accountId,
    action: d.action,
    transactionDate: d.transactionDate,
    securityId: d.securityId ?? undefined,
    fundingAccountId: d.fundingAccountId ?? undefined,
    ...(d.settlementAccountId
      ? { settlementAccountId: d.settlementAccountId }
      : {}),
    quantity: d.quantity ?? undefined,
    price: d.price ?? undefined,
    // A trade email's card signs the executed total, so it is stored as the
    // email gave it, not re-derived from the price (INV-TRADE-001).
    totalAmount: d.totalAmount ?? undefined,
    commission: d.commission,
    ...basisAdjustmentWriteFields(d),
    ...chargeArgs(d),
    accruedInterest: d.accruedInterest,
    exchangeRate: d.exchangeRate,
    description: d.description ?? undefined,
    bondInstrumentId: d.bondInstrumentId ?? undefined,
  };
}

/**
 * An edit's request. `accountId` is omitted: the edit keeps the transaction on
 * its account, and passing it could trigger the account-move path in
 * `update()`.
 */
export function updateInvestmentCommitArgs(
  d: Omit<BatchUpdateInvestmentTransactionRow, "transactionId">,
): UpdateInvestmentTransactionDto {
  return {
    action: d.action,
    transactionDate: d.transactionDate,
    securityId: d.securityId ?? undefined,
    fundingAccountId: d.fundingAccountId ?? undefined,
    quantity: d.quantity ?? undefined,
    price: d.price ?? undefined,
    commission: d.commission,
    ...basisAdjustmentWriteFields(d),
    ...chargeArgs(d),
    accruedInterest: d.accruedInterest,
    exchangeRate: d.exchangeRate,
    description: d.description ?? undefined,
    bondInstrumentId: d.bondInstrumentId ?? undefined,
  };
}

function chargeArgs(
  d: Pick<InvestmentTransactionRowDescriptor, "charges" | "incomeCategoryId">,
): Pick<CreateInvestmentTransactionDto, "charges" | "incomeCategoryId"> {
  return {
    ...(d.charges !== undefined
      ? {
          charges: d.charges.map((line) => ({
            kind: line.kind,
            amount: line.amount,
            categoryId: line.categoryId,
            memo: line.memo,
          })),
        }
      : {}),
    ...(d.incomeCategoryId !== undefined
      ? { incomeCategoryId: d.incomeCategoryId }
      : {}),
  };
}
