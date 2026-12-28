import type { EntityManager } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { accountCarriesBalanceSql } from "../accounts/account-carries-balance";
import { getRequestContext, readerIsLimited } from "../common/request-context";
import { HIDDEN_ACCOUNT_NAME } from "../delegation/transfer-mask.util";

/**
 * Which accounts an investment question is about.
 *
 * A brokerage and its cash sleeve are one portfolio wearing two account rows, so
 * asking about either has to mean asking about both: a scope of the brokerage
 * alone values the holdings and loses the cash that funded them, and a scope of
 * the sleeve alone reports cash with no securities. Every surface that takes an
 * `accountIds` filter over investments therefore widens it the same way -- the
 * requested accounts, anything linked TO them, and the accounts they link to --
 * and that widening is written once here so two surfaces cannot disagree about
 * what "this portfolio" means.
 *
 * Resolved in one statement rather than a round trip per id.
 *
 * The widening adds an account the request did not name, so it adds only one
 * the reader may open (`openableByReader`): a delegate granted one half of a
 * pair gets that half alone, and an owner gets the pair (INV-DELEGATION-002).
 */

/**
 * `ids` without the accounts an acting delegate may not read. Unchanged when
 * nothing narrows the reader (an owner, a cron).
 */
export function openableByReader(ids: Iterable<string>): string[] {
  const readable = getRequestContext()?.readableAccountIds;
  if (readable === undefined) return [...ids];
  const allowed = new Set(readable);
  return [...ids].filter((id) => allowed.has(id));
}

/** The linked halves `accounts` lack and the reader may open. */
export function missingLinkedHalves(
  accounts: ReadonlyArray<Pick<Account, "id" | "linkedAccountId">>,
): string[] {
  const present = new Set(accounts.map((a) => a.id));
  const linked = accounts
    .map((a) => a.linkedAccountId)
    .filter((id): id is string => !!id && !present.has(id));
  return openableByReader(new Set(linked));
}

/**
 * Replace each row's funding account with the "Hidden account" stub where the
 * reader may not open it, in place. The relation is a whole `Account`, balance
 * included, and the account that paid for a trade need not be one the delegate
 * was granted.
 *
 * Run it last: the settlement currency and the reporting rates are derived
 * from the loaded account. Those stay on the row, being the unit and the value
 * of the trade's own exchange rate. Never on a row about to be saved, since
 * `save()` re-derives the foreign key from the relation.
 */
export function hideUnreadableFundingAccounts(
  rows: ReadonlyArray<{ fundingAccount?: Account | null }>,
): void {
  if (!readerIsLimited()) return;
  const funding = rows.flatMap((row) => row.fundingAccount?.id ?? []);
  const openable = new Set(openableByReader(funding));
  for (const row of rows) {
    const id = row.fundingAccount?.id;
    if (!id || openable.has(id)) continue;
    row.fundingAccount = { id, name: HIDDEN_ACCOUNT_NAME } as Account;
  }
}

/**
 * The cash accounts of a resolved scope whose brokerage the reader may not
 * open. Each stands for itself: no brokerage row carries its balance. Always
 * empty for an owner, whose scope holds whole pairs.
 */
export function dividedCashHalves(accounts: readonly Account[]): Account[] {
  if (!readerIsLimited()) return [];
  const present = new Set(accounts.map((a) => a.id));
  return accounts.filter(
    (a) =>
      a.accountSubType === AccountSubType.INVESTMENT_CASH &&
      !!a.linkedAccountId &&
      !present.has(a.linkedAccountId),
  );
}

/**
 * The brokerages of a resolved scope whose cash account the reader may not
 * open. Always empty, with nothing asked, for an owner.
 */
export async function dividedBrokerageIds(
  query: InvestmentScopeQuery,
  scope: string[],
): Promise<Set<string>> {
  if (!readerIsLimited() || scope.length === 0) return new Set();
  const rows = await query(
    `SELECT b.id FROM accounts b
       JOIN accounts c ON c.id = b.linked_account_id OR c.linked_account_id = b.id
      WHERE b.id = ANY($1::uuid[])
        AND b.account_sub_type = 'INVESTMENT_BROKERAGE'
        AND c.account_sub_type = 'INVESTMENT_CASH'
        AND NOT (c.id = ANY($1::uuid[]))`,
    [scope],
  );
  return new Set(rows.map((row) => row.id));
}

/** Runs one parameterized statement; supplied by the caller's scoped door. */
export type InvestmentScopeQuery = (
  sql: string,
  params: unknown[],
) => Promise<Array<{ id: string }>>;

/**
 * The requested accounts plus the linked pairs the reader may open,
 * deduplicated.
 *
 * Returns an empty array when nothing matched, which callers read as "no scope"
 * and answer emptily -- never as "every account", which is what an undefined
 * filter means.
 */
export async function resolveInvestmentScopeAccountIds(
  query: InvestmentScopeQuery,
  userId: string,
  accountIds: string[],
): Promise<string[]> {
  if (accountIds.length === 0) return [];
  const resolved = await query(
    `SELECT id FROM accounts
         WHERE user_id = $2
           AND (
             id = ANY($1)
             OR linked_account_id = ANY($1)
             OR id IN (
               SELECT linked_account_id FROM accounts
               WHERE id = ANY($1) AND user_id = $2
             )
           )`,
    [accountIds, userId],
  );
  return openableByReader(new Set(resolved.map((a) => a.id)));
}

/**
 * The account-type predicate that stands in for an unfiltered investment scope:
 * a brokerage, a cash sleeve, or a standalone investment account that predates
 * the pair (its sub-type is null).
 *
 * A literal on the alias `a`, for composition into a larger statement.
 */
export const UNFILTERED_INVESTMENT_SCOPE_SQL = `(a.account_sub_type IN ('INVESTMENT_CASH', 'INVESTMENT_BROKERAGE') OR (a.account_type = 'INVESTMENT' AND a.account_sub_type IS NULL))`;

/**
 * The accounts an unfiltered valuation covers: every open investment account,
 * and a closed one that still holds securities or cash.
 *
 * Closing an account does not empty it. What it still holds keeps counting in
 * net worth, and the unfiltered value series and period results
 * (`UNFILTERED_INVESTMENT_SCOPE_SQL`) read closed accounts too, so a valuation
 * that dropped it would disagree with the chart drawn beside it. A closed
 * account holding nothing adds nothing and stays out. A pair is one account:
 * if either half counts, both halves are returned.
 *
 * This is the scope of a total. A list or a picker still offers only the open
 * accounts (`PortfolioService.getInvestmentAccounts`).
 */
export async function loadValuedInvestmentAccounts(
  manager: EntityManager,
  userId: string,
): Promise<Account[]> {
  const accounts = await manager.getRepository(Account).find({
    where: { userId, accountType: AccountType.INVESTMENT },
  });
  const closedIds = accounts.filter((a) => a.isClosed).map((a) => a.id);
  if (closedIds.length === 0) return accounts;

  const carrying: Array<{ id: string }> = await manager.query(
    `SELECT a.id FROM accounts a
      WHERE a.id = ANY($1::uuid[])
        AND a.user_id = $2
        AND ${accountCarriesBalanceSql("a")}`,
    [closedIds, userId],
  );
  const counted = new Set(carrying.map((row) => row.id));
  return accounts.filter(
    (a) =>
      !a.isClosed ||
      counted.has(a.id) ||
      (a.linkedAccountId != null && counted.has(a.linkedAccountId)),
  );
}
