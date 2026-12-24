import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { tr } from "../i18n/translate";

/**
 * Which brokerage account a Brokerage line of a split trades in
 * (`docs/specs/money-investment-activities.md` section 6). One rule for the
 * transaction split, the scheduled split, its occurrence overrides and the
 * posting, so a schedule never saves a line its posting would refuse.
 *
 * A line names the account in `investment.brokerageAccountId`. One that names
 * none trades in the brokerage half linked to the split's own account, which
 * exists only when that account is an investment cash account; on any other
 * account there is nothing to fall back to and the line is refused.
 */

/** What the rule reads of the account the split's cash moves in. */
export type SplitParentAccount = Pick<
  Account,
  "id" | "accountType" | "accountSubType" | "linkedAccountId"
>;

/** The brokerage half linked to an investment cash account, else null. */
export function linkedBrokerageOf(
  parent: Pick<Account, "accountSubType" | "linkedAccountId">,
): string | null {
  return parent.accountSubType === AccountSubType.INVESTMENT_CASH
    ? (parent.linkedAccountId ?? null)
    : null;
}

/**
 * The value a line stores: null for the linked brokerage, stated or not, so a
 * client that states it and one that leaves it out write the same line.
 */
export function storedLineBrokerageId(
  parent: Pick<Account, "accountSubType" | "linkedAccountId">,
  stated: string | null | undefined,
): string | null {
  const id = stated ? stated.toLowerCase() : null;
  return id && id !== linkedBrokerageOf(parent)?.toLowerCase() ? id : null;
}

/**
 * The funding tuple of a line for the settlement pair and its rate: the
 * brokerage it names with the split's own account paying, or, for a line that
 * names none, that account alone, whose own currency its linked half shares.
 */
export function lineSettlementAccounts(
  parentAccountId: string,
  storedBrokerageId: string | null | undefined,
): { accountId: string; fundingAccountId: string | null } {
  return storedBrokerageId
    ? { accountId: storedBrokerageId, fundingAccountId: parentAccountId }
    : { accountId: parentAccountId, fundingAccountId: null };
}

/** Refuses a parent account that cannot carry a Brokerage line at all. */
function assertParentTakesBrokerageLines(parent: SplitParentAccount): void {
  if (parent.accountSubType === AccountSubType.INVESTMENT_BROKERAGE) {
    throw new BadRequestException(
      tr(
        "errors.transactions.brokerageSplitOnBrokerageAccount",
        "A split on a brokerage account cannot hold a Brokerage line. Enter the split on the account that pays for the trade.",
      ),
    );
  }
  // A coin is not the fiat a trade settles in (INV-CRYPTO-001).
  if (parent.accountType === AccountType.CRYPTO) {
    throw new BadRequestException(
      tr(
        "errors.transactions.brokerageSplitOnCryptoAccount",
        "A split on a cryptocurrency account cannot hold a Brokerage line. A trade settles in a fiat currency.",
      ),
    );
  }
}

/**
 * The brokerage account each line trades in, in line order. `stated` is each
 * line's `brokerageAccountId`; every one of them must be the person's own and
 * a brokerage account.
 *
 * `historyAccountIds` are the accounts the lines being replaced already traded
 * in: a closed brokerage takes no new trade, but an old split that names one
 * stays editable.
 *
 * Reads only, and takes no lock, so it may run before the holdings advisory
 * lock its answer names.
 */
export async function resolveLineBrokerages(
  m: EntityManager,
  userId: string,
  parent: SplitParentAccount,
  stated: readonly (string | null | undefined)[],
  options: { readonly historyAccountIds?: ReadonlySet<string> } = {},
): Promise<string[]> {
  if (stated.length === 0) return [];
  assertParentTakesBrokerageLines(parent);

  const linked = linkedBrokerageOf(parent);
  const wanted = stated.map((id) => (id ? id.toLowerCase() : linked));
  const missing = wanted.some((id) => !id);
  if (missing) {
    throw new BadRequestException(
      tr(
        "errors.transactions.brokerageSplitNeedsAccount",
        "Choose the brokerage account each Brokerage line of this split trades in.",
      ),
    );
  }
  const ids = wanted as string[];

  const accounts = await m.getRepository(Account).find({
    where: { id: In([...new Set(ids)]), userId },
  });
  const byId = new Map(accounts.map((account) => [account.id, account]));
  for (const id of ids) {
    const account = byId.get(id);
    if (!account) {
      throw new NotFoundException(
        tr(
          "errors.accounts.accountWithIdNotFound",
          `Account with ID ${id} not found`,
          { id },
        ),
      );
    }
    if (account.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE) {
      throw new BadRequestException(
        tr(
          "errors.securities.embeddedSplitRequiresBrokerage",
          "Embedded investment splits require an INVESTMENT_BROKERAGE account",
        ),
      );
    }
    if (account.isClosed && !options.historyAccountIds?.has(id)) {
      throw new BadRequestException(
        tr(
          "errors.transactions.brokerageSplitAccountClosed",
          `The brokerage account ${account.name} is closed. Choose an open one, or reopen it first.`,
          { account: account.name },
        ),
      );
    }
  }
  return ids;
}
