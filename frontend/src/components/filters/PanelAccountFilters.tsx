'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { SaveAccountFilter, SavedAsAccountFilter } from '@/components/accounts/picker/AccountFilterFoot';
import { SavedAccountFilterRows } from '@/components/accounts/picker/SavedAccountFilterRows';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  contentOfSaved,
  matchingAccountIds,
  offerAccounts,
  replacementFor,
  savedFilterSaying,
  savedFromContent,
  type AccountChoiceContent,
} from '@/lib/account-choice';
import { hasAccountFacets } from '@/lib/account-scope';
import type { SavedFilter } from '@/lib/saved-filters';
import type { Account } from '@/types/account';

/**
 * The saved account filters round the panel's account section: the ones to put
 * on above it, and saving what it says now below. They are the account pickers'
 * own, so one saved here is offered by every report and widget.
 */
export function PanelAccountFilters({
  filters,
  accounts,
  children,
}: {
  filters: AccountFilterSource;
  accounts: Account[];
  children: ReactNode;
}) {
  const t = useTranslations('common');
  const stripName = useMainAccountName();
  const { saved, failed, available } = useSavedAccountFilters(true);
  const { filterState, accountFacets, applyAccountFilter, removeAccountFilter, statusIsFilter } =
    filters;
  const { accountIds, fromSaved } = filterState;

  const offered = useMemo(
    () => offerAccounts(accounts, 'transactions', undefined, stripName),
    [accounts, stripName],
  );
  // Ticked accounts are the list whatever narrows the ones on offer.
  const content: AccountChoiceContent =
    accountIds.length === 0 && hasAccountFacets(accountFacets)
      ? { accountIds: [], facets: accountFacets }
      : { accountIds };
  // The one last put on, whose name "save" offers to replace once it is changed.
  const [changedFrom, setChangedFrom] = useState<SavedFilter | null>(null);
  // The reader's own Show Accounts is on without anybody putting a filter on.
  const chosen =
    accountIds.length > 0 ||
    hasAccountFacets(statusIsFilter ? accountFacets : { ...accountFacets, status: '' });
  const says = savedFilterSaying(content, offered, saved, changedFrom?.id);
  const inForce =
    chosen || fromSaved === 'accounts' || says?.id === changedFrom?.id ? says : undefined;
  // Nothing chosen is a new start: the next set is not a change to that one.
  if (changedFrom && !chosen && !inForce) setChangedFrom(null);

  const apply = (row: SavedFilter) => {
    const next = contentOfSaved(row.filters);
    setChangedFrom(row);
    applyAccountFilter(next, matchingAccountIds(next, offered));
  };

  if (!available) return children;
  const worthSaving = content.facets
    ? matchingAccountIds(content, offered).length > 0
    : accountIds.length > 1;
  const values = savedFromContent(content, offered);
  return (
    <div className="space-y-3">
      {failed && (
        <p role="alert" className="text-xs text-gray-600 dark:text-gray-300">
          {t('savedFilters.loadFailed')}
        </p>
      )}
      {saved !== null && saved.length > 0 && (
        <div className="-mx-3">
          <SavedAccountFilterRows
            rows={saved}
            inForceId={inForce?.id}
            offered={offered}
            needsMatch
            onPress={(row) => {
              if (row.id !== inForce?.id) {
                apply(row);
                return;
              }
              setChangedFrom(null);
              removeAccountFilter();
            }}
          />
        </div>
      )}
      {children}
      <div className="-mx-3">
        {inForce ? (
          <SavedAsAccountFilter key={inForce.id} row={inForce} />
        ) : (
          worthSaving &&
          (saved !== null || failed) && (
            <SaveAccountFilter
              // Other accounts than the ones being named: the form starts again.
              key={JSON.stringify(values)}
              className="border-t border-gray-200 dark:border-gray-700"
              values={values}
              saved={saved ?? []}
              initialName={changedFrom?.name ?? ''}
              replacement={(row) =>
                row.id === changedFrom?.id ? replacementFor(row, content, offered) : values
              }
              onSaved={setChangedFrom}
            />
          )
        )}
      </div>
    </div>
  );
}
