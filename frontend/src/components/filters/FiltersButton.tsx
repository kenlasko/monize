'use client';

import { forwardRef } from 'react';
import { useTranslations } from 'next-intl';
import { FunnelIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { cn } from '@/lib/utils';
import { useFilterPanelStore } from '@/store/filterPanelStore';

/** Marks the button the panel gives the keyboard back to when what opened it is gone. */
export const FILTER_BUTTON_ATTR = 'data-filter-button';

interface FiltersButtonProps {
  /** How many filters are on. */
  count: number;
  /** The icon and the count alone, for a phone's header. */
  compact?: boolean;
  className?: string;
}

/** Opens and closes the filter panel, and says how many filters are on. */
export const FiltersButton = forwardRef<HTMLButtonElement, FiltersButtonProps>(function FiltersButton(
  { count, compact = false, className, ...marker },
  ref,
) {
  const t = useTranslations('common');
  const { formatNumber } = useNumberFormat();
  const open = useFilterPanelStore((s) => s.open);
  const { openPanel, close } = useFilterPanelStore.getState();
  return (
    <Button
      ref={ref}
      {...marker}
      type="button"
      variant="outline"
      size="sm"
      onClick={() => (open ? close() : openPanel())}
      aria-expanded={open}
      className={cn(
        'h-11 shrink-0 gap-2 focus-visible:z-10 sm:h-10',
        compact && 'px-2',
        // Down while the panel it opened is there, as a pressed choice is.
        open &&
          'border-blue-600 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-900/30 dark:text-blue-200 dark:hover:bg-blue-900/50',
        className,
      )}
    >
      <FunnelIcon
        className={cn('h-5 w-5', !open && 'text-gray-500 dark:text-gray-400')}
        aria-hidden="true"
      />
      <span className={compact ? 'sr-only' : undefined}>{t('filters.title')}</span>
      {count > 0 && (
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-xs font-semibold text-white">
          <span aria-hidden="true">{formatNumber(count, 0)}</span>
          <span className="sr-only">{t('filters.applied', { count })}</span>
        </span>
      )}
    </Button>
  );
});
