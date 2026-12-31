import { useState } from 'react';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  contentOfSaved,
  matchingAccountIds,
  replacementFor,
  savedFilterSaying,
  savedFromContent,
  type AccountChoiceContent,
  type OfferedAccount,
} from '@/lib/account-choice';
import { hasAccountFacets } from '@/lib/account-scope';
import type { SavedFilter, SavedFilterValues } from '@/lib/saved-filters';
import { useFilterPanelStore } from '@/store/filterPanelStore';

/** The accounts chosen in the panel, as an account filter that can be saved. */
export interface AccountsToSave {
  values: SavedFilterValues;
  saved: readonly SavedFilter[];
  /** The saved filter these accounts were changed from. */
  changedFrom?: SavedFilter;
  replacement: (row: SavedFilter) => SavedFilterValues;
  onSaved: (row: SavedFilter) => void;
}

export interface PanelAccounts {
  /** False for somebody acting for another person, whose filters stay with their owner. */
  available: boolean;
  saved: readonly SavedFilter[] | null;
  failed: boolean;
  offered: readonly OfferedAccount[];
  /** The saved filter the accounts chosen are. */
  inForce?: SavedFilter;
  /** Put a saved filter on, or take off the one that is. */
  onPress: (row: SavedFilter) => void;
  /** `null` while the accounts are saved already, or are not worth a name. */
  toSave: AccountsToSave | null;
}

/**
 * The saved account filters as a filter panel uses them: its account section
 * lists them (`PanelAccountFilters`) and its foot saves another. They are the
 * account pickers' own, so one saved here is offered by every report and widget.
 */
export function usePanelAccountFilters(
  filters: AccountFilterSource,
  /** Every account the page can filter by. */
  offered: readonly OfferedAccount[],
): PanelAccounts {
  const { saved, failed, available } = useSavedAccountFilters(useFilterPanelStore((s) => s.open));
  const { filterState, accountFacets, applyAccountFilter, removeAccountFilter, statusIsFilter } =
    filters;
  const { accountIds, fromSaved } = filterState;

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

  const worthSaving = content.facets
    ? matchingAccountIds(content, offered).length > 0
    : accountIds.length > 1;
  const values = savedFromContent(content, offered);

  return {
    available,
    saved,
    failed,
    offered,
    inForce,
    onPress: (row) => {
      if (row.id === inForce?.id) {
        setChangedFrom(null);
        removeAccountFilter();
        return;
      }
      const next = contentOfSaved(row.filters);
      setChangedFrom(row);
      applyAccountFilter(next, matchingAccountIds(next, offered));
    },
    toSave:
      available && !inForce && worthSaving && (saved !== null || failed)
        ? {
            values,
            saved: saved ?? [],
            changedFrom: changedFrom ?? undefined,
            replacement: (row) =>
              row.id === changedFrom?.id ? replacementFor(row, content, offered) : values,
            onSaved: setChangedFrom,
          }
        : null,
  };
}
