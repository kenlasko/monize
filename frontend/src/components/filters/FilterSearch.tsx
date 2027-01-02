'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { useAnchoredList } from '@/hooks/useAnchoredList';
import { cn, inputBaseClasses } from '@/lib/utils';

/** A filter the typed text names: "Costco", a payee. */
export interface FilterSuggestion {
  id: string;
  label: string;
  /** What typing matches, where the label says more than the name. */
  searchText?: string;
  /** Which filter it is, shown beside it: "Payee". */
  kind: string;
  icon?: ReactNode;
}

/** How long the filters just offered are left to be read before the rows are searched under them. */
export const FILTER_CHOICE_MS = 700;

interface FilterSearchProps<S extends FilterSuggestion> {
  value: string;
  onChange: (value: string) => void;
  /** Search the rows for the text now, without waiting for the reader to stop typing. */
  onSubmit: () => void;
  /**
   * Set while the reader may be about to pick a filter: the caller searches
   * once it is let go. Typed text that names a filter is seldom a search, and
   * searching for it first flashes a list nobody asked for.
   */
  onHold: (held: boolean) => void;
  /** The filters `value` names, best first; empty for none. */
  suggestions: readonly S[];
  /** Apply one. The caller clears the text: it named the filter, not the rows. */
  onChoose: (suggestion: S) => void;
  label: string;
  placeholder: string;
  /** Drawn inside the box at its end: the search syntax help. */
  trailing?: ReactNode;
}

/**
 * A search box that also offers filters: typing "cost" searches the rows for
 * it as it always has, and lists the payee Costco to filter by instead.
 *
 * The text is a search until the reader picks something, so Enter with nothing
 * highlighted is the search and never a filter guessed for them.
 */
export function FilterSearch<S extends FilterSuggestion>({
  value,
  onChange,
  onSubmit,
  onHold,
  suggestions,
  onChoose,
  label,
  placeholder,
  trailing,
}: FilterSearchProps<S>) {
  const t = useTranslations('common');
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  // -1 is nothing highlighted, 0 the search itself, then the suggestions.
  const [active, setActive] = useState(-1);

  const text = value.trim();
  const listOpen = open && text !== '' && suggestions.length > 0;
  const optionCount = suggestions.length + 1;
  const highlighted = active < optionCount ? active : -1;
  useAnchoredList(inputRef, listRef, listOpen, { minWidth: 384, maxListHeight: 384 });
  const optionId = (index: number) => `${listId}-${index}`;

  // Reading the list is a moment after the last letter; being on it, with the
  // arrows or the pointer, lasts as long as it lasts. A list that opens under a
  // resting pointer is not pointed at: only a move since the last letter counts.
  const [pointed, setPointed] = useState(false);
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  if (pointed && !listOpen) setPointed(false);
  const [readText, setReadText] = useState('');
  const held = listOpen && (highlighted >= 0 || pointed || readText !== text);
  useEffect(() => {
    if (!listOpen) return;
    const timer = setTimeout(() => setReadText(text), FILTER_CHOICE_MS);
    return () => clearTimeout(timer);
  }, [listOpen, text]);
  useEffect(() => onHold(held), [held, onHold]);

  const dismiss = () => {
    setOpen(false);
    setActive(-1);
    setPointed(false);
  };

  const choose = (index: number) => {
    dismiss();
    if (index <= 0) onSubmit();
    else onChoose(suggestions[index - 1]);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // An input method's own Enter and arrows are not the list's.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(listOpen ? highlighted : -1);
    } else if (event.key === 'Escape' && listOpen) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!listOpen) {
        if (text !== '' && suggestions.length > 0) setOpen(true);
        return;
      }
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(highlighted === -1 && step === -1 ? optionCount - 1 : (highlighted + step + optionCount) % optionCount);
    }
  };

  const optionClass = (index: number) =>
    cn(
      'flex min-h-11 cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-gray-900 sm:min-h-9 dark:text-gray-100',
      // An outline: a tint alone is too faint to follow with the arrow keys, and
      // Windows' contrast themes leave it out.
      highlighted === index
        ? 'bg-blue-50 outline-2 -outline-offset-2 outline-blue-600 dark:bg-blue-900/30 dark:outline-blue-400'
        : HOVER_ROW_ON_CARD,
    );
  const option = (index: number) => ({
    id: optionId(index),
    role: 'option',
    'aria-selected': highlighted === index,
    className: optionClass(index),
  });

  return (
    <div className="relative">
      <MagnifyingGlassIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-gray-400"
      />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={listOpen}
        aria-controls={listOpen ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={listOpen && highlighted >= 0 ? optionId(highlighted) : undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
          setPointed(false);
        }}
        onKeyDown={onKeyDown}
        // Leaving the box closes the list; a press on an option never blurs it.
        onBlur={dismiss}
        className={cn(
          inputBaseClasses,
          // Important: the unlayered `[type='text']` rule in globals.css sets the
          // padding and outranks a plain utility.
          'h-11 truncate pl-10! text-sm sm:h-10',
          trailing && value !== '' ? 'pr-18!' : 'pr-10!',
          'placeholder-gray-500 dark:placeholder-gray-400',
        )}
      />
      <div className="absolute inset-y-0 right-1 flex items-center">
        {value !== '' && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              dismiss();
              inputRef.current?.focus();
            }}
            aria-label={t('filters.clearSearch')}
            className="flex h-11 w-8 items-center justify-center rounded text-gray-500 sm:h-8 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <XMarkIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {trailing}
      </div>
      {listOpen &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={t('filters.suggestions')}
            // Keep the cursor in the box: a press would blur it before the click.
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={(event) => {
              pointerAt.current = { x: event.clientX, y: event.clientY };
            }}
            onMouseMove={(event) => {
              const from = pointerAt.current;
              if (from !== null && from.x === event.clientX && from.y === event.clientY) return;
              pointerAt.current = { x: event.clientX, y: event.clientY };
              setPointed(true);
            }}
            onMouseLeave={() => setPointed(false)}
            className="fixed z-[100] overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
          >
            <li {...option(0)} onClick={() => choose(0)}>
              <MagnifyingGlassIcon className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
              <span className="min-w-0 truncate">{t('filters.rowsContaining', { text })}</span>
            </li>
            {suggestions.map((suggestion, index) => (
              <li key={suggestion.id} {...option(index + 1)} onClick={() => choose(index + 1)}>
                {suggestion.icon != null && (
                  <span aria-hidden="true" className="flex shrink-0">
                    {suggestion.icon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{suggestion.label}</span>
                <span className="shrink-0 text-xs text-gray-600 dark:text-gray-300">{suggestion.kind}</span>
              </li>
            ))}
          </ul>,
          document.body,
        )}
      <span role="status" className="sr-only">
        {listOpen ? t('filters.suggestionCount', { count: suggestions.length }) : ''}
      </span>
    </div>
  );
}
