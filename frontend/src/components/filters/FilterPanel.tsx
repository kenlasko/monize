'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useIsBelowDesktop } from '@/hooks/useIsMobile';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { useHelpStore } from '@/store/helpStore';
import { FILTER_BUTTON_ATTR } from './FiltersButton';
import { FilterPanelSave } from './FilterPanelSave';
import { FILTER_SECTION_ATTR } from './FilterSection';
import type { AccountsToSave } from './usePanelAccountFilters';
import type { SavedFilters } from './useSavedFilters';

/**
 * Marks the rows the filters are for, which the sheet's button takes the reader
 * to: on a phone a chart can stand between the filters and the list.
 */
export const FILTER_RESULTS = {
  'data-filter-results': '',
  tabIndex: -1,
} as const;

/** Bring the rows up under the app header, unless they are in view as it is. */
function showResults(rows: HTMLElement) {
  rows.focus({ preventScroll: true });
  const { top } = rows.getBoundingClientRect();
  if (top < 0 || top > window.innerHeight / 2) rows.scrollIntoView({ block: 'start' });
}

/**
 * Scroll the panel, and never the page, until an unfolded section can be used:
 * as little as shows all of it, and no further than its own header.
 */
function reveal(scroller: HTMLElement, header: HTMLElement) {
  const { top, bottom } = scroller.getBoundingClientRect();
  const above = header.getBoundingClientRect().top - top;
  const below = (header.closest('section') ?? header).getBoundingClientRect().bottom - bottom;
  if (above < 0) scroller.scrollTop += above;
  else if (below > 0) scroller.scrollTop += Math.min(below, above);
}

interface FilterPanelProps {
  canClear: boolean;
  onClearAll: () => void;
  /** The sheet's button that closes it: "Show 14 transactions". */
  doneLabel: string;
  /** How many rows match, in words, for the docked panel; `null` while they are counted. */
  results: string | null;
  /** The surface's saved filters, the same as its `FilterBar`'s. */
  saved: SavedFilters;
  /** The accounts chosen, where they can be saved by themselves (`usePanelAccountFilters`). */
  accounts?: AccountsToSave | null;
  /** The `FilterSection`s, in order. */
  children: ReactNode;
}

/**
 * A surface's filters, docked at the right edge while the reader works with
 * the list beside them; a bottom sheet over a scrim below `lg`, where the page
 * has no room to give it.
 *
 * Every change applies at once, so there is nothing to submit. Docked it is a
 * non-modal region: the list stays usable, and Escape is the panel's only
 * while the keyboard is in it. It shares the right edge with the help panel
 * and the assistant, so opening one closes the others. It belongs to the page
 * and not to the app, so it hangs below the app header and follows it as it
 * slides away, and stands on the tab bar where one is drawn.
 *
 * Portalled to the document: the page is drawn inside the swipe container,
 * whose transform would otherwise make `fixed` relative to it.
 */
export function FilterPanel(props: FilterPanelProps) {
  const open = useFilterPanelStore((s) => s.open);
  const helpOpen = useHelpStore((s) => s.open);
  // The screen that owns the filters is leaving, and its panel with it.
  useEffect(() => () => useFilterPanelStore.getState().close(), []);
  useEffect(() => {
    if (helpOpen) useFilterPanelStore.getState().close();
  }, [helpOpen]);
  useEffect(() => {
    if (open) useHelpStore.getState().close();
  }, [open]);
  return open ? createPortal(<FilterPanelSheet {...props} />, document.body) : null;
}

function FilterPanelSheet({
  canClear,
  onClearAll,
  doneLabel,
  results,
  saved,
  accounts,
  children,
}: FilterPanelProps) {
  const t = useTranslations('common');
  // The page makes room for the panel from `lg` (`SwipeShell`); narrower, it
  // would stand over the list and the bar that opened it, so it is a sheet.
  const isSheet = useIsBelowDesktop();
  const sections = useFilterPanelStore((s) => s.sections);
  const asked = useFilterPanelStore((s) => s.asked);
  const { close, setNoMatchSlot } = useFilterPanelStore.getState();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusTrap(panelRef, isSheet);

  // The page behind the scrim stays where it is.
  useEffect(() => {
    if (!isSheet) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isSheet]);

  // Focus enters the panel as it opens and goes back to what opened it when
  // the reader closes it from inside; a chip taken off meanwhile is gone, and
  // the Filters button beside it stands in for it. Closed by opening help or the assistant,
  // it stays with what the reader just used. The opener is read while the panel
  // first renders: the section a chip opened focuses its own search box before
  // this effect runs, and keeps it.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const ownCloseRef = useRef(false);
  const doneRef = useRef(false);
  useEffect(
    () => () => {
      if (!ownCloseRef.current) return;
      const rows = doneRef.current
        ? document.querySelector<HTMLElement>('[data-filter-results]')
        : null;
      if (rows) {
        showResults(rows);
        return;
      }
      const target = opener?.isConnected
        ? opener
        : document.querySelector<HTMLElement>(`[${FILTER_BUTTON_ATTR}]`);
      target?.focus();
    },
    [opener],
  );
  const closeByReader = () => {
    ownCloseRef.current = true;
    close();
  };

  // A section just unfolded may have what is in it below the fold.
  const unfoldedRef = useRef<readonly string[]>([]);
  useEffect(() => {
    const added = sections.find((name) => !unfoldedRef.current.includes(name));
    unfoldedRef.current = sections;
    const scroller = scrollerRef.current;
    const header = scroller?.querySelector<HTMLElement>(`[${FILTER_SECTION_ATTR}="${added}"]`);
    if (scroller && header) reveal(scroller, header);
  }, [sections]);

  // Asked for from outside, the panel takes the keyboard, also when it is open
  // already: on the section named, whose own search box may have it by now.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const header = asked?.section
      ? scroller?.querySelector<HTMLElement>(`[${FILTER_SECTION_ATTR}="${asked.section}"]`)
      : null;
    if (scroller && header) {
      reveal(scroller, header);
      if (!header.closest('section')?.contains(document.activeElement)) {
        header.focus({ preventScroll: true });
      }
    } else if (!panelRef.current?.contains(document.activeElement)) {
      titleRef.current?.focus({ preventScroll: true });
    }
  }, [asked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const active = document.activeElement as HTMLElement | null;
      if (!isSheet && !panelRef.current?.contains(active)) return;
      const other = active?.closest('[role="dialog"]');
      if (other && other !== panelRef.current) return;
      ownCloseRef.current = true;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, isSheet]);

  return (
    <>
      {isSheet && (
        <div className="fixed inset-0 z-40 bg-black/40" aria-hidden="true" onClick={closeByReader} />
      )}
      <div
        ref={panelRef}
        role={isSheet ? 'dialog' : 'region'}
        aria-modal={isSheet || undefined}
        aria-label={t('filters.title')}
        className={
          isSheet
            ? 'ui-help-sheet ui-filter-fields fixed inset-x-0 bottom-0 z-40 mx-auto flex h-[85dvh] flex-col rounded-t-2xl border-t border-gray-200 bg-white shadow-2xl sm:max-w-2xl sm:border-x dark:border-gray-700 dark:bg-gray-800'
            : 'ui-help-sheet ui-filter-fields fixed top-[calc(4rem+env(safe-area-inset-top)-var(--app-header-offset,0px))] right-0 bottom-0 max-xl:bottom-[calc(var(--tab-bar-space)+env(safe-area-inset-bottom))] z-30 flex w-94 max-w-full flex-col border-l border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
        }
      >
        <div className="flex h-14 shrink-0 items-center gap-1 border-b border-gray-200 pr-2 pl-4 sm:pr-3 sm:pl-5 dark:border-gray-700">
          <div className="min-w-0 flex-1">
            <h2
              ref={titleRef}
              tabIndex={-1}
              className="ui-help-title truncate rounded-sm text-base leading-5 font-semibold text-gray-900 outline-none dark:text-gray-100"
            >
              {t('filters.title')}
            </h2>
            {/* The sheet's own button says it. */}
            {!isSheet && (
              <p className="min-h-4 truncate text-xs text-gray-600 dark:text-gray-300">{results}</p>
            )}
          </div>
          {canClear && (
            <button
              type="button"
              onClick={() => {
                onClearAll();
                titleRef.current?.focus({ preventScroll: true });
              }}
              className="inline-flex h-11 items-center rounded-md px-2 text-sm font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-9 dark:text-blue-300 dark:hover:bg-blue-900/30"
            >
              {t('filters.clearAll')}
            </button>
          )}
          <button
            type="button"
            onClick={closeByReader}
            aria-label={t('filters.close')}
            title={t('filters.close')}
            className={`flex h-11 w-11 items-center justify-center rounded-md text-gray-500 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-9 sm:w-9 dark:text-gray-400 dark:hover:text-gray-200 ${HOVER_ROW_ON_CARD}`}
          >
            <XMarkIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
        <FilterPanelSave
          saved={saved}
          accounts={accounts}
          onSaved={() => titleRef.current?.focus({ preventScroll: true })}
        />
        {isSheet && (
          <div className="shrink-0 border-t border-gray-200 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-gray-700">
            {/* `NoMatches` says here which filter to take off, over the list it stands in. */}
            <div ref={setNoMatchSlot} />
            <Button
              className="h-11 w-full"
              onClick={() => {
                doneRef.current = true;
                closeByReader();
              }}
            >
              {doneLabel}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
