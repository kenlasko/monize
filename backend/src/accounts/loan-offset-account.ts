import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { Account, AccountType } from "./entities/account.entity";

/**
 * The account types that can be a loan's offset account
 * (`docs/specs/loan-offset-accounts.md` section 2): an everyday transaction
 * account or a savings account. `OFFSET_BALANCES_AS_OF_DATES_SQL` repeats this
 * list as its filter; `loan-offset-account.spec.ts` holds the two together.
 */
export const OFFSET_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set([
  AccountType.CHEQUING,
  AccountType.SAVINGS,
]);

/** The account types an offset account can reduce the interest of. */
export const OFFSETTABLE_LOAN_TYPES: ReadonlySet<AccountType> = new Set([
  AccountType.LOAN,
  AccountType.MORTGAGE,
]);

/**
 * Refuse an offset link the interest pricing could not honour, inside the
 * write's transaction and before anything is written: an offset account that
 * is not a transaction or savings account, a loan the caller does not own,
 * that is closed, that is not a loan or mortgage, that is the account itself,
 * or that is in another currency (an offset in another currency would need a
 * rate, and a bank does not offset across currencies).
 */
export async function assertOffsetLoanAccount(
  m: EntityManager,
  userId: string,
  offsetAccount: {
    id?: string;
    accountType: AccountType;
    currencyCode: string;
  },
  loanAccountId: string,
): Promise<void> {
  if (!OFFSET_ACCOUNT_TYPES.has(offsetAccount.accountType)) {
    throw new BadRequestException(
      tr(
        "errors.accounts.offsetAccountType",
        "Only a transaction or savings account can be an offset account",
      ),
    );
  }
  const loan =
    loanAccountId === offsetAccount.id
      ? null
      : await m.findOne(Account, { where: { id: loanAccountId, userId } });
  if (!loan || loan.isClosed || !OFFSETTABLE_LOAN_TYPES.has(loan.accountType)) {
    throw new BadRequestException(
      tr(
        "errors.accounts.offsetLoanInvalid",
        "Choose an open loan or mortgage for this account to offset",
      ),
    );
  }
  if (loan.currencyCode !== offsetAccount.currencyCode) {
    throw new BadRequestException(
      tr(
        "errors.accounts.offsetCurrencyMismatch",
        "An offset account must be in the same currency as its loan",
      ),
    );
  }
}
