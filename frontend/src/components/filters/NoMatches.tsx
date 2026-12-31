'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FunnelIcon } from '@heroicons/react/24/outline';
import type { AppliedFilter } from '@/components/filters/FilterBar';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { createLogger } from '@/lib/logger';

const logger = createLogger('NoMatches');

/** A way out of an empty result: one filter to take off, and what comes back. */
export interface FilterRemoval extends Pick<AppliedFilter, 'name' | 'label' | 'onRemove'> {
  /** How many rows match without it. */
  count: () => Promise<number>;
}

const LINK =
  'rounded text-sm font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300';

/**
 * What a list shows when its filters match nothing: which one to take off,
 * with how many rows each would bring back. A filter that would
 * bring back none is left out, once that is known; a count that could not be
 * read leaves its filter offered without a number.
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

  return (
    <EmptyState
      icon={<FunnelIcon />}
      title={words?.title ?? t('list.noMatch.title')}
      description={
        <>
          {offered.length > 0 && (
            <>
              <p>{words?.body ?? t('list.noMatch.body')}</p>
              <ul className="mt-3 inline-grid grid-cols-[auto_auto] gap-x-8 gap-y-2 text-left">
                {offered.map(({ name, label, onRemove }) => {
                  const count = counts?.[name];
                  return (
                    <li key={name} className="col-span-2 grid min-h-6 grid-cols-subgrid items-baseline">
                      <button type="button" onClick={onRemove} className={`${LINK} text-left`}>
                        {name === 'search' ? t('list.noMatch.removeSearch') : t('list.noMatch.remove', { label })}
                      </button>
                      <span className="tabular-nums">
                        {typeof count !== 'number'
                          ? ''
                          : (words?.count(count) ?? t('list.noMatch.count', { count }))}
                      </span>
                    </li>
                  );
                })}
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
  );
}
