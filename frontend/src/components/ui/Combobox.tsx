'use client';

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useClickOutside } from '@/hooks/useClickOutside';
import { createPortal } from 'react-dom';
import { placePopover } from './InfoTooltip';
import { cn, inputBaseClasses, inputErrorClasses } from '@/lib/utils';
import { createSearchMatcher, normalizeForSearch } from '@/lib/helpers/search-match';

interface ComboboxOption {
  value: string;
  label: string;
  subtitle?: string;
  /** Additional search terms that participate in filtering but are not displayed by default */
  keywords?: string[];
  /**
   * A short code, or several, that list the option first when one is typed
   * exactly, ignoring case (a category's abbreviation, a payee's
   * abbreviations). Shown subtly beside the label.
   */
  abbreviation?: string | readonly string[] | null;
  /**
   * A mark drawn before the label in the list: a payee's favicon, a
   * category's glyph. Decoration only; the label is what is matched and typed.
   */
  icon?: ReactNode;
}

interface ComboboxProps {
  label?: string;
  placeholder?: string;
  options: ComboboxOption[];
  value?: string;
  initialDisplayValue?: string;
  onChange: (value: string, label: string) => void;
  onInputChange?: (value: string) => void;
  onCreateNew?: (name: string) => void;
  error?: string;
  disabled?: boolean;
  allowCustomValue?: boolean;
  /** Render dropdown in a portal to escape overflow clipping (e.g. inside modals) */
  usePortal?: boolean;
  /** Always show option subtitles, not just when filtering */
  alwaysShowSubtitle?: boolean;
  /** Values to sort to the top of the list when not filtering */
  priorityValues?: string[];
  /**
   * Open the dropdown when the input gains focus. Defaults to true. Set false
   * when the field may be auto-focused (e.g. it is the first focusable element
   * in a modal) so the list only opens on an explicit click, keypress, or type.
   */
  openOnFocus?: boolean;
  /**
   * The `value` prop is an opaque id (e.g. a UUID), so it must never be
   * rendered as input text -- when it cannot be resolved to an option label
   * yet (options still loading), the field shows `initialDisplayValue` or
   * stays blank instead. Set this on every id-backed combobox that also sets
   * `allowCustomValue` (whose custom values are reported via
   * `onChange('', text)`, never through `value`).
   */
  valueIsId?: boolean;
  /** Accessible name for the input when there is no visible `label`. */
  'aria-label'?: string;
  /**
   * When set, each option row gets a delete control that calls this instead of
   * selecting the option. For lists the user owns (e.g. free-text asset
   * classes) -- the parent performs the deletion and refreshes `options`.
   */
  onDeleteOption?: (value: string, label: string) => void;
  /** Accessible name for the per-option delete control. */
  deleteOptionAriaLabel?: string;
}

/** One collator for every comparison; `localeCompare` builds one per call. */
const LABEL_COLLATOR = new Intl.Collator();

interface IndexedOption {
  option: ComboboxOption;
  label: string;
  subtitle: string | undefined;
  keywords: string[];
  abbreviations: string[];
}

function indexOption(option: ComboboxOption): IndexedOption {
  return {
    option,
    label: normalizeForSearch(option.label),
    subtitle: option.subtitle ? normalizeForSearch(option.subtitle) : undefined,
    keywords: option.keywords?.map(normalizeForSearch) ?? [],
    abbreviations: abbreviationsOf(option)
      .map((code) => code.trim().toLowerCase())
      .filter((code) => code !== ''),
  };
}

/** An option's abbreviations as a list, whichever shape it gave them in. */
function abbreviationsOf(option: ComboboxOption): readonly string[] {
  const { abbreviation } = option;
  if (!abbreviation) return [];
  return typeof abbreviation === 'string' ? [abbreviation] : abbreviation;
}

const NO_ALIASES: ReadonlyMap<string, string> = new Map();

/**
 * Matches by label, subtitle or keyword; an option with an abbreviation
 * that is exactly the query (ignoring case) comes first, then label prefix matches,
 * then A-Z.
 * `matchedAliases` holds, for an option found by a keyword but not its label,
 * the first keyword that matched, which the row shows as the reason it is
 * listed.
 */
function filterAndRank(
  index: IndexedOption[],
  query: string,
): { options: ComboboxOption[]; matchedAliases: ReadonlyMap<string, string> } {
  const match = createSearchMatcher(query);
  const typedCode = query.trim().toLowerCase();
  const hits: { option: ComboboxOption; prefix: boolean; code: boolean }[] = [];
  const matchedAliases = new Map<string, string>();
  for (const entry of index) {
    const { option } = entry;
    const labelHit = match.includes(option.label, entry.label);
    const alias = labelHit
      ? undefined
      : option.keywords?.find((kw, i) => match.includes(kw, entry.keywords[i]));
    if (alias) matchedAliases.set(option.value, alias);
    const code = !!typedCode && entry.abbreviations.includes(typedCode);
    if (labelHit || alias || code || match.includes(option.subtitle, entry.subtitle)) {
      hits.push({ option, prefix: match.startsWith(option.label, entry.label), code });
    }
  }
  hits.sort((a, b) => {
    if (a.code !== b.code) return a.code ? -1 : 1;
    if (a.prefix !== b.prefix) return a.prefix ? -1 : 1;
    return LABEL_COLLATOR.compare(a.option.label, b.option.label);
  });
  return { options: hits.map((hit) => hit.option), matchedAliases };
}

/** Priority values first, in their given order, then A-Z. */
function sortByPriority(options: ComboboxOption[], priorityValues: string[] | undefined): ComboboxOption[] {
  if (!priorityValues || priorityValues.length === 0) return options;
  const rank = new Map(priorityValues.map((v, i) => [v, i] as const));
  return [...options].sort((a, b) => {
    const aIdx = rank.get(a.value);
    const bIdx = rank.get(b.value);
    if (aIdx !== undefined && bIdx === undefined) return -1;
    if (aIdx === undefined && bIdx !== undefined) return 1;
    if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
    return LABEL_COLLATOR.compare(a.label, b.label);
  });
}

export function Combobox({
  label,
  placeholder,
  options,
  value,
  initialDisplayValue,
  onChange,
  onInputChange,
  onCreateNew,
  error,
  disabled = false,
  allowCustomValue = false,
  usePortal = false,
  alwaysShowSubtitle = false,
  priorityValues,
  openOnFocus = true,
  valueIsId = false,
  'aria-label': ariaLabel,
  onDeleteOption,
  deleteOptionAriaLabel,
}: ComboboxProps) {
  const t = useTranslations('common');
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState(initialDisplayValue || '');
  const [selectedLabel, setSelectedLabel] = useState(initialDisplayValue || '');
  const [isTyping, setIsTyping] = useState(false);
  const [filterText, setFilterText] = useState(''); // Separate filter text for searching
  const [hasInitialized, setHasInitialized] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isDeleteRef = useRef(false);
  const isNavigatingRef = useRef(false);
  const prevFilterTextRef = useRef('');
  // Timestamp of the last touch-triggered focus/open: resize and scroll events
  // within this window are almost certainly the virtual keyboard animating,
  // not a real layout shift, so they are ignored to stop the dropdown from
  // repositioning (and in practice disappearing) on mobile.
  const focusTimestampRef = useRef(0);
  const recentTouchRef = useRef(false);

  // Calculate portal dropdown position from input element
  const updateDropdownPos = useCallback(() => {
    if (!usePortal || !inputRef.current) return;
    const rect = inputRef.current.getBoundingClientRect();
    const vv = typeof window !== 'undefined' && window.visualViewport;
    const viewportWidth = vv ? vv.width : window.innerWidth;
    const viewportHeight = vv ? vv.height : window.innerHeight;
    const position = placePopover(rect,
      { width: rect.width, height: listRef.current?.offsetHeight || 240 },
      'bottom', { width: viewportWidth, height: viewportHeight });
    setDropdownPos({ ...position, width: rect.width });
  }, [usePortal]);

  // Measure before paint so a low input opens upward without scrolling the page.
  useLayoutEffect(() => {
    if (isOpen && usePortal) updateDropdownPos();
  }, [isOpen, usePortal, updateDropdownPos]);

  // Keep the portal anchored while its modal scrolls, including a delayed scroll
  // event from focusing the input. Closing here makes the first click disappear.
  // On mobile, resize and scroll events fired within 400 ms of focus are
  // suppressed: they come from the virtual keyboard opening, and repositioning
  // during that animation makes the dropdown flash and disappear.
  useEffect(() => {
    if (!isOpen || !usePortal) return;
    const KEYBOARD_SETTLE_MS = 400;
    const handleScrollOrResize = (event: Event) => {
      if (event.target instanceof Node && listRef.current?.contains(event.target)) return;
      if (Date.now() - focusTimestampRef.current < KEYBOARD_SETTLE_MS) return;
      updateDropdownPos();
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen, usePortal, updateDropdownPos]);

  // Read selectedLabel via ref so the value-sync effect can inspect it without
  // depending on it (and re-firing in feedback loops with state it sets itself).
  const selectedLabelRef = useRef(selectedLabel);
  useEffect(() => {
    selectedLabelRef.current = selectedLabel;
  });

  // Find selected option label when value changes (only if not currently typing)
  /* eslint-disable react-hooks/set-state-in-effect -- syncing display state from prop changes */
  useEffect(() => {
    if (isTyping) return;

    if (value) {
      const option = options.find(opt => opt.value === value);
      if (option) {
        setSelectedLabel(option.label);
        setInputValue(option.label);
        setHasInitialized(true);
      } else if (initialDisplayValue && !hasInitialized) {
        // Option not found yet (options list still loading): show the caller's
        // display name, never the raw value -- for id-backed fields the raw
        // value is a UUID and must not flash in the input while lists load.
        setInputValue(initialDisplayValue);
        setSelectedLabel(initialDisplayValue);
      } else if (allowCustomValue && !valueIsId) {
        // Display the raw value for custom values not in options list. An
        // id-backed value stays blank instead until it resolves to a label.
        setSelectedLabel(value);
        setInputValue(value);
        setHasInitialized(true);
      }
    } else if (!allowCustomValue) {
      setSelectedLabel('');
      setInputValue('');
    } else if (initialDisplayValue && !hasInitialized) {
      // For custom values, use initial display value
      setInputValue(initialDisplayValue);
      setSelectedLabel(initialDisplayValue);
      setHasInitialized(true);
    } else if (selectedLabelRef.current && options.some(opt => opt.label === selectedLabelRef.current)) {
      // Programmatic clear: value is empty but the displayed label was a known
      // option (not a user-typed custom value), so sync the display to empty.
      setSelectedLabel('');
      setInputValue('');
    }
  }, [value, options, isTyping, allowCustomValue, valueIsId, initialDisplayValue, hasInitialized]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Lift the current typed text to the parent: snap to an exact option match if
  // one exists, otherwise commit it as a custom value. Shared by the
  // click-outside and Tab handlers so a freshly-typed value is never discarded
  // when focus leaves the field without explicitly picking a dropdown option.
  const commitTypedCustomValue = useCallback(() => {
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    const matchedOption = options.find(
      (opt) => opt.label.toLowerCase() === trimmed.toLowerCase(),
    );
    if (matchedOption) {
      setSelectedLabel(matchedOption.label);
      setInputValue(matchedOption.label);
      onChange(matchedOption.value, matchedOption.label);
    } else if (trimmed !== selectedLabel) {
      setSelectedLabel(trimmed);
      onChange('', trimmed);
    }
  }, [inputValue, options, selectedLabel, onChange]);

  // Close dropdown when clicking outside. In portal mode the list renders
  // outside wrapperRef, so it is checked separately; otherwise it lives inside
  // the wrapper and the listRef check is harmlessly redundant.
  // On mobile, ignore mousedown events that arrive within 400 ms of focus:
  // the virtual keyboard opening triggers synthetic pointer events whose
  // coordinates may fall outside the wrapper, closing the dropdown immediately.
  useClickOutside([wrapperRef, listRef], (event) => {
    const KEYBOARD_SETTLE_MS = 400;
    if (Date.now() - focusTimestampRef.current < KEYBOARD_SETTLE_MS) return;
    setIsOpen(false);
    // Only process if user was actively typing AND the click is not on a form submit button
    // This prevents the click-outside handler from interfering with form submission
    const target = event.target as HTMLElement;
    const isSubmitButton = target.closest('button[type="submit"]');

    if (isTyping) {
      setIsTyping(false);

      if (!inputValue.trim()) {
        // User erased the text -- clear the selection
        if (selectedLabel) {
          setSelectedLabel('');
          setInputValue('');
          onChange('', '');
        }
      } else if (allowCustomValue) {
        // Commit the typed value -- even when the click lands on a submit button
        // -- so a freshly-typed custom value is lifted to the parent before the
        // form reads it. Snap to an exact option match when one exists.
        commitTypedCustomValue();
      } else if (!isSubmitButton && selectedLabel) {
        // Not allowing custom values: restore the committed label, but don't
        // fight a form submission already in progress.
        setInputValue(selectedLabel);
      }
    }
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Ignore input changes right after opening (caused by select())
    if (justOpenedRef.current) {
      return;
    }

    const newValue = e.target.value;
    setFilterText(newValue); // Track what user typed for filtering
    if (usePortal && !isOpen) updateDropdownPos();
    setIsOpen(true);
    setIsTyping(true);
    isNavigatingRef.current = false; // User is typing, not navigating

    if (onInputChange) {
      onInputChange(newValue);
    }

    setInputValue(newValue);
    isDeleteRef.current = false;
  };

  const handleSelectOption = (option: ComboboxOption) => {
    setInputValue(option.label);
    setSelectedLabel(option.label);
    setIsTyping(false);
    onChange(option.value, option.label);
    setIsOpen(false);
  };

  // Track if we just opened the dropdown to ignore immediate input changes
  const justOpenedRef = useRef(false);

  const openDropdown = () => {
    // Always reset to show all options when dropdown opens
    setFilterText('');
    setIsTyping(false);
    // Compute portal position before opening so dropdown renders in portal on first paint
    if (usePortal) updateDropdownPos();
    setIsOpen(true);
    isNavigatingRef.current = false;
    // Mark that we just opened - this prevents select() from triggering filter
    justOpenedRef.current = true;
    if (recentTouchRef.current) focusTimestampRef.current = Date.now();
    setTimeout(() => {
      justOpenedRef.current = false;
    }, 100);
  };

  // On touch devices, mark that the interaction started from a touch so the
  // virtual-keyboard guards only fire on genuine mobile interactions, not on
  // programmatic or mouse-driven focus in tests or on desktop.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const markTouch = () => {
      recentTouchRef.current = true;
      setTimeout(() => { recentTouchRef.current = false; }, 800);
    };
    input.addEventListener('touchstart', markTouch, { passive: true });
    return () => input.removeEventListener('touchstart', markTouch);
  }, []);

  const handleFocus = () => {
    if (recentTouchRef.current) focusTimestampRef.current = Date.now();
    // When openOnFocus is disabled, focusing the input (e.g. a modal
    // auto-focusing the first focusable element) must not open the dropdown;
    // it only opens on an explicit click, keypress, or typing.
    if (openOnFocus) openDropdown();
    // Select all text when focusing so user can easily type to filter
    if (inputRef.current && inputValue) {
      setTimeout(() => {
        inputRef.current?.select();
      }, 0);
    }
  };

  const handleClick = () => {
    // Handle click on already-focused input (onFocus won't fire again)
    // Always reset and open to show full list
    openDropdown();
  };

  // When dropdown is open and user is typing, filter by what they typed
  // Otherwise show all options. Prefix matches are sorted first for relevance.
  // When not filtering: priority values first, then alphabetical.
  // Each option's search keys are worked out once per options list, not once
  // per keystroke or highlight move.
  const searchIndex = useMemo(() => options.map(indexOption), [options]);
  const { options: filteredOptions, matchedAliases } = useMemo(
    () => (isTyping && filterText)
      ? filterAndRank(searchIndex, filterText)
      : { options: sortByPriority(options, priorityValues), matchedAliases: NO_ALIASES },
    [isTyping, filterText, searchIndex, options, priorityValues],
  );

  // Check if input matches an existing option exactly
  const exactMatch = options.some(
    option => option.label.toLowerCase() === inputValue.toLowerCase()
  );

  // Show "Create new" option if custom values allowed and input doesn't match exactly (only when typing)
  const showCreateOption = allowCustomValue && isTyping && inputValue.trim() && !exactMatch;

  // Total number of items in the dropdown (create option counts as index 0 if shown)
  const totalItems = filteredOptions.length + (showCreateOption ? 1 : 0);

  // Find index of currently selected option to highlight it
  const selectedOptionIndex = filteredOptions.findIndex(opt => opt.value === value);

  // Reset highlighted index when dropdown opens or filter results change
  /* eslint-disable react-hooks/set-state-in-effect -- syncing UI state from derived values */
  useEffect(() => {
    if (isOpen) {
      if (isTyping && filteredOptions.length > 0) {
        // Only auto-highlight on new filter text, not during arrow key navigation
        if (!isNavigatingRef.current && filterText !== prevFilterTextRef.current) {
          setHighlightedIndex(showCreateOption ? 1 : 0);
        }
      } else if (!isTyping && selectedOptionIndex >= 0) {
        // If there's a selected value and we're not typing, highlight it
        setHighlightedIndex(showCreateOption ? selectedOptionIndex + 1 : selectedOptionIndex);
      } else {
        setHighlightedIndex(-1);
      }
    }
    prevFilterTextRef.current = filterText;
  }, [isOpen, isTyping, selectedOptionIndex, showCreateOption, filteredOptions.length, filterText]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Scroll highlighted/selected item into view when dropdown opens
  useEffect(() => {
    if (isOpen && listRef.current && selectedOptionIndex >= 0 && !isTyping) {
      // Small delay to ensure DOM is ready
      setTimeout(() => {
        const items = listRef.current?.querySelectorAll('[data-option-index]');
        const targetIndex = showCreateOption ? selectedOptionIndex + 1 : selectedOptionIndex;
        const selectedItem = items?.[targetIndex] as HTMLElement;
        if (selectedItem) {
          selectedItem.scrollIntoView({ block: 'nearest' });
        }
      }, 0);
    }
  }, [isOpen, selectedOptionIndex, showCreateOption, isTyping]);

  // Scroll highlighted item into view during keyboard navigation
  useEffect(() => {
    if (highlightedIndex >= 0 && listRef.current) {
      const items = listRef.current.querySelectorAll('[data-option-index]');
      const highlightedItem = items[highlightedIndex] as HTMLElement;
      if (highlightedItem) {
        highlightedItem.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [highlightedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Track deletion keys to suppress inline autocomplete on backspace/delete
    if (e.key === 'Backspace' || e.key === 'Delete') {
      isDeleteRef.current = true;
    }

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (usePortal) updateDropdownPos();
        setIsOpen(true);
        setHighlightedIndex(0);
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        isNavigatingRef.current = true;
        setHighlightedIndex(prev =>
          prev < totalItems - 1 ? prev + 1 : prev
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        isNavigatingRef.current = true;
        setHighlightedIndex(prev =>
          prev > 0 ? prev - 1 : prev
        );
        break;
      case 'Enter':
        e.preventDefault();
        if (highlightedIndex >= 0) {
          if (showCreateOption && highlightedIndex === 0) {
            handleCreateNew();
          } else {
            const optionIndex = showCreateOption ? highlightedIndex - 1 : highlightedIndex;
            if (optionIndex >= 0 && optionIndex < filteredOptions.length) {
              handleSelectOption(filteredOptions[optionIndex]);
            }
          }
        }
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        setHighlightedIndex(-1);
        // Reset input to selected value
        if (selectedLabel) {
          setInputValue(selectedLabel);
        }
        setIsTyping(false);
        break;
      case 'Tab':
        // Accept the highlighted/autocompleted option on Tab, then let focus move naturally
        if (isTyping) {
          if (highlightedIndex >= 0) {
            if (showCreateOption && highlightedIndex === 0) {
              handleCreateNew();
            } else {
              const optionIndex = showCreateOption ? highlightedIndex - 1 : highlightedIndex;
              if (optionIndex >= 0 && optionIndex < filteredOptions.length) {
                handleSelectOption(filteredOptions[optionIndex]);
              }
            }
          } else if (allowCustomValue) {
            // No option highlighted: lift any typed custom value to the parent so
            // tabbing out of the field (instead of clicking away) doesn't discard
            // it -- otherwise the form reads a blank payee on submit.
            commitTypedCustomValue();
          }
        }
        setIsOpen(false);
        setIsTyping(false);
        // Don't prevent default - allow normal Tab navigation to next field
        break;
    }
  };

  const handleCreateNew = () => {
    const trimmedValue = inputValue.trim();
    if (onCreateNew) {
      // Let parent handle creation - it will update value/options
      onCreateNew(trimmedValue);
    } else {
      // Fallback: just pass the custom value
      onChange('', trimmedValue);
    }
    setSelectedLabel(trimmedValue);
    setIsTyping(false);
    setIsOpen(false);
  };

  // A mouse pick must leave focus in the input. The rows are not focusable, so
  // a mousedown on one would blur the input, and once the list closes the row
  // it landed on is gone: the next Tab then starts again from the top of the
  // page (the app menu) instead of moving to the field after this one.
  const keepInputFocus = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  // The picked option's mark sits in the field while the field still shows that
  // option; once the reader types something else, it is no longer theirs.
  const pickedIcon = (() => {
    if (!value) return null;
    const picked = options.find((opt) => opt.value === value);
    return picked?.icon != null && inputValue === picked.label ? picked.icon : null;
  })();

  const dropdownContent = (
    <div
      ref={listRef}
      className={cn(
        'bg-white dark:bg-gray-800 shadow-lg dark:shadow-gray-700/50 max-h-60 rounded-md py-1 text-base ring-1 ring-black ring-opacity-5 dark:ring-gray-600 overflow-auto focus:outline-none sm:text-sm',
        usePortal ? 'fixed z-[100]' : 'absolute z-10 mt-1 w-full',
      )}
      style={usePortal && dropdownPos ? { top: dropdownPos.top, left: dropdownPos.left, width: dropdownPos.width } : undefined}
    >
      {showCreateOption && (
        <div
          data-option-index="0"
          onMouseDown={keepInputFocus}
          onClick={handleCreateNew}
          className={cn(
            'cursor-pointer select-none relative py-2 pl-3 pr-9 border-b border-gray-100 dark:border-gray-700',
            highlightedIndex === 0 ? 'bg-green-100 dark:bg-green-900' : 'hover:bg-green-50 dark:hover:bg-green-900/50'
          )}
        >
          <div className="flex items-center min-w-0">
            <span className="text-green-600 dark:text-green-400 mr-2 flex-shrink-0">+</span>
            {/* truncate, like every option row below: the dropdown is only as
                wide as its input, and a long name would otherwise overflow it
                -- worst in the transaction form, where the payee field gives up
                width to the history button. */}
            <span className="block truncate font-medium text-green-700 dark:text-green-300">
              {t('combobox.createOption', { value: inputValue.trim() })}
            </span>
          </div>
        </div>
      )}
      {filteredOptions.map((option, index) => {
        const optionIndex = showCreateOption ? index + 1 : index;
        const isSelected = option.value === value;
        const isHighlighted = highlightedIndex === optionIndex;
        return (
          <div
            key={option.value}
            data-option-index={optionIndex}
            onMouseDown={keepInputFocus}
            onClick={() => handleSelectOption(option)}
            className={cn(
              'cursor-pointer select-none relative py-2 pl-3',
              onDeleteOption ? 'pr-16' : 'pr-9',
              isHighlighted ? 'bg-blue-100 dark:bg-blue-900' : 'hover:bg-blue-50 dark:hover:bg-blue-900/50',
              isSelected && !isHighlighted && 'bg-blue-50 dark:bg-blue-900/30'
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              {option.icon != null && (
                <span aria-hidden="true" className="flex shrink-0">
                  {option.icon}
                </span>
              )}
              <div className="flex flex-col min-w-0 flex-1">
                {abbreviationsOf(option).length > 0 ? (
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className={cn(
                      'block truncate dark:text-gray-100',
                      isSelected ? 'font-semibold' : 'font-medium'
                    )}>
                      {option.label}
                    </span>
                    {/* A payee may hold ten codes: capped so the name stays readable. */}
                    <span className="max-w-[40%] shrink-0 truncate text-xs text-gray-400 dark:text-gray-500">
                      {abbreviationsOf(option).join(', ')}
                    </span>
                  </div>
                ) : (
                  <span className={cn(
                    'block truncate dark:text-gray-100',
                    isSelected ? 'font-semibold' : 'font-medium'
                  )}>
                    {option.label}
                  </span>
                )}
                {option.subtitle && (alwaysShowSubtitle || (isTyping && filterText)) && (
                  <span className="text-gray-500 dark:text-gray-400 text-xs truncate">
                    {option.subtitle}
                  </span>
                )}
                {isTyping && filterText && (() => {
                  const matchedKeyword = matchedAliases.get(option.value);
                  if (!matchedKeyword) return null;
                  return (
                    <span className="text-purple-500 dark:text-purple-400 text-xs truncate">
                      {t('combobox.aliasMatch', { keyword: matchedKeyword })}
                    </span>
                  );
                })()}
              </div>
            </div>
            {onDeleteOption && (
              <button
                type="button"
                tabIndex={-1}
                aria-label={
                  deleteOptionAriaLabel
                    ? `${deleteOptionAriaLabel}: ${option.label}`
                    : t('combobox.deleteOption', { value: option.label })
                }
                title={
                  deleteOptionAriaLabel ??
                  t('combobox.deleteOption', { value: option.label })
                }
                // Delete instead of select: mousedown is where the row's click
                // would otherwise begin, so stop it there as well.
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsOpen(false);
                  onDeleteOption(option.value, option.label);
                }}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-red-600 dark:hover:text-red-400"
              >
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2h12a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM5 8a1 1 0 012 0v7a1 1 0 11-2 0V8zm4-1a1 1 0 00-1 1v7a1 1 0 102 0V8a1 1 0 00-1-1zm4 1a1 1 0 112 0v7a1 1 0 11-2 0V8z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
            )}
            {isSelected && (
              <span
                className={cn(
                  'absolute inset-y-0 flex items-center text-blue-600 dark:text-blue-400',
                  onDeleteOption ? 'right-8 pr-1' : 'right-0 pr-4',
                )}
              >
                <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  const renderDropdown = () => {
    if (usePortal && dropdownPos) {
      return createPortal(dropdownContent, document.body);
    }
    return dropdownContent;
  };

  return (
    <div ref={wrapperRef} className="w-full relative">
      {label && (
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {label}
        </label>
      )}
      <div className="relative">
        {pickedIcon != null && (
          <span
            aria-hidden="true"
            data-testid="combobox-picked-icon"
            className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5"
          >
            {pickedIcon}
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={handleInputChange}
          onFocus={handleFocus}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? t('combobox.selectOrType')}
          aria-label={ariaLabel}
          disabled={disabled}
          // `!`: the unlayered `[type='text']` rule in globals.css sets the
          // padding and outranks a plain utility, so `pl-9` alone would leave
          // the label under the picked icon and `pr-8` under the clear button.
          className={cn(
            inputBaseClasses,
            error && inputErrorClasses,
            inputValue && !disabled && 'pr-8!',
            pickedIcon != null && 'pl-9!'
          )}
        />
        {inputValue && !disabled && (
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => {
              e.preventDefault();
              setInputValue('');
              setSelectedLabel('');
              setFilterText('');
              setIsTyping(false);
              onChange('', '');
              inputRef.current?.focus();
            }}
            className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
          </button>
        )}
        {isOpen && (filteredOptions.length > 0 || showCreateOption) && renderDropdown()}
      </div>
      {error && (
        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
