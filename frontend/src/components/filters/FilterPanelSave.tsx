'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import {
  hasFilterValues,
  sameFilterValues,
  savedFiltersApi,
  type SavedFilter,
} from '@/lib/saved-filters';
import { useAuthStore } from '@/store/authStore';
import { SaveCurrentFilters } from './SaveCurrentFilters';
import type { SavedFilters } from './useSavedFilters';

interface FilterPanelSaveProps {
  saved: SavedFilters;
  /** The filters were saved and this is about to go; the keyboard needs a place. */
  onSaved: () => void;
}

/**
 * The foot of the filter panel: a button that names the filters just chosen,
 * there while they are not already one of the saved ones. The saved filters
 * themselves are in `SavedFiltersMenu`, beside the Filters button.
 */
export function FilterPanelSave(props: FilterPanelSaveProps) {
  // As in the bar: saved filters stay with their owner.
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  if (isActing || !hasFilterValues(props.saved.current)) return null;
  // Filters replaced by a link or Back are not the ones being named.
  return <SaveTheseFilters key={props.saved.replacements} {...props} />;
}

function SaveTheseFilters({ saved, onSaved }: FilterPanelSaveProps) {
  const t = useTranslations('common');
  const { surface, current, appliedId, onUsed, version, readAgain, changes } = saved;
  const [rows, setRows] = useState<readonly SavedFilter[] | 'failed' | null>(null);
  const [naming, setNaming] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  // Set as the form closes, so the button that opened it takes the keyboard back.
  const returnFocus = useRef(false);

  useEffect(() => {
    let cancelled = false;
    savedFiltersApi.getAll(surface).then(
      (list) => {
        if (!cancelled) setRows(list);
      },
      () => {
        if (!cancelled) setRows((was) => (Array.isArray(was) ? was : 'failed'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [surface, version, changes]);

  useEffect(() => {
    if (naming) formRef.current?.querySelector('input')?.focus();
  }, [naming]);

  // Not offered until it is known whether these are saved already. A list that
  // could not be read does not stop a save: the server refuses a name in use.
  const list = rows === 'failed' ? [] : rows;
  if (list === null || list.some((row) => sameFilterValues(row.filters, current))) {
    if (naming) setNaming(false);
    return null;
  }

  const cancel = () => {
    returnFocus.current = true;
    setNaming(false);
  };

  return (
    // With the form's own inset, the one the panel's sections have.
    <div className="shrink-0 border-t border-gray-200 sm:px-1 dark:border-gray-700">
      {naming ? (
        <div
          ref={formRef}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            // One press closes the form, the next one the panel.
            event.preventDefault();
            cancel();
          }}
        >
          <SaveCurrentFilters
            surface={surface}
            current={current}
            saved={list}
            initialName={list.find((row) => row.id === appliedId)?.name ?? ''}
            onSaved={(row, stillOpen) => {
              setRows((was) =>
                Array.isArray(was) ? [...was.filter((other) => other.id !== row.id), row] : was,
              );
              // For an open menu as much as for this list.
              readAgain();
              if (!stillOpen) return;
              onUsed(row.id);
              setNaming(false);
              onSaved();
            }}
            onOutOfDate={readAgain}
            onCancel={cancel}
          />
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
            {t('savedFilters.saveThese')}
          </Button>
        </div>
      )}
    </div>
  );
}
