'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { FunnelIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { FilterChip } from './FilterChip';

/** One applied filter, as the bar and the panel both describe it. */
export interface AppliedFilter {
  name: string;
  label: string;
  value: string;
  onRemove: () => void;
  /** Whether the panel has a section to change it in. */
  editable: boolean;
}

interface FilterBarProps {
  /** The search box, on a surface that has one. */
  search?: ReactNode;
  filters: readonly AppliedFilter[];
  /** Whether Clear all has anything to clear (a search counts, and has no chip). */
  canClear: boolean;
  onClearAll: () => void;
  /** Whether the last Clear all can still be taken back. */
  canUndo: boolean;
  onUndo: () => void;
  /** A line under the row: how the search was read. */
  note?: ReactNode;
}

const TEXT_BUTTON =
  'inline-flex h-11 shrink-0 items-center rounded-md px-2 text-sm font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-8 dark:text-blue-300 dark:hover:bg-blue-900/30';

/**
 * The one row a filtered surface keeps on screen: the search, the button that
 * opens the panel with how many filters apply, and a chip for each of them.
 * Everything else lives in the panel, so a filter added to a surface costs the
 * page nothing until it is used.
 */
export function FilterBar({
  search,
  filters,
  canClear,
  onClearAll,
  canUndo,
  onUndo,
  note,
}: FilterBarProps) {
  const t = useTranslations('common');
  const { formatNumber } = useNumberFormat();
  const open = useFilterPanelStore((s) => s.open);
  const { openPanel, close } = useFilterPanelStore.getState();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const count = filters.length;

  // Clear all takes its own button away, so the keyboard moves to Undo, which
  // appears in its place.
  const clearedHere = useRef(false);
  useEffect(() => {
    if (canUndo && clearedHere.current) undoRef.current?.focus();
    clearedHere.current = false;
  }, [canUndo]);

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-full items-center gap-2 sm:w-auto">
          {search && <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">{search}</div>}
          <Button
            ref={buttonRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => (open ? close() : openPanel())}
            aria-expanded={open}
            className="h-11 shrink-0 gap-2 sm:h-10"
          >
            <FunnelIcon className="h-5 w-5 text-gray-500 dark:text-gray-400" aria-hidden="true" />
            {t('filters.title')}
            {count > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-xs font-semibold text-white">
                <span aria-hidden="true">{formatNumber(count, 0)}</span>
                <span className="sr-only">{t('filters.applied', { count })}</span>
              </span>
            )}
          </Button>
        </div>
        {(count > 0 || canClear || canUndo) && (
          // On a phone the chips are one line that scrolls sideways, so a long
          // set of filters never pushes the list off the screen.
          <div className="-mx-(--page-gutter) flex max-w-[100vw] min-w-0 items-center gap-2 overflow-x-auto px-(--page-gutter) py-0.5 scrollbar-hide sm:mx-0 sm:max-w-full sm:flex-wrap sm:overflow-visible sm:p-0">
            {count > 0 && (
              <ul className="contents" aria-label={t('filters.applied', { count })}>
                {filters.map((filter) => (
                  <FilterChip
                    key={filter.name}
                    label={filter.label}
                    value={filter.value}
                    onEdit={filter.editable ? () => openPanel(filter.name) : undefined}
                    onRemove={() => {
                      filter.onRemove();
                      // The chip and its button are about to go; keep the
                      // keyboard in the bar.
                      buttonRef.current?.focus({ preventScroll: true });
                    }}
                  />
                ))}
              </ul>
            )}
            {canClear && (
              <button
                type="button"
                onClick={() => {
                  clearedHere.current = true;
                  onClearAll();
                }}
                className={TEXT_BUTTON}
              >
                {t('filters.clearAll')}
              </button>
            )}
            {canUndo && (
              <>
                <span role="status" className="shrink-0 text-sm text-gray-600 dark:text-gray-300">
                  {t('filters.cleared')}
                </span>
                <button ref={undoRef} type="button" onClick={onUndo} className={TEXT_BUTTON}>
                  {t('filters.undo')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {note}
    </div>
  );
}
