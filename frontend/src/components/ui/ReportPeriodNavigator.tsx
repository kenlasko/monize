'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { cn } from '@/lib/utils';
import { useClickOutside } from '@/hooks/useClickOutside';
import { MENU_ENTER_CLASS, MENU_ORIGIN_LEFT } from '@/components/ui/menu-motion';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import type { ReportPeriodNav } from '@/hooks/useReportPeriod';

interface ReportPeriodNavigatorProps {
  nav: ReportPeriodNav;
  size?: 'sm' | 'md';
  /** Stretch to the row's height (`DateRangeSelector`'s `fillRowHeight`). */
  fillRowHeight?: boolean;
}

const CHEVRON_CLASS =
  'flex items-center justify-center px-2 text-gray-600 dark:text-gray-300 transition-colors motion-reduce:transition-none hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/** The gap the list keeps from the window's edges, in px. */
const VIEWPORT_MARGIN = 8;
/** The list's height floor (`max-h-72`, 18rem), in px. */
const MIN_LIST_HEIGHT = 288;

// `block`, not a button's own inline-block: the list is sized to its content
// (`min-w-max`), and inline-block options measure as one line side by side,
// which made the list several hundred pixels wider than its longest period.
const OPTION_CLASS = `block w-full px-4 py-2 text-left text-sm whitespace-nowrap ${HOVER_ROW_ON_CARD} focus-visible:outline-none focus-visible:bg-gray-100 dark:focus-visible:bg-gray-700`;

/**
 * `< Sep - Nov 2026 >`: the chevrons step a report's period back and forward,
 * and the caption between them opens a list of earlier periods. There is no
 * period after today's, so the forward chevron is disabled on the current one.
 */
export function ReportPeriodNavigator({ nav, size = 'md', fillRowHeight = false }: ReportPeriodNavigatorProps) {
  const t = useTranslations('common');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setIsOpen(false), []);
  useClickOutside(containerRef, close, {
    enabled: isOpen,
    onEscape: () => {
      close();
      triggerRef.current?.focus();
    },
  });

  // Fit the list to the window before it paints. It is as tall as the room
  // below it allows, so a long list scrolls only when it must (never shorter
  // than its 18rem floor, where the page scrolls instead). It hangs from the
  // selector's left edge, so near the right of the screen it slides left by
  // exactly what it would overflow, never past the left margin. The list
  // mounts fresh on every open, so both are measured from its natural place.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!isOpen || !list) return;
    const rect = list.getBoundingClientRect();
    const room = window.innerHeight - rect.top - VIEWPORT_MARGIN;
    if (room > MIN_LIST_HEIGHT) list.style.maxHeight = `${room}px`;
    const overflow = rect.right - (document.documentElement.clientWidth - VIEWPORT_MARGIN);
    if (overflow <= 0) return;
    const shift = Math.min(overflow, Math.max(0, rect.left - VIEWPORT_MARGIN));
    list.style.marginLeft = `-${shift}px`;
  }, [isOpen]);

  // Bring the selected period into view, and focus it, when the list opens.
  useEffect(() => {
    if (!isOpen) return;
    selectedRef.current?.scrollIntoView?.({ block: 'nearest' });
    selectedRef.current?.focus();
  }, [isOpen]);

  const choose = (offset: number) => {
    close();
    nav.onOffsetChange(offset);
    triggerRef.current?.focus();
  };

  const textClass = size === 'sm' ? 'text-xs py-1' : 'text-sm py-1.5';

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full sm:w-auto', fillRowHeight && 'flex')}
      data-testid="report-period-navigator"
    >
      <div className="flex h-full items-stretch rounded-md bg-gray-100 dark:bg-gray-700 overflow-hidden">
        <button
          type="button"
          className={cn(CHEVRON_CLASS, 'rounded-l-md')}
          onClick={() => nav.onOffsetChange(nav.offset - 1)}
          disabled={nav.canStepBack === false}
          aria-label={t('dateRange.previousPeriod')}
          title={t('dateRange.previousPeriod')}
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            if (!isOpen) nav.onOpen?.();
            setIsOpen(!isOpen);
          }}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={t('dateRange.choosePeriod', { period: nav.label })}
          className={cn(
            textClass,
            'flex flex-1 items-center justify-center gap-1.5 px-3 font-medium whitespace-nowrap text-gray-900 dark:text-gray-100 transition-colors motion-reduce:transition-none hover:bg-gray-200 dark:hover:bg-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
          )}
        >
          <span>{nav.label}</span>
          <ChevronDownIcon
            className={cn('h-3 w-3 transition-transform motion-reduce:transition-none', isOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          className={cn(CHEVRON_CLASS, 'rounded-r-md')}
          onClick={() => nav.onOffsetChange(nav.offset + 1)}
          disabled={nav.offset >= 0}
          aria-label={t('dateRange.nextPeriod')}
          title={t('dateRange.nextPeriod')}
        >
          <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {isOpen && (
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('dateRange.periods')}
          className={cn(
            'absolute left-0 top-full mt-1 z-50 max-h-72 w-full min-w-max overflow-y-auto rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg',
            MENU_ENTER_CLASS,
            MENU_ORIGIN_LEFT,
          )}
        >
          {nav.choices.map((choice) => {
            const selected = choice.offset === nav.offset;
            return (
              <button
                key={choice.offset}
                ref={selected ? selectedRef : undefined}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => choose(choice.offset)}
                className={cn(
                  OPTION_CLASS,
                  selected
                    ? 'font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30'
                    : 'text-gray-700 dark:text-gray-300',
                )}
              >
                {choice.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
