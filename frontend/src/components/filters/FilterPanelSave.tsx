'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { ACCOUNT_SEGMENTS_CLASS, accountSegmentClass } from '@/components/accounts/shared/AccountFacetSegments';
import { Button } from '@/components/ui/Button';
import { hasFilterValues } from '@/lib/saved-filters';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useAuthStore } from '@/store/authStore';
import { SaveCurrentFilters } from './SaveCurrentFilters';
import type { AccountsToSave } from './usePanelAccountFilters';
import type { SavedFilters } from './useSavedFilters';

interface FilterPanelSaveProps {
  saved: SavedFilters;
  /** The accounts chosen, where they can be saved as an account filter of their own. */
  accounts?: AccountsToSave | null;
  /** The filters were saved and this is about to go; the keyboard needs a place. */
  onSaved: () => void;
}

/**
 * The foot of the filter panel: the one button that names what was just
 * chosen, there while it is not saved already. The accounts can also be saved
 * alone, for every list of accounts, and the form asks which is meant: two
 * buttons, one above the other, looked like one said twice. The saved filters
 * themselves are in `SavedFiltersMenu`, beside the Filters button.
 */
export function FilterPanelSave(props: FilterPanelSaveProps) {
  // As in the bar: saved filters stay with their owner.
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  if (isActing || (!hasFilterValues(props.saved.current) && !props.accounts)) return null;
  // Filters replaced by a link or Back are not the ones being named.
  return <SaveTheseFilters key={props.saved.replacements} {...props} />;
}

type Scope = 'page' | 'accounts';

function SaveTheseFilters({ saved, accounts, onSaved }: FilterPanelSaveProps) {
  const t = useTranslations('common');
  const { surface, current, isOn, appliedId, onUsed, readAgain, rows } = saved;
  const putAccountFilter = useAccountFiltersStore((s) => s.put);
  const loadAccountFilters = useAccountFiltersStore((s) => s.load);
  const [naming, setNaming] = useState(false);
  const [chosen, setChosen] = useState<Scope>('page');
  const formRef = useRef<HTMLDivElement>(null);
  // Set as the form closes, so the button that opened it takes the keyboard back.
  const returnFocus = useRef(false);

  useEffect(() => {
    if (naming) formRef.current?.querySelector('input')?.focus();
  }, [naming]);

  // Not offered until it is known whether these are saved already. A list that
  // could not be read does not stop a save: the server refuses a name in use.
  const list = rows === 'failed' ? [] : rows;
  const offersPage =
    hasFilterValues(current) && list !== null && !list.some((row) => isOn(row.filters));
  if (!offersPage && !accounts) {
    if (naming) setNaming(false);
    return null;
  }
  const scope: Scope = accounts && (!offersPage || chosen === 'accounts') ? 'accounts' : 'page';

  const cancel = () => {
    returnFocus.current = true;
    setNaming(false);
  };
  const done = () => {
    setNaming(false);
    setChosen('page');
    onSaved();
  };

  const scopes: ReadonlyArray<readonly [Scope, string]> = [
    ['page', t('savedFilters.scope.page')],
    ['accounts', t('savedFilters.scope.accounts')],
  ];
  const question = offersPage && accounts && (
    <div className="space-y-2 pb-1">
      <div role="group" aria-label={t('savedFilters.scope.label')} className={ACCOUNT_SEGMENTS_CLASS}>
        {scopes.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            onClick={() => setChosen(value)}
            className={accountSegmentClass(scope === value)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-300">{t(`savedFilters.scope.${scope}Hint`)}</p>
    </div>
  );

  return (
    // With the form's own inset, the one the panel's sections have.
    <div className="shrink-0 border-t border-gray-200 sm:px-1 dark:border-gray-700">
      {naming ? (
        <div ref={formRef}>
          {scope === 'accounts' && accounts ? (
            <SaveCurrentFilters
              surface="accounts"
              heading={offersPage ? undefined : t('accountPicker.nameFilter')}
              scope={question}
              current={accounts.values}
              saved={accounts.saved}
              changedFrom={accounts.changedFrom}
              replacement={accounts.replacement}
              onSaved={(row, stillOpen) => {
                putAccountFilter(row);
                if (!stillOpen) return;
                accounts.onSaved(row);
                done();
              }}
              onOutOfDate={() => void loadAccountFilters()}
              onCancel={cancel}
            />
          ) : (
            <SaveCurrentFilters
              surface={surface}
              scope={question}
              current={current}
              saved={list ?? []}
              changedFrom={list?.find((row) => row.id === appliedId)}
              onSaved={(row, stillOpen) => {
                saved.onSaved(row);
                // For an open menu as much as for this list.
                readAgain();
                if (!stillOpen) return;
                onUsed(row.id);
                done();
              }}
              onOutOfDate={readAgain}
              onCancel={cancel}
            />
          )}
        </div>
      ) : (
        <div className="px-4 py-3">
          <Button
            ref={(button) => {
              if (!button || !returnFocus.current) return;
              returnFocus.current = false;
              button.focus();
            }}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setNaming(true)}
            className="h-11 w-full gap-2 sm:h-10"
          >
            <BookmarkIcon className="h-5 w-5 text-gray-500 dark:text-gray-400" aria-hidden="true" />
            {t(offersPage ? 'savedFilters.saveThese' : 'accountPicker.save')}
          </Button>
        </div>
      )}
    </div>
  );
}
