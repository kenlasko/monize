'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/20/solid';
import type { EntitySwitcherMenu } from '@/components/ui/EntitySwitcher';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  contentOfSaved,
  facetCount,
  matchingAccountIds,
  NO_FACETS,
  offerAccounts,
  savedFilterSaying,
  savedFromContent,
  type AccountChoiceContent,
  type OfferedAccount,
} from '@/lib/account-choice';
import { hasAccountFacets, type AccountFacets } from '@/lib/account-scope';
import { searchIncludes } from '@/lib/helpers/search-match';
import type { SavedFilter } from '@/lib/saved-filters';
import { cn } from '@/lib/utils';
import type { Account } from '@/types/account';
import { accountCriteria } from './account-criteria';
import { AccountCriteriaChips } from './AccountCriteriaChips';
import { SaveAccountFilter, SavedAsAccountFilter } from './AccountFilterFoot';
import { SavedAccountFilterRows } from './SavedAccountFilterRows';

interface AccountSwitcherPanelProps {
  /** Every account, which a saved filter is worked out over. */
  accounts: readonly Account[];
  /** The ones the switcher lists. */
  switchable: readonly Account[];
  /** The criteria the page already narrows them by. */
  facets: AccountFacets;
  /** Show every account that matches, in place of the one on screen. */
  onShowMatches: (facets: AccountFacets) => void;
  /** Put a saved account filter on; `matches` are the accounts it covers now. */
  onApplySaved: (content: AccountChoiceContent, matches: string[]) => void;
}

const LINK =
  'rounded text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/**
 * What the account picker has beyond its list, for a switcher of one account:
 * the saved account filters, and the criteria behind the word "Filter". A row
 * still switches in one click. Criteria shorten the list, and what is left can
 * be shown together or saved, as in the picker.
 */
function AccountSwitcherPanel({
  menu,
  every,
  offered,
  facets: inForce,
  onShowMatches,
  onApplySaved,
}: Pick<AccountSwitcherPanelProps, 'facets' | 'onShowMatches' | 'onApplySaved'> & {
  menu: EntitySwitcherMenu;
  every: readonly OfferedAccount[];
  offered: readonly OfferedAccount[];
}) {
  const t = useTranslations('common');
  const { saved, failed, available } = useSavedAccountFilters(true);
  const [unfolded, setUnfolded] = useState(false);
  const [facets, setFacets] = useState<AccountFacets>(NO_FACETS);

  const criteria = accountCriteria(offered, facets);
  const on = facetCount(facets);
  const matching = on > 0 ? matchingAccountIds({ accountIds: [], facets }, offered) : [];
  // The page's own criteria hold for the ones left alone here.
  const rule: AccountFacets = {
    status: facets.status || inForce.status,
    institutionIds: facets.institutionIds.length > 0 ? facets.institutionIds : inForce.institutionIds,
    accountTypes: facets.accountTypes.length > 0 ? facets.accountTypes : inForce.accountTypes,
    taxAdvantaged: facets.taxAdvantaged || inForce.taxAdvantaged,
  };
  const content: AccountChoiceContent = { accountIds: [], facets: rule };
  const values = savedFromContent(content, every);
  const inSaved = on > 0 ? savedFilterSaying(content, every, saved) : undefined;
  const query = menu.query.trim();
  const savedRows = available ? (saved ?? []).filter((row) => searchIncludes(row.name, query)) : [];

  // Under "Show these"; the first line of the foot has the foot's own rule.
  const ruleAbove = matching.length > 1 ? 'border-t border-gray-200 dark:border-gray-700' : '';

  const change = (next: AccountFacets) => {
    setFacets(next);
    menu.show(
      hasAccountFacets(next)
        ? new Set(matchingAccountIds({ accountIds: [], facets: next }, offered))
        : null,
    );
  };
  const applySaved = (row: SavedFilter) => {
    const content = contentOfSaved(row.filters);
    menu.close();
    onApplySaved(content, matchingAccountIds(content, every));
  };

  return (
    <>
      <div className="shrink-0">
        {criteria.length > 0 && (
          <div className="flex items-center justify-between px-3 py-1.5">
            <button
              type="button"
              aria-expanded={unfolded}
              onClick={() => setUnfolded((was) => !was)}
              className={cn(
                LINK,
                'inline-flex items-center gap-1',
                on > 0
                  ? 'font-medium text-blue-700 dark:text-blue-300'
                  : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100',
              )}
            >
              {on > 0 ? t('accountPicker.filterCount', { count: on }) : t('accountPicker.filter')}
              <ChevronDownIcon className={cn('h-4 w-4', unfolded && 'rotate-180')} aria-hidden="true" />
            </button>
            {on > 0 && (
              <button
                type="button"
                onClick={() => change(NO_FACETS)}
                className={cn(LINK, 'text-gray-600 hover:underline dark:text-gray-300')}
              >
                {t('multiSelect.clear')}
              </button>
            )}
          </div>
        )}
        {!unfolded && available && failed && (
          <p role="alert" className="px-3 py-2 text-xs text-gray-600 dark:text-gray-300">
            {t('savedFilters.loadFailed')}
          </p>
        )}
      </div>
      {/* The criteria scroll with the rows, or many institutions would leave the
          rows no room. On a phone on its side the whole menu scrolls as one. */}
      <div className="min-h-0 flex-1 overflow-y-auto [@media(max-height:36rem)]:flex-none [@media(max-height:36rem)]:overflow-visible">
        {unfolded && <AccountCriteriaChips criteria={criteria} facets={facets} onChange={change} />}
        {!unfolded && available && (
          <SavedAccountFilterRows
            rows={savedRows}
            inForceId={undefined}
            offered={every}
            needsMatch
            onPress={applySaved}
          />
        )}
        {(menu.hasRows || unfolded || savedRows.length === 0) && menu.list}
      </div>
      {/* Not while a search shortens the list further than the criteria do; only
          hidden, so a name being typed for these is still there after it. */}
      {matching.length > 0 && (
        <div hidden={query !== ''} className="shrink-0 border-t border-gray-200 dark:border-gray-700">
          {matching.length > 1 && (
            <button
              type="button"
              onClick={() => {
                menu.close();
                onShowMatches(rule);
              }}
              className={cn(
                LINK,
                'flex min-h-11 w-full items-center px-3 font-medium text-blue-700 hover:bg-blue-50 sm:min-h-10 dark:text-blue-300 dark:hover:bg-blue-900/30',
              )}
            >
              {t('accountPicker.showMatches', { count: matching.length })}
            </button>
          )}
          {inSaved ? (
            <SavedAsAccountFilter key={inSaved.id} row={inSaved} className={ruleAbove} />
          ) : available && (saved !== null || failed) && (
            <SaveAccountFilter
              key={JSON.stringify(values)}
              className={ruleAbove}
              values={values}
              saved={saved ?? []}
              initialName=""
              replacement={() => values}
              onSaved={applySaved}
              hidden={query !== ''}
            />
          )}
        </div>
      )}
    </>
  );
}

/** The `panel` of an account switcher whose page can show several accounts at once. */
export function useAccountSwitcherPanel({
  accounts,
  switchable,
  facets,
  onShowMatches,
  onApplySaved,
}: AccountSwitcherPanelProps): (menu: EntitySwitcherMenu) => ReactNode {
  const stripName = useMainAccountName();
  const every = useMemo(
    () => offerAccounts(accounts, 'transactions', undefined, stripName),
    [accounts, stripName],
  );
  const offered = useMemo(() => {
    const listed = new Set(switchable.map((account) => account.id));
    return every.filter((entry) => listed.has(entry.id));
  }, [every, switchable]);
  return useCallback(
    (menu: EntitySwitcherMenu) => (
      <AccountSwitcherPanel
        menu={menu}
        every={every}
        offered={offered}
        facets={facets}
        onShowMatches={onShowMatches}
        onApplySaved={onApplySaved}
      />
    ),
    [every, offered, facets, onShowMatches, onApplySaved],
  );
}
