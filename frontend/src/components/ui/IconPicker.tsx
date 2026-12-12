'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { AppIcon } from '@/components/ui/AppIcon';
import { placeList, samePlacement, type ListPlacement } from '@/components/ui/IconSelect';
import { MENU_ENTER_CLASS, MENU_ORIGIN_LEFT } from '@/components/ui/menu-motion';
import { COMMON_ICONS } from '@/lib/icons/icon-lists';
import { searchIcons, suggestIcons, useIconTags } from '@/lib/icons/icon-search';
import { FALLBACK_ICON, resolveIconName, useIconNodes, type IconNodes } from '@/lib/icons/icon-set';
import { isTouchDevice } from '@/lib/touch-device';

interface IconPickerProps {
  value: string | null;
  onChange: (icon: string) => void;
  label?: string;
  /**
   * When provided, "no icon" is a real state: a null value renders an empty
   * placeholder in the trigger (instead of pretending the fallback icon is
   * picked), and the dropdown offers a clear row that calls this. For fields
   * where an icon is optional (categories); the report/tag forms always have one.
   */
  onClear?: () => void;
  /** Label for the clear row; required when `onClear` is set. */
  clearLabel?: string;
  /**
   * The icon an unset value falls back to (a subcategory's parent's). Drawn
   * faded in the trigger while the value is unset, as an inherited colour is.
   */
  inheritedIcon?: string | null;
  /**
   * The name of the thing the icon is for (a category, tag or report). The
   * dropdown leads with icons that fit it (`suggestIcons`).
   */
  suggestFor?: string;
}

/** Search results drawn at once; past this the reader narrows the query. */
const RESULT_LIMIT = 120;
const SUGGESTION_LIMIT = 8;
/** Wide enough for an 8-column grid whatever the field's own width. */
const PANEL_MIN_WIDTH = 352;
const PANEL_MAX_HEIGHT = 420;

const iconLabel = (name: string) => name.replace(/-/g, ' ');

export function IconPicker({ value, onChange, label, onClear, clearLabel, inheritedIcon, suggestFor }: IconPickerProps) {
  const t = useTranslations('common');
  const [placement, setPlacement] = useState<ListPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const isOpen = placement !== null;

  const clearable = !!onClear;
  // Without a clear affordance the field always shows something, so an unset
  // value falls back to the default glyph; with one, unset means unset.
  const selectedIcon = value ? value : clearable ? null : FALLBACK_ICON;

  const close = useCallback((refocus = false) => {
    setPlacement(null);
    if (refocus) triggerRef.current?.focus();
  }, []);

  // The panel is rendered in a portal (below) so it can expand beyond a
  // modal's overflow bounds instead of being clipped by it; it is placed from
  // the trigger's own rect, slid inside the viewport and flipped above the
  // field when the room below is cramped, as IconSelect's list is.
  const open = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = placeList(rect, window.innerWidth, window.innerHeight, {
      minWidth: PANEL_MIN_WIDTH,
      maxListHeight: PANEL_MAX_HEIGHT,
    });
    // Keep the same object when nothing moved, so a scroll frame that leaves
    // the field in place does not re-render the panel.
    setPlacement((prev) => (prev && samePlacement(prev, next) ? prev : next));
  }, []);

  // Follow the trigger on a page scroll or a resize, as IconSelect's list
  // does, rather than closing: a phone's keyboard opening for the search
  // field resizes the viewport and can scroll the page. A scroll inside the
  // panel is its own.
  useEffect(() => {
    if (!isOpen) return;
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      open();
    };
    const handleResize = () => open();
    // Escape closes the picker wherever focus is (the search field, an icon,
    // or nowhere after a click), and only the picker: taken in the capture
    // phase on window, before a host Modal's document listener, which would
    // otherwise close the whole dialog.
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, close, open]);

  const pick = (icon: string) => {
    onChange(icon);
    close(true);
  };

  return (
    <div className="relative">
      {label && (
        <label htmlFor={triggerId} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {label}
        </label>
      )}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close() : open())}
        className="w-full flex items-center justify-between px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 transition-colors motion-reduce:transition-none hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <span className="text-gray-700 dark:text-gray-200">
          {selectedIcon ? (
            <AppIcon name={selectedIcon} />
          ) : inheritedIcon ? (
            <span className="block opacity-40" data-testid="icon-picker-inherited">
              <AppIcon name={inheritedIcon} />
            </span>
          ) : (
            <span
              aria-hidden
              className="block w-6 h-6 rounded border border-dashed border-gray-300 dark:border-gray-600"
            />
          )}
        </span>
        <ChevronDownIcon className={`w-5 h-5 text-gray-400 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {placement && createPortal(
        <>
          <div className="fixed inset-0 z-[100]" onClick={() => close()} />
          <div
            ref={panelRef}
            role="dialog"
            aria-label={label ?? t('iconPicker.searchLabel')}
            className={`fixed z-[101] flex flex-col overflow-hidden bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md shadow-lg ${MENU_ENTER_CLASS} ${MENU_ORIGIN_LEFT}`}
            style={{
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
              top: placement.top,
              bottom: placement.bottom,
            }}
          >
            <IconPickerPanel
              value={selectedIcon}
              suggestFor={suggestFor}
              clearLabel={clearable ? clearLabel : undefined}
              onClear={() => {
                onClear?.();
                close(true);
              }}
              onPick={pick}
            />
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

interface IconPickerPanelProps {
  value: string | null;
  suggestFor?: string;
  /** Set when "no icon" is offered. */
  clearLabel?: string;
  onClear: () => void;
  onPick: (icon: string) => void;
}

/**
 * The dropdown's content. Its own component so the search tags load only once
 * a picker is opened, never for a page that merely draws icons.
 */
function IconPickerPanel({ value, suggestFor, clearLabel, onClear, onPick }: IconPickerPanelProps) {
  const t = useTranslations('common');
  const nodes = useIconNodes();
  const tags = useIconTags();
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // A phone's keyboard would cover the grid the reader came to browse.
    if (!isTouchDevice()) searchRef.current?.focus({ preventScroll: true });
  }, []);

  const allNames = useMemo(() => (nodes ? Object.keys(nodes) : []), [nodes]);
  const trimmed = query.trim();
  const results = useMemo(
    () => (trimmed ? searchIcons(trimmed, allNames, tags, RESULT_LIMIT) : null),
    [trimmed, allNames, tags],
  );
  const suggestions = useMemo(
    () => (suggestFor ? suggestIcons(suggestFor, allNames, tags, SUGGESTION_LIMIT) : []),
    [suggestFor, allNames, tags],
  );
  const selected = value && nodes ? resolveIconName(value, nodes) : value;
  const firstShown = results ? results.names[0] : (suggestions[0] ?? COMMON_ICONS[0]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      // Never submit the form the picker sits in.
      event.preventDefault();
      if (trimmed && firstShown) onPick(firstShown);
    }
  };

  return (
    <>
      <div className="shrink-0 border-b border-gray-200 p-2 dark:border-gray-700">
        <input
          ref={searchRef}
          type="text"
          role="searchbox"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t('iconPicker.searchPlaceholder')}
          aria-label={t('iconPicker.searchLabel')}
          className="w-full rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {clearLabel && !trimmed && (
          <button
            type="button"
            onClick={onClear}
            className="mb-1 w-full rounded px-2 py-1.5 text-left text-sm text-gray-600 dark:text-gray-300 transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            {clearLabel}
          </button>
        )}
        {!nodes ? (
          <p className="px-2 py-3 text-sm text-gray-500 dark:text-gray-400">{t('iconPicker.loading')}</p>
        ) : results ? (
          <>
            <p className="px-1 pb-1 text-xs text-gray-500 dark:text-gray-400" aria-live="polite">
              {results.total === 0
                ? t('iconPicker.noResults', { query: trimmed })
                : results.total > results.names.length
                  ? t('iconPicker.resultsTruncated', { shown: results.names.length, count: results.total })
                  : t('iconPicker.results', { count: results.total })}
            </p>
            <IconGrid names={results.names} nodes={nodes} selected={selected} onPick={onPick} />
          </>
        ) : (
          <>
            {suggestions.length > 0 && (
              <IconSection title={t('iconPicker.suggested')}>
                <IconGrid names={suggestions} nodes={nodes} selected={selected} onPick={onPick} />
              </IconSection>
            )}
            <IconSection title={t('iconPicker.common')}>
              <IconGrid names={COMMON_ICONS} nodes={nodes} selected={selected} onPick={onPick} />
            </IconSection>
            <p className="px-1 pt-2 text-xs text-gray-500 dark:text-gray-400">
              {t('iconPicker.searchHint', { count: allNames.length })}
            </p>
          </>
        )}
      </div>
    </>
  );
}

function IconSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-2">
      <h3 className="px-1 pb-1 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {title}
      </h3>
      {children}
    </section>
  );
}

interface IconGridProps {
  names: readonly string[];
  nodes: IconNodes;
  selected: string | null;
  onPick: (icon: string) => void;
}

function IconGrid({ names, nodes, selected, onPick }: IconGridProps) {
  return (
    <div className="grid grid-cols-8 gap-1">
      {names
        .filter((name) => Object.hasOwn(nodes, name))
        .map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onPick(name)}
            aria-label={iconLabel(name)}
            aria-pressed={selected === name}
            title={iconLabel(name)}
            className={`flex items-center justify-center rounded p-1.5 text-gray-700 transition-colors motion-reduce:transition-none hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-200 dark:hover:bg-gray-700 ${
              selected === name ? 'bg-blue-100 dark:bg-blue-900' : ''
            }`}
          >
            <AppIcon name={name} className="w-5 h-5" />
          </button>
        ))}
    </div>
  );
}

// Export for use in other components (rendering saved icons)
export function getIconComponent(iconName: string): React.ReactNode {
  return <AppIcon name={iconName} />;
}
