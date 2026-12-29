'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { StarIcon } from '@heroicons/react/20/solid';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import { orderAccountsForPicker } from '@/lib/account-utils';
import type { Account } from '@/types/account';

interface FavouriteAccountsRowProps {
  /** The accounts the Accounts filter offers; the starred ones get a button. */
  accounts: readonly Account[];
  /** The accounts the list is narrowed to. */
  selectedIds: readonly string[];
  /** Narrow the list to this account alone. */
  onSwitchAccount: (accountId: string) => void;
  /** Back to every account. */
  onShowAll: () => void;
}

const PILL =
  'inline-flex h-11 max-w-60 shrink-0 items-center gap-2 rounded-full border pl-2 pr-3.5 text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 sm:h-8 sm:pl-1.5 sm:pr-3 dark:focus-visible:ring-offset-gray-900';

// The accent is the palette's blue ramp, so the pressed account follows the
// colour theme. The 600 step in both modes: white text on the 500 step falls
// short of 4.5:1 in 11 of the 18 dark palettes. The lighter edge keeps the
// pill visible where the accent is close to the dark page (MS Money).
const PRESSED = 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700 dark:border-blue-400';
const NOT_PRESSED =
  'border-gray-300 bg-white text-gray-700 hover:border-blue-400 hover:bg-blue-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:border-blue-500 dark:hover:bg-blue-900/30';

/**
 * The starred accounts, one button each, above the filter bar: one click shows
 * that account alone, a second one every account again. Choosing an account in
 * the search box or the panel adds it to the filter; this switches. Every
 * other filter stays as it is.
 */
export function FavouriteAccountsRow({
  accounts,
  selectedIds,
  onSwitchAccount,
  onShowAll,
}: FavouriteAccountsRowProps) {
  const ta = useTranslations('accountDetail');
  const accountIcon = useAccountPickerIcon();
  const { favourites } = useMemo(() => orderAccountsForPicker(accounts), [accounts]);
  const rowRef = useRef<HTMLDivElement>(null);

  // On a phone the row scrolls sideways. The account in force is brought into
  // it by moving the row alone: `scrollIntoView` would move the page as well,
  // which has a reading position of its own. Only when the selection or the
  // buttons change: a reload of the same accounts leaves the row where the
  // reader swiped it.
  const selection = selectedIds.join();
  const offered = favourites.map((account) => account.id).join();
  useEffect(() => {
    const row = rowRef.current;
    const pressed = row?.querySelector('[aria-pressed="true"]');
    if (!row || !pressed) return;
    const edges = row.getBoundingClientRect();
    const pill = pressed.getBoundingClientRect();
    if (pill.left < edges.left || pill.right > edges.right) {
      row.scrollLeft += pill.left - edges.left - (edges.width - pill.width) / 2;
    }
  }, [selection, offered]);

  if (favourites.length === 0) return null;

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={ta('header.switchFavourites')}
      className="-mx-(--page-gutter) mb-3 flex items-center gap-2 overflow-x-auto px-(--page-gutter) py-1 scrollbar-hide sm:mx-0 sm:flex-wrap sm:overflow-visible sm:p-0"
    >
      <StarIcon className="h-5 w-5 shrink-0 text-yellow-500" aria-hidden="true" />
      {favourites.map((account) => {
        const pressed = selectedIds.includes(account.id);
        return (
          <button
            key={account.id}
            type="button"
            aria-pressed={pressed}
            title={account.name}
            onClick={() =>
              pressed && selectedIds.length === 1 ? onShowAll() : onSwitchAccount(account.id)
            }
            className={`${PILL} ${pressed ? PRESSED : NOT_PRESSED}`}
          >
            {/* The logo's own text is the bank's name, which the button is not. */}
            <span className="flex shrink-0" aria-hidden="true">
              {accountIcon(account)}
            </span>
            <span className="truncate">{account.name}</span>
          </button>
        );
      })}
    </div>
  );
}
