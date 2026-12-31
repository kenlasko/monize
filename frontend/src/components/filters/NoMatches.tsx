'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { FunnelIcon } from '@heroicons/react/24/outline';
import type { AppliedFilter } from '@/components/filters/FilterBar';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { createLogger } from '@/lib/logger';
import { useFilterPanelStore } from '@/store/filterPanelStore';

const logger = createLogger('NoMatches');

/** A way out of an empty result: one filter to take off, and what comes back. */
export interface FilterRemoval extends Pick<AppliedFilter, 'name' | 'label' | 'onRemove'> {
  /** How many rows match without it. */
  count: () => Promise<number>;
}

/** The sheet is for the filters; the likeliest few leave them their room. */
const OFFERED_IN_SHEET = 3;

const LINK =
  'rounded text-sm font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300';

/**
 * What a list shows when its filters match nothing: which one to take off,
 * with how many rows each would bring back. A filter that would
 * bring back none is left out, once that is known; a count that could not be
 * read leaves its filter offered without a number.
 *
 * The phone's filter sheet covers the list, so while it is open the same way out
 * stands above the button that closes it.
 */
export function NoMatches({
  removals,
  requestKey,
  onClearAll,
  words,
}: {
  removals: FilterRemoval[];
  /** Changes with the filters, so counts are never shown for others. */
  requestKey: string;
  onClearAll: () => void;
  /** What the list's rows are called; transactions without it. */
  words?: { title: string; body: string; count: (count: number) => string };
}) {
  const t = useTranslations('transactions');
  const slot = useFilterPanelStore((s) => s.noMatchSlot);
  const [counted, setCounted] = useState<{ key: string; counts: Record<string, number | null> }>();

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      removals.map((removal) =>
        removal.count().then(
          (count): [string, number | null] => [removal.name, count],
          (error): [string, number | null] => {
            logger.error('Failed to count the rows without a filter:', error);
            return [removal.name, null];
          },
        ),
      ),
    ).then((entries) => {
      if (!cancelled) setCounted({ key: requestKey, counts: Object.fromEntries(entries) });
    });
    return () => {
      cancelled = true;
    };
    // The removals are rebuilt every render; the key names what they count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const counts = counted?.key === requestKey ? counted.counts : undefined;
  const offered = counts
    ? removals
        .filter(({ name }) => counts[name] !== 0)
        .sort((a, b) => (counts[b.name] ?? 0) - (counts[a.name] ?? 0))
    : removals;

  // Two filters that exclude each other: neither is the way back by itself.
  const several = counts !== undefined && offered.length === 0 && removals.length > 1;

  const removeText = ({ name, label }: FilterRemoval) =>
    name === 'search' ? t('list.noMatch.removeSearch') : t('list.noMatch.remove', { label });
  const countText = (name: string) => {
    const count = counts?.[name];
    if (typeof count !== 'number') return '';
    return words?.count(count) ?? t('list.noMatch.count', { count });
  };

  const inSheet = slot && (several || offered.length > 0) && (
    <div className="pb-3 text-sm text-gray-700 dark:text-gray-200">
      <p>{several ? t('list.noMatch.several') : (words?.body ?? t('list.noMatch.body'))}</p>
      <ul>
        {offered.slice(0, OFFERED_IN_SHEET).map((removal) => (
          <li key={removal.name}>
            <button
              type="button"
              onClick={() => {
                removal.onRemove();
                // The button goes with the filter; the sheet keeps the keyboard.
                slot.closest('[role="dialog"]')?.querySelector<HTMLElement>('h2')?.focus();
              }}
              className={`${LINK} flex min-h-11 w-full items-center justify-between gap-4 text-left`}
            >
              {removeText(removal)}{' '}
              <span className="font-normal text-gray-600 tabular-nums dark:text-gray-300">
                {countText(removal.name)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <>
      {inSheet && createPortal(inSheet, slot)}
      <EmptyState
        icon={<FunnelIcon />}
        title={words?.title ?? t('list.noMatch.title')}
        description={
          <>
            {several && <p>{t('list.noMatch.several')}</p>}
            {offered.length > 0 && (
              <>
                <p>{words?.body ?? t('list.noMatch.body')}</p>
                <ul className="mt-3 inline-grid grid-cols-[auto_auto] gap-x-8 gap-y-2 text-left">
                  {offered.map((removal) => (
                    <li
                      key={removal.name}
                      className="col-span-2 grid min-h-6 grid-cols-subgrid items-baseline"
                    >
                      <button
                        type="button"
                        onClick={removal.onRemove}
                        className={`${LINK} text-left`}
                      >
                        {removeText(removal)}
                      </button>
                      <span className="tabular-nums">{countText(removal.name)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        }
        action={
          <Button variant="outline" onClick={onClearAll}>
            {t('list.noMatch.clearAll')}
          </Button>
        }
      />
    </>
  );
}
