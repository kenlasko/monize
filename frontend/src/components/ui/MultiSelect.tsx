'use client';

import { Fragment, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useClickOutside } from '@/hooks/useClickOutside';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { ChevronDownIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { searchIncludes } from '@/lib/helpers/search-match';

export interface MultiSelectOption {
  value: string;
  label: string;
  parentId?: string | null;  // For hierarchical options
  children?: MultiSelectOption[];  // Child options
  /**
   * Close a group after this option: the row that follows it is drawn with a
   * rule above it. Suppressed while searching, because the list is flattened
   * to matches and the boundary the rule marks no longer holds, and it draws
   * nothing when this option is the last one left.
   */
  separatorAfter?: boolean;
  /**
   * Heading this option sits under, drawn the way the account switcher draws
   * its "Favourites" / "Other accounts" sections. A heading opens wherever the
   * group changes between consecutive visible options, so the caller decides
   * the order by ordering `options`; a group whose every option a search hid
   * takes its heading with it. Omit on every option for a flat list.
   */
  group?: string;
  /** A mark drawn between the checkbox and the label: an account's institution logo. */
  icon?: ReactNode;
}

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
}

/**
 * Every MultiSelect reports its changes: through `onChange`, through
 * `onSelectionChange`, or both. The type refuses one with neither.
 */
type MultiSelectHandlers =
  | {
      onChange: (values: string[]) => void;
      onSelectionChange?: (values: string[], exclude: boolean) => void;
    }
  | {
      onChange?: (values: string[]) => void;
      /**
       * Offer the "all except" mode (a flat list of options only): Select all
       * with no search typed ticks every option and from then on `value` holds
       * the options UNticked, so "every payee but these" is a short list. Every
       * change arrives here with the mode it is in; `exclude` is the current one.
       */
      onSelectionChange: (values: string[], exclude: boolean) => void;
    };

type MultiSelectProps = MultiSelectBaseProps & MultiSelectHandlers;

/** The caret variant's menu: wide enough for an account name and its checkbox. */
const CARET_MENU_MIN_WIDTH = 256;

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
}: MultiSelectProps) {
  const isCaret = variant === 'caret';
  const t = useTranslations('common');
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [limitHit, setLimitHit] = useState<null | 'tick' | 'search' | 'exclude'>(null);
  // A refused change's message belongs to the list it was refused on: it goes
  // when the search changes or the dropdown closes.
  const changeSearch = (text: string) => {
    setSearchText(text);
    setLimitHit(null);
  };
  const close = () => {
    setIsOpen(false);
    setSearchText('');
    setLimitHit(null);
  };
  const toggleOpen = () => {
    setIsOpen((open) => !open);
    setLimitHit(null);
  };
  const excludable = onSelectionChange !== undefined;
  const excluding = excludable && exclude;
  // Membership is asked once per drawn row; a Set keeps a list of thousands
  // from scanning the whole selection for every one of them.
  const valueSet = useMemo(() => new Set(value), [value]);

  /**
   * Report a change. A list longer than `maxSelected` that grows is refused,
   * in either mode: the request it would become cannot be sent (the
   * register's URL). The message says what to do instead: with a search
   * typed, clear it so Select All leaves nothing out; ticking by hand, use
   * Select All; leaving out too many, there is no shorter way to say it.
   */
  const emit = (next: string[], nextExclude: boolean = excluding) => {
    const grows = nextExclude !== excluding || next.length > value.length;
    if (maxSelected !== undefined && next.length > maxSelected && grows) {
      setLimitHit(
        nextExclude ? 'exclude' : !excludable ? 'tick' : searchText ? 'search' : 'tick',
      );
      return;
    }
    setLimitHit(null);
    if (onSelectionChange) onSelectionChange(next, nextExclude);
    else onChange?.(next);
  };
  const [dropdownPos, setDropdownPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Build a flat list with hierarchy info for display, and a map for lookups
  const { flatOptions, optionMap } = useMemo(() => {
    const result: Array<MultiSelectOption & { level: number; hasChildren: boolean; parentValue?: string }> = [];
    const map = new Map<string, MultiSelectOption>();

    const addOptions = (opts: MultiSelectOption[], level: number, parentValue?: string) => {
      opts.forEach(opt => {
        const hasChildren = opt.children && opt.children.length > 0;
        result.push({ ...opt, level, hasChildren: hasChildren || false, parentValue });
        map.set(opt.value, opt);
        if (opt.children && opt.children.length > 0) {
          addOptions(opt.children, level + 1, opt.value);
        }
      });
    };

    // Separate parent (top-level) and child options
    const topLevel = options.filter(o => !o.parentId);
    addOptions(topLevel, 0);

    return { flatOptions: result, optionMap: map };
  }, [options]);

  // Get all descendant IDs for a parent option by traversing children arrays
  const getDescendantIds = (parentValue: string): string[] => {
    const descendants: string[] = [];
    const findInOption = (opt: MultiSelectOption) => {
      if (opt.children) {
        opt.children.forEach(child => {
          descendants.push(child.value);
          findInOption(child);
        });
      }
    };
    const parent = optionMap.get(parentValue);
    if (parent) {
      findInOption(parent);
    }
    return descendants;
  };

  // Check selection state for a parent option
  const getSelectionState = (optionValue: string, hasChildren: boolean): 'none' | 'some' | 'all' => {
    if (excluding) {
      return valueSet.has(optionValue) ? 'none' : 'all';
    }
    if (!hasChildren) {
      return valueSet.has(optionValue) ? 'all' : 'none';
    }

    const descendantIds = getDescendantIds(optionValue);
    if (descendantIds.length === 0) {
      return valueSet.has(optionValue) ? 'all' : 'none';
    }

    const selectedCount = descendantIds.filter(id => valueSet.has(id)).length;
    const parentSelected = valueSet.has(optionValue);

    if (selectedCount === 0 && !parentSelected) return 'none';
    if (selectedCount === descendantIds.length && parentSelected) return 'all';
    return 'some';
  };

  // Handle option toggle
  const handleToggle = (optionValue: string, hasChildren: boolean) => {
    if (excluding) {
      // `value` is the options left out: unticking adds one, ticking frees it.
      emit(
        valueSet.has(optionValue)
          ? value.filter(v => v !== optionValue)
          : [...value, optionValue],
      );
      return;
    }
    const currentlySelected = valueSet.has(optionValue);
    let newValue: string[];

    if (hasChildren) {
      // Parent option - toggle all descendants
      const descendantIds = getDescendantIds(optionValue);
      const allIds = [optionValue, ...descendantIds];

      if (currentlySelected) {
        // Uncheck parent and all descendants
        newValue = value.filter(v => !allIds.includes(v));
      } else {
        // Check parent and all descendants
        newValue = [...new Set([...value, ...allIds])];
      }
    } else {
      // Child option - toggle just this one
      if (currentlySelected) {
        newValue = value.filter(v => v !== optionValue);
      } else {
        newValue = [...value, optionValue];
      }

      // Update parent state based on children
      const flatOption = flatOptions.find(o => o.value === optionValue);
      if (flatOption?.parentValue) {
        const parentOpt = optionMap.get(flatOption.parentValue);
        if (parentOpt?.children) {
          const allSiblingsSelected = parentOpt.children.every(sibling =>
            sibling.value === optionValue ? !currentlySelected : newValue.includes(sibling.value)
          );

          if (allSiblingsSelected && !newValue.includes(flatOption.parentValue)) {
            newValue.push(flatOption.parentValue);
          } else if (!allSiblingsSelected && newValue.includes(flatOption.parentValue)) {
            newValue = newValue.filter(v => v !== flatOption.parentValue);
          }
        }
      }
    }

    emit(newValue);
  };

  // Filter options by search
  const filteredOptions = useMemo(() => {
    if (!searchText) return flatOptions;
    return flatOptions.filter(opt => searchIncludes(opt.label, searchText));
  }, [flatOptions, searchText]);

  // Select all / clear all - only affects visible (filtered) options. With
  // no search typed and the "all except" mode on offer, they switch modes
  // instead: every option ticked is the empty exclude list, none is the empty
  // ticked list.
  const handleSelectAll = () => {
    if (excludable && !searchText) {
      emit([], true);
      return;
    }
    const visibleValues = filteredOptions.map(o => o.value);
    if (excluding) {
      const visible = new Set(visibleValues);
      emit(value.filter(v => !visible.has(v)));
      return;
    }
    // Add all visible options to current selection
    emit([...new Set([...value, ...visibleValues])]);
  };

  const handleClearAll = () => {
    if (excludable && !searchText) {
      emit([], false);
      return;
    }
    const visibleValues = filteredOptions.map(o => o.value);
    if (excluding) {
      emit([...new Set([...value, ...visibleValues])]);
      return;
    }
    // Remove only visible options from current selection
    const visible = new Set(visibleValues);
    emit(value.filter(v => !visible.has(v)));
  };

  // Calculate dropdown position from trigger button. Opens downward by
  // default, but flips above the trigger when there isn't enough room below
  // (e.g. the field sits near the bottom of the viewport / a modal). Either
  // way the height is capped to the available space so the options list
  // scrolls internally rather than spilling off-screen.
  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const margin = 8;
    const gap = 4;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    // Prefer below; flip up only when below is cramped and above has more room.
    const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, openUp ? spaceAbove : spaceBelow);
    const width = isCaret ? Math.max(rect.width, CARET_MENU_MIN_WIDTH) : rect.width;
    const left = isCaret
      ? Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
      : rect.left;
    setDropdownPos({
      left,
      width,
      maxHeight,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
    });
  }, [isCaret]);

  // What the list's width depends on, as a value: a caller that rebuilds its
  // options array on every render must not re-measure (and so narrow) a list
  // the reader is searching.
  const optionLabelsKey = useMemo(() => options.map((o) => o.label).join('\n'), [options]);

  // A list sized to its options only knows its width once it is drawn. Before
  // it paints, fix that width (so a search that hides the longest name does not
  // narrow it under the reader's cursor) and keep it inside the window by
  // sliding it left. Options that arrive while it is open (accounts still
  // loading) are measured again from the list's natural size and place.
  useLayoutEffect(() => {
    const dropdown = dropdownRef.current;
    if (!menuFitsOptions || !isOpen || !dropdown || !dropdownPos) return;
    const margin = 8;
    dropdown.style.width = 'max-content';
    dropdown.style.left = `${dropdownPos.left}px`;
    const rect = dropdown.getBoundingClientRect();
    if (rect.width > 0) dropdown.style.width = `${rect.width}px`;
    const overflow = rect.right - (window.innerWidth - margin);
    if (overflow > 0) {
      dropdown.style.left = `${Math.max(margin, dropdownPos.left - overflow)}px`;
    }
  }, [menuFitsOptions, isOpen, dropdownPos, optionLabelsKey]);

  // Update position when opening
  useEffect(() => {
    if (isOpen) updatePosition();
  }, [isOpen, updatePosition]);

  // Close on parent scroll or window resize (dropdown would be misaligned)
  useEffect(() => {
    if (!isOpen) return;
    const handleScrollOrResize = (event: Event) => {
      if (dropdownRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
      setSearchText('');
      setLimitHit(null);
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen]);

  // Close on click outside
  useClickOutside([wrapperRef, dropdownRef], close);

  // Focus search input when opening
  useEffect(() => {
    if (isOpen && showSearch && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isOpen, showSearch]);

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
        aria-label={ariaLabel}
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
          <span className={cn(
            'truncate',
            !excluding && value.length === 0 && 'text-gray-400 dark:text-gray-400'
          )}>
            {displayText}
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
             app puts around a toolbar (lg:px-12 plus p-4), so the trigger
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
          className="fixed z-[100] flex flex-col overflow-hidden bg-white dark:bg-gray-800 shadow-lg dark:shadow-gray-700/50 rounded-md ring-1 ring-black ring-opacity-5 dark:ring-gray-600"
          style={{
            top: dropdownPos.top,
            bottom: dropdownPos.bottom,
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
          {/* Search input */}
          {showSearch && (
            <div className="p-2 border-b border-gray-200 dark:border-gray-700">
              <div className="relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchText}
                  onChange={(e) => changeSearch(e.target.value)}
                  placeholder={t('multiSelect.search')}
                  className={cn(
                    'block w-full rounded-md border-gray-300 shadow-sm text-sm pr-8',
                    'focus:border-blue-500 focus:ring-blue-500',
                    'dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100 dark:placeholder-gray-400'
                  )}
                />
                {searchText && (
                  <button
                    type="button"
                    onClick={() => {
                      changeSearch('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label={t('multiSelect.clearSearch')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    <XMarkIcon className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Select All / Clear */}
          <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 dark:border-gray-700 text-sm">
            <button
              type="button"
              onClick={handleSelectAll}
              className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
            >
              {t('multiSelect.selectAll')}
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
            >
              {t('multiSelect.clear')}
            </button>
          </div>
          {limitHit && (
            <p role="alert" className="px-3 py-2 text-xs text-amber-700 dark:text-amber-400 border-b border-gray-200 dark:border-gray-700">
              {limitHit === 'search'
                ? t('multiSelect.tooManyClearSearch', { max: maxSelected ?? 0 })
                : limitHit === 'tick' && excludable
                  ? t('multiSelect.tooManyUseSelectAll', { max: maxSelected ?? 0 })
                  : t('multiSelect.tooMany', { max: maxSelected ?? 0 })}
            </p>
          )}

          {/* Options list */}
          <div className="flex-1 min-h-0 overflow-auto py-1">
            {filteredOptions.length === 0 && !onCreateNew ? (
              <div className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                {t('multiSelect.noOptions')}
              </div>
            ) : (
              <>
                {filteredOptions.length === 0 && (
                  <div className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                    {t('multiSelect.noOptions')}
                  </div>
                )}
                {filteredOptions.map((option, index) => {
                  // A heading opens each run of options sharing a group, and
                  // stays while searching (unlike the rule) because it names
                  // what the matches under it are, not a boundary between rows.
                  const opensSection =
                    option.group !== undefined &&
                    filteredOptions[index - 1]?.group !== option.group;
                  const selectionState = getSelectionState(option.value, option.hasChildren);
                  const isChecked = selectionState === 'all';
                  const isIndeterminate = selectionState === 'some';

                  // When searching, show parent name for context (flatten the hierarchy)
                  const isSearching = searchText.length > 0;
                  const parentLabel = option.parentValue ? optionMap.get(option.parentValue)?.label : null;

                  // The rule belongs to the row below the boundary rather than
                  // to a divider element of its own, so it cannot outlive the
                  // rows it separates when a search empties one side.
                  const startsGroup =
                    !isSearching && filteredOptions[index - 1]?.separatorAfter === true;

                  const row = (
                    <label
                      key={option.value}
                      className={cn(
                        'flex items-center px-3 py-2 cursor-pointer',
                        'transition-colors motion-reduce:transition-none hover:bg-gray-100 dark:hover:bg-gray-700',
                        option.hasChildren && 'font-medium',
                        startsGroup && 'mt-1 border-t border-gray-200 dark:border-gray-700'
                      )}
                      style={{ paddingLeft: isSearching ? '0.75rem' : `${(option.level * 1.25) + 0.75}rem` }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        ref={(el) => {
                          if (el) el.indeterminate = isIndeterminate;
                        }}
                        onChange={() => handleToggle(option.value, option.hasChildren)}
                        className={cn(
                          'h-4 w-4 rounded border-gray-300 text-blue-600',
                          'focus:ring-blue-500 focus:ring-offset-0',
                          'dark:border-gray-500 dark:bg-gray-700 dark:focus:ring-blue-400'
                        )}
                      />
                      {option.icon != null && (
                        <span aria-hidden="true" className="ml-2 flex shrink-0">
                          {option.icon}
                        </span>
                      )}
                      <span className={cn(
                        'ml-2 text-sm text-gray-900 dark:text-gray-100',
                        option.hasChildren && 'font-medium',
                        menuFitsOptions && 'whitespace-nowrap'
                      )}>
                        {isSearching && parentLabel && (
                          <span className="text-gray-500 dark:text-gray-400">
                            {parentLabel} &rsaquo;{' '}
                          </span>
                        )}
                        {option.label}
                      </span>
                    </label>
                  );
                  if (!opensSection) return row;
                  return (
                    <Fragment key={option.value}>
                      <p
                        className={cn(
                          'px-3 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500',
                          index > 0 && 'mt-1 border-t border-gray-200 dark:border-gray-700'
                        )}
                      >
                        {option.group}
                      </p>
                      {row}
                    </Fragment>
                  );
                })}
              </>
            )}
          </div>

          {/* Create new option */}
          {onCreateNew && (
            <div className="border-t border-gray-200 dark:border-gray-700">
              <button
                type="button"
                onClick={() => {
                  onCreateNew();
                  close();
                }}
                className={cn(
                  'flex items-center gap-2 w-full px-3 py-2 text-sm',
                  'text-green-700 dark:text-green-400',
                  'hover:bg-green-50 dark:hover:bg-green-900/30',
                )}
              >
                <PlusIcon className="w-4 h-4" aria-hidden="true" />
                {createNewLabel}
              </button>
            </div>
          )}
        </div>,
        document.body,
      )}

      {error && (
        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
