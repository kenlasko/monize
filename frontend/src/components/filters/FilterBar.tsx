'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useScrolledPast } from '@/hooks/useScrolledPast';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { useAuthStore } from '@/store/authStore';
import { FilterChip } from './FilterChip';
import { FILTER_BUTTON_ATTR, FiltersButton } from './FiltersButton';
import { SavedFiltersMenu } from './SavedFiltersMenu';
import type { FilterText } from './useFilterText';
import type { SavedFilters } from './useSavedFilters';

/** One applied filter, as the bar and the panel both describe it. */
export interface AppliedFilter extends FilterText {
  onRemove: () => void;
  /** Whether the panel has a section to change it in. */
  editable: boolean;
}

interface FilterBarProps {
  /** The search box, on a surface that has one. */
  search?: ReactNode;
  filters: readonly AppliedFilter[];
  /** How many rows they leave, in words ("87 transactions"); `null` while they are counted. */
  results: string | null;
  /** Whether Clear all has anything to clear (a search counts, and has no chip). */
  canClear: boolean;
  onClearAll: () => void;
  /** Whether the last Clear all, or the last chip taken off, can still be taken back. */
  canUndo: boolean;
  /** The one filter Undo brings back; all of them without it. */
  removedLabel?: string;
  onUndo: () => void;
  /** The filters this person named for the surface, and how to save these. */
  saved: SavedFilters;
  /** A line under the row: how the search was read. */
  note?: ReactNode;
  /** Where the bar stands: on the page, or inside the list's own card. */
  inset?: 'page' | 'card';
}

// On a phone the chips scroll sideways, out over the left edge of what the bar is
// in and fading out before Clear all, which stays where it is.
const CHIPS_TO_THE_EDGE = {
  page: '-ml-(--page-gutter) pl-(--page-gutter)',
  card: '-ml-3 pl-3',
} as const;

const TEXT_BUTTON =
  'inline-flex h-11 shrink-0 items-center rounded-md px-2 text-sm font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-8 dark:text-blue-300 dark:hover:bg-blue-900/30';

/**
 * What the filters have just done, for a screen reader: silent about what the
 * page opened with, and through a count under way, so a change is said once
 * and with its result.
 */
function useSpoken(text: string | null): string {
  const [{ last, spoken }, setSaid] = useState<{ last: string | null; spoken: string }>({
    last: null,
    spoken: '',
  });
  if (text !== null && text !== last) setSaid({ last: text, spoken: last === null ? '' : text });
  return spoken;
}

/**
 * The one row a filtered surface keeps on screen: the search, the button that
 * opens the panel with how many filters apply, and a chip for each of them.
 * Everything else lives in the panel, so a filter added to a surface costs the
 * page nothing until it is used.
 */
export function FilterBar({
  search,
  filters,
  results,
  canClear,
  onClearAll,
  canUndo,
  removedLabel,
  onUndo,
  saved,
  note,
  inset = 'page',
}: FilterBarProps) {
  const t = useTranslations('common');
  const open = useFilterPanelStore((s) => s.open);
  const { openPanel, setAway } = useFilterPanelStore.getState();
  // Saved filters name accounts, so they stay with their owner: nobody acting
  // for them is shown the menu, and the server refuses the request.
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const count = filters.length;

  // Clear all takes its own button away, so the keyboard moves to Undo, which
  // appears in its place, or to Filters when only typed text went and there is
  // nothing to undo. Checked on the render the click causes, whatever changed.
  const clearedHere = useRef(false);
  useEffect(() => {
    if (!clearedHere.current) return;
    clearedHere.current = false;
    (undoRef.current ?? buttonRef.current)?.focus({ preventScroll: true });
  });

  // The pinned header says how many filters are on once this row is out of view.
  const [barRef, scrolledPast] = useScrolledPast<HTMLDivElement>();
  useEffect(() => {
    setAway(scrolledPast ? count : null);
    return () => setAway(null);
  }, [scrolledPast, count, setAway]);

  const undoText = !canUndo
    ? null
    : removedLabel === undefined
      ? t('filters.cleared')
      : t('filters.removed', { label: removedLabel });
  const spoken = useSpoken(
    results === null
      ? null
      : [undoText, count > 0 ? t('filters.applied', { count }) : null, results]
          .filter((part) => part !== null)
          .join(t('filters.separator')),
  );

  return (
    <div ref={barRef} className={`ui-filter-fields ${inset === 'page' ? 'mb-4' : 'px-3 pt-3 sm:px-4'}`}>
      <p role="status" className="sr-only">
        {spoken}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          {/* Gives way where the buttons' words are long and the bar is narrow. */}
          {search && <div className="min-w-0 flex-1 sm:w-72 sm:flex-initial">{search}</div>}
          <div ref={buttonsRef} className="flex shrink-0">
            <FiltersButton
              ref={buttonRef}
              {...{ [FILTER_BUTTON_ATTR]: '' }}
              count={count}
              // Over the line it shares with Saved, which would cut its edge off.
              className={`${isActing ? '' : 'rounded-r-none'} ${open ? 'z-[1]' : ''}`}
            />
            {!isActing && <SavedFiltersMenu saved={saved} anchorRef={buttonsRef} />}
          </div>
          {/* The panel is the last thing in the document, a whole list of rows
              from the button that opened it. */}
          {open && (
            <button
              type="button"
              onClick={() => openPanel()}
              className={`sr-only focus:not-sr-only ${TEXT_BUTTON}`}
            >
              {t('filters.goToPanel')}
            </button>
          )}
        </div>
        {(count > 0 || canClear || canUndo) && (
          // On a phone the chips are one line that scrolls sideways, so a long
          // set of filters never pushes the list off the screen, nor Clear all
          // out of reach.
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:max-w-full sm:flex-wrap">
            {count > 0 && (
              <ul
                className={`flex min-w-0 items-center gap-2 overflow-x-auto py-0.5 pr-5 scrollbar-hide max-sm:mask-r-from-[calc(100%-1.25rem)] sm:contents ${CHIPS_TO_THE_EDGE[inset]}`}
                aria-label={t('filters.applied', { count })}
              >
                {filters.map((filter) => (
                  <FilterChip
                    key={filter.name}
                    label={filter.label}
                    value={filter.value}
                    full={filter.full}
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
                <span className="shrink-0 text-sm text-gray-600 dark:text-gray-300">{undoText}</span>
                <button
                  ref={undoRef}
                  type="button"
                  onClick={() => {
                    onUndo();
                    // Undo takes itself away as well.
                    buttonRef.current?.focus({ preventScroll: true });
                  }}
                  className={TEXT_BUTTON}
                >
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
