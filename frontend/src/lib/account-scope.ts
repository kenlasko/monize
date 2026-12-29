import { isInvestmentBrokerageAccount, isInvestmentCashHalf } from '@/lib/account-utils';
import type { TransactionFilterState, TriState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';

export type AccountStatusFilter = 'active' | 'closed' | '';

/** The Show Accounts value a link names, or `null` when it names none. */
export function accountStatusFromLink(params: Pick<URLSearchParams, 'get'>): AccountStatusFilter | null {
  const value = params.get('accountStatus');
  if (value === 'all') return '';
  return value === 'active' || value === 'closed' ? value : null;
}

/**
 * What narrows the accounts a filter offers. With no account ticked it is also
 * a rule: every account that matches is in view, one opened later included.
 * Ticked accounts are a fixed list and stay ticked however these change.
 */
export interface AccountFacets {
  status: AccountStatusFilter;
  institutionIds: readonly string[];
  accountTypes: readonly string[];
  taxAdvantaged: TriState;
}

export type AccountFacetName = keyof AccountFacets;

/**
 * An account id no account has, for a rule nothing matches. An empty list
 * would be read as no account filter at all and list every transaction.
 */
export const NO_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000';

/**
 * The accounts a register can show: an investment account is its cash half.
 * The star of the pair is the brokerage's, the half the accounts list stars, so
 * the cash half takes it and its place among the favourites from there.
 */
export function registerAccounts(accounts: readonly Account[]): Account[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return accounts
    .filter((account) => !isInvestmentBrokerageAccount(account))
    .map((account) => {
      const main = isInvestmentCashHalf(account) ? byId.get(account.linkedAccountId!) : undefined;
      return main
        ? { ...account, isFavourite: main.isFavourite, favouriteSortOrder: main.favouriteSortOrder }
        : account;
    });
}

export function hasAccountFacets(facets: AccountFacets): boolean {
  return (
    facets.status !== '' ||
    facets.institutionIds.length > 0 ||
    facets.accountTypes.length > 0 ||
    facets.taxAdvantaged !== ''
  );
}

/** Whether an account passes every facet but `except`, for counting that facet's choices. */
export function accountMatchesFacets(
  account: Account,
  facets: AccountFacets,
  except?: AccountFacetName,
): boolean {
  if (except !== 'status' && facets.status !== '' && account.isClosed !== (facets.status === 'closed')) {
    return false;
  }
  if (
    except !== 'institutionIds' &&
    facets.institutionIds.length > 0 &&
    !(account.institutionId && facets.institutionIds.includes(account.institutionId))
  ) {
    return false;
  }
  if (
    except !== 'accountTypes' &&
    facets.accountTypes.length > 0 &&
    !facets.accountTypes.includes(account.accountType)
  ) {
    return false;
  }
  return (
    except === 'taxAdvantaged' ||
    facets.taxAdvantaged === '' ||
    (account.isTaxAdvantaged === true) === (facets.taxAdvantaged === 'yes')
  );
}

/**
 * The accounts every query covers: the ticked ones, or every one that matches.
 * Undefined, the server's own scope, only when there is no account to name and
 * nothing narrows them. A rule over accounts that are not known matches none:
 * a list, an export or a bulk change must never reach past the chip that names
 * the rule (the page waits for the accounts before it asks).
 */
export function accountIdsForFilters(
  state: Pick<
    TransactionFilterState,
    'accountIds' | 'institutionIds' | 'accountTypes' | 'taxAdvantaged'
  >,
  status: AccountStatusFilter,
  accounts: readonly Account[],
): string[] | undefined {
  if (state.accountIds.length > 0) return state.accountIds;
  const candidates = registerAccounts(accounts);
  const facets = { status, ...state };
  if (candidates.length === 0 && !hasAccountFacets(facets)) return undefined;
  const matching = candidates.filter((account) => accountMatchesFacets(account, facets));
  return matching.length > 0 ? matching.map((account) => account.id) : [NO_ACCOUNT_ID];
}
