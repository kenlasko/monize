import {
  accountMatchesFacets,
  accountStatusFromLink,
  hasAccountFacets,
  NO_ACCOUNT_ID,
  type AccountFacets,
} from '@/lib/account-scope';
import { isRecord } from '@/lib/helpers/is-record';
import { buildLogicalAccounts, type LogicalAccount } from '@/lib/logical-accounts';
import {
  filterValues,
  sameFilterValues,
  savedList,
  savedParams,
  savedText,
  type SavedFilter,
  type SavedFilterValues,
} from '@/lib/saved-filters';
import { toTriState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';

/**
 * Which accounts a report, a widget or a page covers: none named (every
 * account), the ones the reader ticked, or a rule.
 */
export interface AccountChoice {
  /**
   * The ticked accounts. Under a rule, the accounts it matched when it was last
   * worked out, which stand in for it until the accounts are known.
   */
  accountIds: string[];
  /** Criteria in force: every account that matches, one opened later included. */
  facets?: AccountFacets;
  /**
   * The saved account filter in force. What it says wins over the copy kept
   * here, so a change made to it elsewhere is followed; the copy stands once
   * the filter is deleted.
   */
  filterId?: string;
}

/** What a choice or a saved account filter says, whatever it is called. */
export type AccountChoiceContent = Pick<AccountChoice, 'accountIds' | 'facets'>;

export const EVERY_ACCOUNT: AccountChoice = { accountIds: [] };

export const NO_FACETS: AccountFacets = {
  status: '',
  institutionIds: [],
  accountTypes: [],
  taxAdvantaged: '',
};

/** How many criteria are on, for the picker's "Filter (2)". */
export const facetCount = (facets: AccountFacets): number =>
  facets.institutionIds.length +
  facets.accountTypes.length +
  (facets.taxAdvantaged === '' ? 0 : 1) +
  (facets.status === '' ? 0 : 1);

/** Whether the choice stands for more than the ids it carries. */
export const isAccountRule = (choice: AccountChoice): boolean =>
  choice.facets !== undefined || choice.filterId !== undefined;

/** One account a picker offers, and the id it submits for it. */
export interface OfferedAccount {
  id: string;
  /** The row a label is written from: the half itself where the halves are offered apart. */
  account: Account;
  logical: LogicalAccount;
}

/**
 * Which half of a linked investment pair a place asks about: `transactions`
 * reads the cash ledger, `portfolio` the holdings. The pair is one account
 * either way; only the id submitted for it differs. `ledgers` offers each half
 * for itself, for a rule, which reads whichever ledger a transaction is in.
 */
export type AccountPickMode = 'transactions' | 'portfolio' | 'ledgers';

/**
 * The accounts a picker offers, one entry per account the reader has (one per
 * ledger where the mode says so). An
 * account with no ledger for the mode (an orphan brokerage has no cash
 * register, an orphan cash half holds no securities) is left out, because there
 * is no id to submit for it. `offer` is a further restriction, met when either
 * half passes.
 */
export function offerAccounts(
  accounts: readonly Account[],
  mode: AccountPickMode,
  offer: ((account: Account) => boolean) | undefined,
  stripName: (name: string) => string,
): OfferedAccount[] {
  const passing = offer && new Set(accounts.filter(offer).map((account) => account.id));
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return buildLogicalAccounts([...accounts], stripName)
    .filter((logical) => !passing || logical.memberIds.some((id) => passing.has(id)))
    .flatMap((logical) => {
      if (mode === 'ledgers') {
        return logical.memberIds.map((id) => ({
          id,
          account: byId.get(id) ?? logical.primary,
          logical,
        }));
      }
      const id = mode === 'portfolio' ? logical.holdingsAccountId : logical.cashRegisterId;
      return id === null ? [] : [{ id, account: logical.primary, logical }];
    });
}

/**
 * Every id that means this account: the two halves of a pair are one account
 * to the reader, and a filter saved on one page names it by the half that page
 * reads. The other half counts even where the page was not given it.
 */
const idsOf = ({ logical }: OfferedAccount): string[] =>
  logical.primary.linkedAccountId
    ? [...logical.memberIds, logical.primary.linkedAccountId]
    : logical.memberIds;

/** The ids to submit for what a choice or a saved filter says; empty when nothing offered matches. */
export function matchingAccountIds(
  { accountIds, facets }: AccountChoiceContent,
  offered: readonly OfferedAccount[],
): string[] {
  const named = new Set(accountIds);
  return offered
    .filter((entry) =>
      facets
        ? accountMatchesFacets(entry.logical.primary, facets)
        : idsOf(entry).some((id) => named.has(id)),
    )
    .map((entry) => entry.id);
}

/** The saved filter a choice follows. */
export const followedFilter = (
  choice: AccountChoice,
  saved: readonly SavedFilter[] | null,
): SavedFilter | undefined =>
  choice.filterId === undefined ? undefined : saved?.find((row) => row.id === choice.filterId);

/** An empty list means every account, so a rule that matches none names one nobody has. */
const orNoAccount = (ids: string[]): string[] => (ids.length > 0 ? ids : [NO_ACCOUNT_ID]);

/**
 * The accounts to ask about: empty for every account. A rule is worked out over
 * the accounts on offer; until those are known, the ones it last matched stand.
 */
export function resolveAccountIds(
  choice: AccountChoice,
  offered: readonly OfferedAccount[],
  saved: readonly SavedFilter[] | null,
): string[] {
  if (!isAccountRule(choice)) return choice.accountIds;
  if (offered.length === 0) return orNoAccount(choice.accountIds);
  const row = followedFilter(choice, saved);
  return orNoAccount(matchingAccountIds(row ? contentOfSaved(row.filters) : choice, offered));
}

/** The choice with its saved filter's current content and its accounts worked out again. */
export function currentAccountChoice(
  choice: AccountChoice,
  offered: readonly OfferedAccount[],
  saved: readonly SavedFilter[] | null,
): AccountChoice {
  if (!isAccountRule(choice)) return choice;
  const row = followedFilter(choice, saved);
  const facets = row ? contentOfSaved(row.filters).facets : choice.facets;
  return {
    accountIds: resolveAccountIds(choice, offered, saved),
    ...(facets && { facets }),
    ...(choice.filterId !== undefined && { filterId: choice.filterId }),
  };
}

/**
 * The choice as a place keeps it. A saved list that cannot be read (deleted, or
 * somebody else's while acting for them) keeps the copy it left: worked out
 * over other accounts it would be lost for when the filter is back.
 */
export const keptAccountChoice = (
  choice: AccountChoice,
  offered: readonly OfferedAccount[],
  saved: readonly SavedFilter[] | null,
): AccountChoice =>
  choice.facets || followedFilter(choice, saved)
    ? currentAccountChoice(choice, offered, saved)
    : choice;

// ---- As a saved filter -----------------------------------------------------

/**
 * A saved account filter read back. Its names are the ones the Transactions
 * page's own saved filters and links use, so the two say the same thing alike.
 */
export function contentOfSaved(values: SavedFilterValues): AccountChoiceContent {
  const accountIds = savedList(values, 'accountIds');
  if (accountIds.length > 0) return { accountIds };
  return {
    accountIds,
    facets: {
      status: accountStatusFromLink(savedParams(values)) ?? '',
      institutionIds: savedList(values, 'institutionIds'),
      accountTypes: savedList(values, 'accountTypes'),
      taxAdvantaged: toTriState(savedText(values, 'taxAdvantaged')),
    },
  };
}

/** Each account by its own id rather than the half a page reads; an id not on offer is kept. */
function canonicalIds(ids: readonly string[], offered: readonly OfferedAccount[]): string[] {
  const canonical = new Map(
    offered.flatMap((entry) => idsOf(entry).map((id) => [id, entry.logical.id] as const)),
  );
  return [...new Set(ids.map((id) => canonical.get(id) ?? id))];
}

/** What a choice says, as it is saved; empty for every account. */
export function savedFromContent(
  { accountIds, facets }: AccountChoiceContent,
  offered: readonly OfferedAccount[],
): SavedFilterValues {
  return facets
    ? filterValues({
        institutionIds: facets.institutionIds,
        accountTypes: facets.accountTypes,
        taxAdvantaged: facets.taxAdvantaged,
        accountStatus: facets.status,
      })
    : filterValues({
        accountIds: canonicalIds(accountIds.filter((id) => id !== NO_ACCOUNT_ID), offered),
      });
}

/** Whether both name the same accounts by the same means; a deleted account in a list does not tell them apart. */
function sameContent(
  a: AccountChoiceContent,
  b: AccountChoiceContent,
  offered: readonly OfferedAccount[],
): boolean {
  if (a.facets || b.facets) {
    return sameFilterValues(savedFromContent(a, offered), savedFromContent(b, offered));
  }
  const ids = matchingAccountIds(a, offered);
  return ids.length > 0 && ids.join() === matchingAccountIds(b, offered).join();
}

/** Of the saved filters that fit, the one last pressed; without one, none unless a single one fits. */
const theOne = (rows: readonly SavedFilter[] | undefined, preferredId: string | undefined) =>
  rows?.find((row) => row.id === preferredId) ?? (rows?.length === 1 ? rows[0] : undefined);

/**
 * The saved filter that says what this says, where no reference names it: one
 * the reader has just spelled out by hand, or a place that keeps none.
 */
export function savedFilterSaying(
  content: AccountChoiceContent,
  offered: readonly OfferedAccount[],
  saved: readonly SavedFilter[] | null,
  preferredId?: string,
): SavedFilter | undefined {
  if (!content.facets && content.accountIds.length === 0) return undefined;
  return theOne(
    saved?.filter((row) => sameContent(contentOfSaved(row.filters), content, offered)),
    preferredId,
  );
}

/** The saved filter that ticks exactly these accounts, for a place that keeps a plain list. */
export function savedFilterTicking(
  ids: readonly string[],
  offered: readonly OfferedAccount[],
  saved: readonly SavedFilter[] | null,
  preferredId?: string,
): SavedFilter | undefined {
  const ticked = [...ids].sort().join();
  if (ticked === '') return undefined;
  return theOne(
    saved?.filter(
      (row) => matchingAccountIds(contentOfSaved(row.filters), offered).sort().join() === ticked,
    ),
    preferredId,
  );
}

// ---- As a stored setting ---------------------------------------------------

/**
 * A choice as flat settings: what a dashboard widget keeps beside its other
 * settings and what a report keeps in the browser. The server strips a deleted
 * account from `accountIds` and takes no nested settings.
 */
export interface AccountChoiceSettings {
  accountIds?: string[];
  accountFilterId?: string;
  accountStatus?: string;
  accountInstitutionIds?: string[];
  accountTypes?: string[];
  accountTaxAdvantaged?: string;
}

const textList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Read back settings that may be from an older version, or edited by hand. */
export function choiceFromSettings(stored: unknown): AccountChoice {
  if (!isRecord(stored)) return { accountIds: textList(stored) };
  const facets: AccountFacets = {
    status: accountStatusFromLink({ get: () => text(stored.accountStatus) }) ?? '',
    institutionIds: textList(stored.accountInstitutionIds),
    accountTypes: textList(stored.accountTypes),
    taxAdvantaged: toTriState(text(stored.accountTaxAdvantaged)),
  };
  const filterId = text(stored.accountFilterId);
  return {
    accountIds: textList(stored.accountIds),
    ...(hasAccountFacets(facets) && { facets }),
    ...(filterId && { filterId }),
  };
}

/**
 * Every setting is named, the ones not in use as `undefined`, so a choice laid
 * over the last one clears what it no longer says.
 */
export function settingsFromChoice(
  choice: AccountChoice,
): AccountChoiceSettings & { accountIds: string[] } {
  const { facets } = choice;
  return {
    accountIds: choice.accountIds,
    accountFilterId: choice.filterId,
    accountStatus: facets?.status || undefined,
    accountInstitutionIds: facets?.institutionIds.length ? [...facets.institutionIds] : undefined,
    accountTypes: facets?.accountTypes.length ? [...facets.accountTypes] : undefined,
    accountTaxAdvantaged: facets?.taxAdvantaged || undefined,
  };
}

/** Whether two choices are the same setting. */
export const sameAccountChoice = (a: AccountChoice, b: AccountChoice): boolean =>
  a === b || JSON.stringify(settingsFromChoice(a)) === JSON.stringify(settingsFromChoice(b));
