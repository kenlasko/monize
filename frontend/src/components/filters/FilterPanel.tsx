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
import { FILTER_BUTTON_ATTR } from './FilterBar';
import { FilterPanelSave } from './FilterPanelSave';
import { FILTER_SECTION_ATTR } from './FilterSection';
import type { SavedFilters } from './useSavedFilters';

interface FilterPanelProps {
  canClear: boolean;
  onClearAll: () => void;
  /** The sheet's button that closes it: "Show 14 transactions". */
  doneLabel: string;
  /** The surface's saved filters, the same as its `FilterBar`'s. */
  saved: SavedFilters;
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

function FilterPanelSheet({ canClear, onClearAll, doneLabel, saved, children }: FilterPanelProps) {
  const t = useTranslations('common');
  // The page makes room for the panel from `lg` (`SwipeShell`); narrower, it
  // would stand over the list and the bar that opened it, so it is a sheet.
  const isSheet = useIsBelowDesktop();
  const section = useFilterPanelStore((s) => s.section);
  const { close } = useFilterPanelStore.getState();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusTrap(panelRef, isSheet);

  // Focus enters the panel as it opens and goes back to what opened it when
  // the reader closes it from inside; a chip taken off meanwhile is gone, and
  // the Filters button beside it stands in for it. Closed by opening help or the assistant,
  // it stays with what the reader just used. The opener is read while the panel
  // first renders: the section a chip opened focuses its own search box before
  // this effect runs, and keeps it.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const ownCloseRef = useRef(false);
  useEffect(() => {
    if (!panelRef.current?.contains(document.activeElement)) {
      titleRef.current?.focus({ preventScroll: true });
    }
    return () => {
      if (!ownCloseRef.current) return;
      const target = opener?.isConnected
        ? opener
        : document.querySelector<HTMLElement>(`[${FILTER_BUTTON_ATTR}]`);
      target?.focus();
    };
  }, [opener]);
  const closeByReader = () => {
    ownCloseRef.current = true;
    close();
  };

  // A section a chip opened may be below the fold. The panel's own scroller
  // moves, never `scrollIntoView`, which would move the page as well.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !section) return;
    const header = scroller.querySelector<HTMLElement>(`[${FILTER_SECTION_ATTR}="${section}"]`);
    if (!header) return;
    const headerTop = header.getBoundingClientRect().top;
    const { top, bottom } = scroller.getBoundingClientRect();
    if (headerTop < top || headerTop > bottom - 200) scroller.scrollTop += headerTop - top;
  }, [section]);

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
            ? 'ui-help-sheet fixed inset-x-0 bottom-0 z-40 mx-auto flex h-[85dvh] flex-col rounded-t-2xl border-t border-gray-200 bg-white shadow-2xl sm:max-w-2xl sm:border-x dark:border-gray-700 dark:bg-gray-800'
            : 'ui-help-sheet fixed top-[calc(4rem+env(safe-area-inset-top)-var(--app-header-offset,0px))] right-0 bottom-0 max-xl:bottom-[calc(var(--tab-bar-space)+env(safe-area-inset-bottom))] z-30 flex w-94 max-w-full flex-col border-l border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
        }
      >
        <div className="flex h-14 shrink-0 items-center gap-1 border-b border-gray-200 pr-2 pl-4 sm:pr-3 sm:pl-5 dark:border-gray-700">
          <h2
            ref={titleRef}
            tabIndex={-1}
            className="ui-help-title min-w-0 flex-1 truncate rounded-sm text-base font-semibold text-gray-900 outline-none dark:text-gray-100"
          >
            {t('filters.title')}
          </h2>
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
          onSaved={() => titleRef.current?.focus({ preventScroll: true })}
        />
        {isSheet && (
          <div className="shrink-0 border-t border-gray-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-gray-700">
            <Button className="h-11 w-full" onClick={closeByReader}>
              {doneLabel}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
