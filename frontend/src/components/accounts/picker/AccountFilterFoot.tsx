'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SaveCurrentFilters, listIsOutOfDate } from '@/components/filters/SaveCurrentFilters';
import { getErrorMessage } from '@/lib/errors';
import { savedFiltersApi, type SavedFilter, type SavedFilterValues } from '@/lib/saved-filters';
import { cn } from '@/lib/utils';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';

const FOOT = 'shrink-0 border-t border-gray-200 dark:border-gray-700';

/**
 * "Save as account filter": names a set of accounts, in place. For the foot of
 * the account picker and the Transactions filter panel's account section.
 */
export function SaveAccountFilter({
  values,
  saved,
  changedFrom,
  replacement,
  onSaved,
  className,
  hidden,
}: {
  values: SavedFilterValues;
  saved: readonly SavedFilter[];
  /** The saved filter these accounts were changed from, offered as the one to update. */
  changedFrom?: SavedFilter;
  /** What replaces a saved filter, where that is more than `values`. */
  replacement: (row: SavedFilter) => SavedFilterValues;
  onSaved?: (row: SavedFilter) => void;
  className?: string;
  /** Set while the caller hides this: a save that ends then changes nothing on screen. */
  hidden?: boolean;
}) {
  const t = useTranslations('common');
  const put = useAccountFiltersStore((s) => s.put);
  const load = useAccountFiltersStore((s) => s.load);
  const [naming, setNaming] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  // Set as the form closes, so the button that opened it takes the keyboard back.
  const returnFocus = useRef(false);

  useEffect(() => {
    if (naming) formRef.current?.querySelector('input')?.focus();
  }, [naming]);

  if (naming) {
    return (
      <div ref={formRef} className={className}>
        <SaveCurrentFilters
          surface="accounts"
          heading={t('accountPicker.nameFilter')}
          current={values}
          saved={saved}
          changedFrom={changedFrom}
          replacement={replacement}
          hidden={hidden}
          onSaved={(row, stillOpen) => {
            put(row);
            setNaming(false);
            if (stillOpen) onSaved?.(row);
          }}
          onOutOfDate={() => void load()}
          onCancel={() => {
            returnFocus.current = true;
            setNaming(false);
          }}
        />
      </div>
    );
  }
  return (
    <button
      ref={(button) => {
        if (!button || !returnFocus.current) return;
        returnFocus.current = false;
        button.focus();
      }}
      type="button"
      onClick={() => setNaming(true)}
      className={cn(
        'flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 sm:min-h-10 dark:text-blue-300 dark:hover:bg-blue-900/30',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
        className,
      )}
    >
      <BookmarkIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
      {t('accountPicker.save')}
    </button>
  );
}

/** Which saved filter the picker is on, with the way to delete it. */
export function SavedAsAccountFilter({
  row,
  onDeleted,
  className = FOOT,
}: {
  row: SavedFilter;
  onDeleted?: () => void;
  /** The line's edge; its own rule above it without one. */
  className?: string;
}) {
  const t = useTranslations('common');
  const remove = useAccountFiltersStore((s) => s.remove);
  const load = useAccountFiltersStore((s) => s.load);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // Called when the server answers, on the accounts chosen by then; nothing to
  // do once another choice has taken this line off the screen.
  const whenDeleted = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    whenDeleted.current = onDeleted;
    return () => {
      whenDeleted.current = undefined;
    };
  }, [onDeleted]);

  const handleDelete = async () => {
    setAsking(false);
    setBusy(true);
    try {
      await savedFiltersApi.delete(row.id);
      toast.success(t('savedFilters.deleted', { name: row.name }));
      // The accounts stay as they are; only the name goes.
      whenDeleted.current?.();
      remove(row.id);
    } catch (cause) {
      toast.error(getErrorMessage(cause, t('savedFilters.deleteFailed')));
      if (listIsOutOfDate(cause)) void load();
      setBusy(false);
    }
  };

  return (
    <div className={cn(className, 'flex min-h-11 items-center gap-3 px-3 text-sm sm:min-h-10')}>
      <p className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300" title={row.name}>
        {t('accountPicker.savedAs', { name: row.name })}
      </p>
      <button
        type="button"
        // Not `disabled`, which would drop the keyboard on the page as the question closes.
        aria-disabled={busy}
        onClick={() => !busy && setAsking(true)}
        className="shrink-0 rounded font-medium text-red-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:no-underline aria-disabled:opacity-50 dark:text-red-400"
      >
        {t('delete')}
      </button>
      <ConfirmDialog
        isOpen={asking}
        overMenu
        title={t('accountPicker.deleteTitle')}
        message={t('accountPicker.deleteMessage', { name: row.name })}
        confirmLabel={t('delete')}
        onConfirm={() => void handleDelete()}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
