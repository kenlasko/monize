'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useClickOutside } from '@/hooks/useClickOutside';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useFinancialToday } from '@/hooks/useFinancialToday';

interface CalendarPopoverProps {
  /** Currently selected date in YYYY-MM-DD format */
  value: string;
  /** Called when a date is picked */
  onSelect: (date: string) => void;
  /** Called when the popover should close */
  onClose: () => void;
  /** Anchor element to position relative to */
  anchorRef: React.RefObject<HTMLElement | null>;
}

// Approximate rendered height of the fixed-size calendar, used only to decide
// whether to open below the field or flip above it near the page bottom.
const POPOVER_HEIGHT = 340;

function toIso(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number): number {
  return new Date(year, month, 1).getDay();
}

type View = 'days' | 'months' | 'years';

// Number of years shown at once in the year-selection grid (3 columns x 4 rows,
// matching the month grid layout).
const YEARS_PER_PAGE = 12;

export function CalendarPopover({ value, onSelect, onClose, anchorRef }: CalendarPopoverProps) {
  const t = useTranslations('common');
  const DAYS = t.raw('weekdaysMin') as string[];
  const MONTHS = t.raw('monthsShort') as string[];
  // The user's day, not the browser's.
  const today = useFinancialToday();
  const [todayY, todayM, todayD] = today.split('-').map(Number);
  const parsed = value ? value.split('-').map(Number) : null;
  const initialYear = parsed ? parsed[0] : todayY;
  const initialMonth = parsed ? parsed[1] - 1 : todayM - 1;

  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);
  const [view, setView] = useState<View>('days');
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Position relative to anchor element, flipping above the field when there
  // isn't enough room below (e.g. the field sits near the bottom of the page).
  // The anchor rect is only known after mount, so the position is measured here.
  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popoverWidth = 280;
    const gap = 4;
    let left = rect.left;
    // Keep within viewport
    if (left + popoverWidth > window.innerWidth - 8) {
      left = window.innerWidth - popoverWidth - 8;
    }
    if (left < 8) left = 8;

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    let top = rect.bottom + gap;
    if (spaceBelow < POPOVER_HEIGHT + gap + 8 && spaceAbove > spaceBelow) {
      top = Math.max(8, rect.top - POPOVER_HEIGHT - gap);
    }
    setPosition({ top, left });
  }, [anchorRef]);

  // Close on outside click or Escape, which is then spent: the filter panel
  // the field can stand in stays open.
  useClickOutside(popoverRef, onClose, {
    onEscape: (event) => {
      event.preventDefault();
      onClose();
    },
  });

  // Year and month are set side by side, never one inside the other's updater:
  // Strict Mode runs an updater twice, which moved the year twice.
  const prevMonth = useCallback(() => {
    const wraps = viewMonth === 0;
    setViewMonth(wraps ? 11 : viewMonth - 1);
    if (wraps) setViewYear(viewYear - 1);
  }, [viewYear, viewMonth]);

  const nextMonth = useCallback(() => {
    const wraps = viewMonth === 11;
    setViewMonth(wraps ? 0 : viewMonth + 1);
    if (wraps) setViewYear(viewYear + 1);
  }, [viewYear, viewMonth]);

  const handleDayClick = useCallback((day: number) => {
    onSelect(toIso(viewYear, viewMonth, day));
    onClose();
  }, [viewYear, viewMonth, onSelect, onClose]);

  const handleMonthSelect = useCallback((month: number) => {
    setViewMonth(month);
    setView('days');
  }, []);

  const handleYearSelect = useCallback((year: number) => {
    setViewYear(year);
    setView('months');
  }, []);

  // Center header button cycles through the zoom levels: day grid -> month grid
  // -> year grid, then back to the day grid.
  const cycleView = useCallback(() => {
    setView((v) => (v === 'days' ? 'months' : v === 'months' ? 'years' : 'days'));
  }, []);

  // Header arrows step by month in day view, by year in month view, and by a
  // full page of years in year view.
  const handlePrev = useCallback(() => {
    if (view === 'days') prevMonth();
    else if (view === 'months') setViewYear((y) => y - 1);
    else setViewYear((y) => y - YEARS_PER_PAGE);
  }, [view, prevMonth]);

  const handleNext = useCallback(() => {
    if (view === 'days') nextMonth();
    else if (view === 'months') setViewYear((y) => y + 1);
    else setViewYear((y) => y + YEARS_PER_PAGE);
  }, [view, nextMonth]);

  const handleClear = useCallback(() => {
    onSelect('');
    onClose();
  }, [onSelect, onClose]);

  const handleToday = useCallback(() => {
    onSelect(today);
    onClose();
  }, [onSelect, onClose, today]);

  if (!position) return null;

  // Year grid page: a fixed-size block of years aligned so the same years always
  // group together (e.g. 2016-2027), with viewYear somewhere inside it.
  const yearRangeStart = viewYear - ((viewYear % YEARS_PER_PAGE) + YEARS_PER_PAGE) % YEARS_PER_PAGE;
  const years = Array.from({ length: YEARS_PER_PAGE }, (_, i) => yearRangeStart + i);

  const daysInMonth = getDaysInMonth(viewYear, viewMonth);
  const firstDay = getFirstDayOfWeek(viewYear, viewMonth);
  const selectedDay = parsed && parsed[0] === viewYear && parsed[1] - 1 === viewMonth ? parsed[2] : null;

  // Build day grid
  const prevMonthDays = getDaysInMonth(viewYear, viewMonth === 0 ? 11 : viewMonth - 1);
  const cells: { day: number; current: boolean }[] = [];
  // Previous month trailing days
  for (let i = firstDay - 1; i >= 0; i--) {
    cells.push({ day: prevMonthDays - i, current: false });
  }
  // Current month days
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, current: true });
  }
  // Next month leading days
  const remaining = 7 - (cells.length % 7);
  if (remaining < 7) {
    for (let d = 1; d <= remaining; d++) {
      cells.push({ day: d, current: false });
    }
  }

  return createPortal(
    <div
      ref={popoverRef}
      className="fixed z-50 w-[280px] bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-xl"
      style={{ top: position.top, left: position.left }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 dark:border-gray-700">
        <button
          type="button"
          onClick={handlePrev}
          className="p-1 rounded transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
          </svg>
        </button>
        <button
          type="button"
          onClick={cycleView}
          className="text-sm font-medium text-gray-900 dark:text-gray-100 transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 px-2 py-1 rounded"
        >
          {view === 'days'
            ? `${MONTHS[viewMonth]} ${viewYear}`
            : view === 'months'
              ? String(viewYear)
              : `${years[0]} - ${years[years.length - 1]}`}
        </button>
        <button
          type="button"
          onClick={handleNext}
          className="p-1 rounded transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
          </svg>
        </button>
      </div>

      {view === 'days' ? (
        /* Day grid */
        <div className="p-2">
          <div className="grid grid-cols-7 mb-1">
            {DAYS.map((d) => (
              <div key={d} className="text-center text-xs font-medium text-gray-500 dark:text-gray-400 py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((cell, i) => {
              const isSelected = cell.current && cell.day === selectedDay;
              const isToday = cell.current
                && viewYear === todayY
                && viewMonth === todayM - 1
                && cell.day === todayD;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={!cell.current}
                  onClick={() => cell.current && handleDayClick(cell.day)}
                  className={cn(
                    'w-9 h-9 text-sm rounded-full flex items-center justify-center',
                    cell.current
                      ? 'transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-900 dark:text-gray-100'
                      : 'text-gray-300 dark:text-gray-600 cursor-default',
                    isSelected && 'bg-blue-600 text-white hover:bg-blue-700 dark:hover:bg-blue-500',
                    isToday && !isSelected && 'ring-1 ring-blue-500',
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      ) : view === 'months' ? (
        /* Month grid */
        <div className="p-3">
          <div className="grid grid-cols-3 gap-2">
            {MONTHS.map((m, i) => (
              <button
                key={m}
                type="button"
                onClick={() => handleMonthSelect(i)}
                className={cn(
                  'px-2 py-2 text-sm rounded-md text-center',
                  'transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-900 dark:text-gray-100',
                  i === viewMonth && viewYear === initialYear && 'bg-blue-600 text-white hover:bg-blue-700 dark:hover:bg-blue-500',
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      ) : (
        /* Year grid */
        <div className="p-3">
          <div className="grid grid-cols-3 gap-2">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => handleYearSelect(y)}
                className={cn(
                  'px-2 py-2 text-sm rounded-md text-center',
                  'transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-900 dark:text-gray-100',
                  y === initialYear && 'bg-blue-600 text-white hover:bg-blue-700 dark:hover:bg-blue-500',
                )}
              >
                {y}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex justify-between px-3 py-2 border-t border-gray-200 dark:border-gray-700">
        <button
          type="button"
          onClick={handleClear}
          className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
        >
          {t('calendar.clear')}
        </button>
        <button
          type="button"
          onClick={handleToday}
          className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-medium"
        >
          {t('calendar.today')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
