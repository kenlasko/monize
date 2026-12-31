'use client';

import { useTranslations } from 'next-intl';
import { CheckIcon } from '@heroicons/react/20/solid';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { contentOfSaved, matchingAccountIds, type OfferedAccount } from '@/lib/account-choice';
import type { SavedFilter } from '@/lib/saved-filters';
import { cn } from '@/lib/utils';

/** The saved account filters, one line each: press one to put it on, press it again to take it off. */
export function SavedAccountFilterRows({
  rows,
  inForceId,
  offered,
  needsMatch,
  onPress,
  className = 'mb-1 border-b border-gray-200 pb-1 dark:border-gray-700',
}: {
  rows: readonly SavedFilter[];
  inForceId: string | undefined;
  offered: readonly OfferedAccount[];
  /** A filter none of the accounts here match cannot be put on. */
  needsMatch: boolean;
  onPress: (row: SavedFilter) => void;
  /** The list's edge; a rule under it without one. */
  className?: string;
}) {
  const t = useTranslations('common');
  if (rows.length === 0) return null;
  return (
    <ul
      aria-label={t('accountPicker.savedFilters')}
      className={className}
    >
      {rows.map((row) => {
        const on = row.id === inForceId;
        const count = matchingAccountIds(contentOfSaved(row.filters), offered).length;
        return (
          <li key={row.id}>
            <button
              type="button"
              aria-pressed={on}
              disabled={needsMatch && count === 0 && !on}
              onClick={() => onPress(row)}
              className={cn(
                'flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-900 sm:min-h-9 dark:text-gray-100',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500',
                'disabled:cursor-not-allowed disabled:opacity-50',
                on ? 'bg-blue-50 dark:bg-blue-900/30' : HOVER_ROW_ON_CARD,
              )}
            >
              <BookmarkIcon className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate" title={row.name}>
                {row.name}
              </span>
              {on && (
                <CheckIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              )}
              {/* Nothing on offer is accounts not read yet, not a filter that matches none. */}
              {offered.length > 0 && (
                <span className="shrink-0 text-xs text-gray-600 dark:text-gray-300">
                  {t('accountPicker.accountCount', { count })}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
