'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sharesRecord } from '@/lib/saved-filters';

/** How long typing rests before the search is applied: the Transactions page's. */
export const SEARCH_DEBOUNCE_MS = 300;

interface FilterControlsInput<F extends { search?: string; fromSaved?: boolean }> {
  /** The filters in force. */
  value: F;
  /** The same filters with none of them set. */
  empty: F;
  /** Whether `value` narrows anything. */
  active: boolean;
  onChange: (next: F) => void;
  /**
   * The filters that name records, on a surface whose saved filters are marked
   * (`fromSaved`): the mark goes once the reader has taken all of them out.
   */
  recordLists?: readonly (keyof F)[];
}

/**
 * What a filter bar does to a surface that keeps its filters as one value:
 * the search box's text and its pause, a typed filter, Clear all and its Undo.
 *
 * The text is the box's own while it is typed and reaches the list once typing
 * rests, so a word is one request rather than one per letter. A search the box
 * did not send itself (Clear all, a saved filter) replaces the text; its own
 * value coming back does not, so a letter typed meanwhile is kept.
 */
export function useFilterControls<F extends { search?: string; fromSaved?: boolean }>({
  value,
  empty,
  active,
  onChange,
  recordLists = [],
}: FilterControlsInput<F>) {
  const applied = value.search ?? '';
  const [text, setText] = useState(applied);
  const [sent, setSent] = useState(applied);
  const [seen, setSeen] = useState(applied);
  if (applied !== seen) {
    setSeen(applied);
    if (applied !== sent) {
      setText(applied);
      setSent(applied);
    }
  }

  // Read when the pause runs out, so a filter changed meanwhile is not undone
  // and a new render does not restart the pause.
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });
  const send = useCallback((search: string) => {
    setSent(search);
    latest.current.onChange({ ...latest.current.value, search });
  }, []);
  useEffect(() => {
    if (text === sent) return;
    const timer = setTimeout(() => send(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, sent, send]);

  // What Clear all removed, for Undo until another filter is set.
  const [cleared, setCleared] = useState<F | null>(null);
  if (cleared !== null && active) setCleared(null);

  /** Put a whole set in force, the search box included. */
  const replace = (next: F) => {
    const search = next.search ?? '';
    setText(search);
    setSent(search);
    onChange(next);
  };

  /** The filters after the reader's own change to some of them. */
  const edited = (patch: Partial<F>): F => {
    const next = { ...value, ...patch };
    return next.fromSaved && !sharesRecord(value, next, recordLists)
      ? { ...next, fromSaved: undefined }
      : next;
  };

  return {
    searchText: text,
    setSearchText: setText,
    /** Search now rather than when the pause runs out. */
    submitSearch: () => {
      if (text !== sent) send(text);
    },
    patch: (patch: Partial<F>) => onChange(edited(patch)),
    /** Apply the filter the typed text named, in place of searching for it. */
    applyTyped: (patch: Partial<F>) => replace({ ...edited(patch), search: '' }),
    replace,
    canClear: active || text !== '',
    clear: () => {
      setCleared(active ? value : null);
      replace(empty);
    },
    canUndo: cleared !== null,
    undo: () => {
      if (cleared !== null) replace(cleared);
    },
  };
}
