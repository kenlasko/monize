'use client';

import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import {
  MultiSelectList,
  flattenOptions,
  type MultiSelectHandlers,
  type MultiSelectListProps,
  type MultiSelectOption,
} from './MultiSelectList';
import {
  followVisibleViewport,
  placeVisibleList,
  sameVisiblePlacement,
  type VisibleListPlacement,
} from './visible-list-placement';

export type { MultiSelectOption } from './MultiSelectList';

interface MultiSelectBaseProps {
  label?: string;
  ariaLabel?: string;
  options: MultiSelectOption[];
  value: string[];
  /** Whether `value` is the options unticked (see `onSelectionChange`). */
  exclude?: boolean;
  /** The trigger's text with every option ticked in "all except" mode. */
  allLabel?: string;
  /** The trigger's text with `count` options unticked in "all except" mode. */
  allExceptLabel?: (count: number) => string;
  /** The trigger's text with every option unticked in "all except" mode. */
  allExcludedLabel?: string;
  /**
   * The most options the list may name, ticked or (in "all except" mode)
   * left out. A change that would pass it is refused with a message saying
   * how to get there another way.
   */
  maxSelected?: number;
  placeholder?: string;
  showSearch?: boolean;
  error?: string;
  disabled?: boolean;
  onCreateNew?: () => void;
  createNewLabel?: string;
  /**
   * Size the trigger to the longest option label at first render and keep it
   * there. Without this the button is as wide as whatever is currently
   * selected, so picking a security with a long name visibly stretches the
   * control and picking a short one shrinks it back -- the toolbar around it
   * reflows on every selection. The width comes from invisible zero-height
   * copies of the widest labels rendered inside the button, so it needs no
   * measurement pass and tracks the real font.
   */
  sizeToLongestOption?: boolean;
  /**
   * `caret` draws the trigger as a bare chevron, for a control that sits
   * beside text already naming the selection (the Investments pinned bar's
   * "Investments - <accounts>"). `ariaLabel` names it. The menu is at least
   * 16rem wide, since the caret is far narrower than its options, and is
   * kept inside the viewport.
   */
  variant?: 'field' | 'caret';
  /**
   * Let the open list grow past the trigger to its longest option, each on one
   * line, rather than wrapping a long name under a narrow trigger (the report
   * account pickers). The trigger's width stays the minimum, the window less a
   * margin the maximum, and the list is slid left to stay inside it.
   */
  menuFitsOptions?: boolean;
  /**
   * The trigger's text in place of the one worked out from the ticks, for a
   * selection that has a name of its own (a saved account filter).
   */
  summary?: { text: string; icon?: ReactNode };
  /** The least width of the open list, for one that holds more than its options. */
  menuMinWidth?: number;
  /**
   * Draw the open list yourself from the props the standard one would get, for
   * a list with parts of its own around the options. What it renders is on
   * screen while the list is open, so its state starts again each time. Being
   * more than options, it is a dialog: Tab stays in it, and Escape closes it
   * and not a dialog around the field.
   */
  renderList?: (list: MultiSelectListProps) => ReactNode;
}

type MultiSelectProps = MultiSelectBaseProps & MultiSelectHandlers;

/** The caret variant's menu: wide enough for an account name and its checkbox. */
const CARET_MENU_MIN_WIDTH = 256;

/** Below this much room under the field, the list opens upward if that side has more. */
const FLIP_THRESHOLD = 240;

export function MultiSelect({
  label,
  ariaLabel,
  options,
  value,
  onChange,
  onSelectionChange,
  exclude = false,
  allLabel,
  allExceptLabel,
  allExcludedLabel,
  maxSelected,
  placeholder = 'Select...',
  showSearch = true,
  error,
  disabled = false,
  onCreateNew,
  createNewLabel = 'Create new...',
  sizeToLongestOption = false,
  variant = 'field',
  menuFitsOptions = false,
  summary,
  menuMinWidth,
  renderList,
}: MultiSelectProps) {
  const isCaret = variant === 'caret';
  const t = useTranslations('common');
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  const toggleOpen = () => setIsOpen((open) => !open);
  const excluding = onSelectionChange !== undefined && exclude;
  // Membership is asked once per drawn row; a Set keeps a list of thousands
  // from scanning the whole selection for every one of them.
  const valueSet = useMemo(() => new Set(value), [value]);
  const [dropdownPos, setDropdownPos] = useState<VisibleListPlacement | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { flatOptions } = useMemo(() => flattenOptions(options), [options]);

  // Calculate dropdown position from trigger button. Opens downward by
  // default, but flips above the trigger when there isn't enough room below
  // (e.g. the field sits near the bottom of the viewport / a modal). Either
  // way the height is capped to the room a phone's keyboard leaves, so the
  // options list scrolls internally rather than spilling off-screen.
  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const next = placeVisibleList(triggerRef.current.getBoundingClientRect(), {
      minWidth: menuMinWidth ?? (isCaret ? CARET_MENU_MIN_WIDTH : 0),
      maxListHeight: Infinity,
      flipThreshold: FLIP_THRESHOLD,
    });
    // Same object when nothing moved, so a scroll frame does not re-render.
    setDropdownPos((prev) => (prev && sameVisiblePlacement(prev, next) ? prev : next));
  }, [isCaret, menuMinWidth]);

  // What the list's width depends on, as a value: a caller that rebuilds its
  // options array on every render must not re-measure (and so narrow) a list
  // the reader is searching.
  const optionLabelsKey = useMemo(() => options.map((o) => o.label).join('\n'), [options]);

  // A list sized to its options only knows its width once it is drawn. Before
  // it paints, fix that width (so a search that hides the longest name does not
  // narrow it under the reader's cursor) and keep it inside the window by
  // sliding it left. Options that arrive while it is open (accounts still
  // loading) are measured again from the list's natural size and place. A
  // scroll that only moves the list up or down is not measured: that would
  // narrow it to whatever a search has left.
  const placedLeft = dropdownPos?.left;
  const placedWidth = dropdownPos?.width;
  useLayoutEffect(() => {
    const dropdown = dropdownRef.current;
    if (!menuFitsOptions || !isOpen || !dropdown || placedLeft === undefined) return;
    const margin = 8;
    dropdown.style.width = 'max-content';
    dropdown.style.left = `${placedLeft}px`;
    const rect = dropdown.getBoundingClientRect();
    if (rect.width > 0) dropdown.style.width = `${rect.width}px`;
    const overflow = rect.right - (window.innerWidth - margin);
    if (overflow > 0) {
      dropdown.style.left = `${Math.max(margin, placedLeft - overflow)}px`;
    }
  }, [menuFitsOptions, isOpen, placedLeft, placedWidth, optionLabelsKey]);

  // Update position when opening
  useEffect(() => {
    if (isOpen) updatePosition();
  }, [isOpen, updatePosition]);

  // Follow the trigger while the page scrolls or resizes, never close: on iOS
  // the keyboard opening for the search box scrolls the page.
  useEffect(() => {
    if (!isOpen) return;
    return followVisibleViewport(dropdownRef, updatePosition);
  }, [isOpen, updatePosition]);

  // Close on click outside
  useClickOutside([wrapperRef, dropdownRef], close);

  const isDialog = renderList !== undefined;
  useFocusTrap(dropdownRef, isDialog && isOpen);
  const handleDialogKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    // A part of the list has taken it: naming a filter, which it cancels.
    if (event.defaultPrevented) return;
    event.preventDefault();
    close();
    triggerRef.current?.focus();
  };

  /**
   * The candidate widest labels, for the trigger's sizer. Character count is a
   * proxy -- the font is proportional -- so several of the longest are rendered
   * and the browser takes the true maximum, rather than betting on one.
   */
  const sizerLabels = useMemo(() => {
    if (!sizeToLongestOption) return [];
    return [...flatOptions.map(o => o.label), placeholder]
      .sort((a, b) => b.length - a.length)
      .slice(0, 5);
  }, [sizeToLongestOption, flatOptions, placeholder]);

  // Display text
  const displayText = useMemo(() => {
    if (excluding) {
      if (value.length === 0) return allLabel ?? t('multiSelect.all');
      if (flatOptions.length > 0 && flatOptions.every(o => valueSet.has(o.value))) {
        return allExcludedLabel ?? t('multiSelect.allExcluded');
      }
      return allExceptLabel?.(value.length) ?? t('multiSelect.allExcept', { count: value.length });
    }
    if (value.length === 0) return placeholder;
    if (value.length === 1) {
      const opt = flatOptions.find(o => o.value === value[0]);
      return opt?.label || t('multiSelect.selectedCount', { count: 1 });
    }
    return t('multiSelect.selectedCount', { count: value.length });
  }, [excluding, allLabel, allExceptLabel, allExcludedLabel, value, valueSet, flatOptions, placeholder, t]);

  const shownText = summary?.text ?? displayText;

  const list: MultiSelectListProps = {
    options,
    value,
    exclude,
    maxSelected,
    showSearch,
    autoFocusSearch: true,
    nowrap: menuFitsOptions,
    onCreateNew:
      onCreateNew &&
      (() => {
        onCreateNew();
        close();
      }),
    createNewLabel,
    ...(onSelectionChange ? { onSelectionChange } : { onChange: onChange as (values: string[]) => void }),
  };

  return (
    <div ref={wrapperRef} className={isCaret ? 'relative inline-block' : 'w-full relative'}>
      {label && (
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {label}
        </label>
      )}

      {/* Trigger button */}
      {isCaret ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => !disabled && toggleOpen()}
          disabled={disabled}
          aria-label={ariaLabel}
          title={ariaLabel}
          aria-expanded={isOpen}
          className={cn(
            'inline-flex items-center rounded p-1 text-gray-400 transition-colors motion-reduce:transition-none',
            'hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
            'dark:hover:bg-gray-700 dark:hover:text-gray-200',
            'disabled:cursor-not-allowed disabled:opacity-50',
          )}
        >
          <ChevronDownIcon
            className={cn('h-5 w-5 transition-transform', isOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
      ) : (
      <button
        ref={triggerRef}
        type="button"
        onClick={() => !disabled && toggleOpen()}
        disabled={disabled}
        // A name of its own replaces the button's text, so it has to say the choice too.
        aria-label={
          ariaLabel && t('multiSelect.nameWithValue', { name: ariaLabel, value: shownText })
        }
        {...(isDialog && { 'aria-haspopup': 'dialog', 'aria-expanded': isOpen })}
        className={cn(
          'block w-full rounded-md border border-gray-300 shadow-sm px-3 py-2 text-left',
          'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none',
          'disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500',
          'dark:bg-gray-800 dark:border-gray-600 dark:text-gray-100',
          'dark:focus:border-blue-400 dark:focus:ring-blue-400',
          'dark:disabled:bg-gray-700 dark:disabled:text-gray-400',
          error && 'border-red-300 focus:border-red-500 focus:ring-red-500 dark:border-red-500',
          'ui-ms-field'
        )}
      >
        <div className="flex items-center justify-between">
          {summary?.icon}
          <span className={cn(
            'truncate',
            summary && 'min-w-0 flex-1',
            !summary && !excluding && value.length === 0 && 'text-gray-500 dark:text-gray-400'
          )}>
            {shownText}
          </span>
          <ChevronDownIcon
            className={cn('h-5 w-5 text-gray-400 transition-transform', isOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </div>
        {sizerLabels.length > 0 && (
          /* Invisible, zero-height copies of the widest labels: they give the
             button its intrinsic width so the visible row cannot. The text
             reaches the page through CSS content, not as DOM text -- the
             browser still measures it in the real font, but it cannot be
             found by text queries, duplicate what screen readers announce, or
             be caught by the user's find-in-page. pr-7 stands in for the
             chevron and its gap.

             Each copy is capped at `100vw - 12rem`, which is the sizer's whole
             safety net: the copies never wrap, so an unbounded one makes the
             trigger's *minimum* width the longest label and no ancestor can
             shrink it -- a security named beyond the width of a phone pushed
             the control, and the toolbar around it, off the right of the
             screen. The cap is a definite length, so it clamps that intrinsic
             contribution; 12rem clears the widest page and card padding this
             app puts around a toolbar (the page gutter plus p-4), so the trigger
             stays inside the viewport at every breakpoint. Below the cap
             nothing changes -- the control is still as wide as its longest
             option -- and above it the trigger shrinks and the selected label
             truncates, which is what the visible row is already built for. */
          <div aria-hidden="true" data-testid="multiselect-sizer" className="h-0 overflow-hidden">
            {sizerLabels.map(sizerLabel => (
              <div
                key={sizerLabel}
                data-sizer={sizerLabel}
                className="invisible max-w-[calc(100vw-12rem)] whitespace-nowrap pr-7 after:content-[attr(data-sizer)]"
              />
            ))}
          </div>
        )}
      </button>
      )}

      {/* Dropdown (portal-rendered to avoid overflow clipping) */}
      {isOpen && dropdownPos && createPortal(
        <div
          ref={dropdownRef}
          {...(isDialog && {
            role: 'dialog',
            tabIndex: -1,
            'aria-label': ariaLabel ?? label ?? placeholder,
            onKeyDown: handleDialogKey,
          })}
          className="fixed z-[100] flex flex-col overflow-hidden bg-white focus:outline-none dark:bg-gray-800 shadow-lg dark:shadow-gray-700/50 rounded-md ring-1 ring-black/10 dark:ring-gray-600"
          style={{
            top: dropdownPos.top,
            transform: dropdownPos.transform,
            left: dropdownPos.left,
            ...(menuFitsOptions
              ? {
                  width: 'max-content',
                  minWidth: dropdownPos.width,
                  maxWidth: 'calc(100vw - 1rem)',
                }
              : { width: dropdownPos.width }),
            maxHeight: dropdownPos.maxHeight,
          }}
        >
          {renderList ? renderList(list) : <MultiSelectList {...list} />}
        </div>,
        document.body,
      )}

      {error && (
        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
