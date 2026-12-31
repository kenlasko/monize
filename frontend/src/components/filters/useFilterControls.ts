'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sharesRecord } from '@/lib/saved-filters';
import { useFilterPanelStore } from '@/store/filterPanelStore';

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

/** Whether two sets say the same: a filter left out is one that is empty. */
function sameFilters<F extends object>(a: F, b: F): boolean {
  const said = (value: unknown) =>
    value === '' || (Array.isArray(value) && value.length === 0) ? undefined : JSON.stringify(value);
  const names = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof F>;
  return [...names].every((name) => said(a[name]) === said(b[name]));
}

/**
 * What a filter bar does to a surface that keeps its filters as one value:
 * the search box's text and its pause, a typed filter, and Undo for Clear all
 * and for a chip taken off: these filters are not in the URL, so Back would
 * leave the page instead.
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
  // The reader is choosing a filter for the text, not searching for it.
  const [held, holdSearch] = useState(false);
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
    if (held || text === sent) return;
    const timer = setTimeout(() => send(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, sent, send, held]);

  // What was in force before filters were taken off, for Undo until anything
  // else changes them. `label` names the one taken off, null for all of them.
  // `landed` once the page holds the filters that were left: a change after that
  // ends the offer for good, so coming back to the same filters does not revive it.
  const [removal, setRemoval] = useState<{
    before: F;
    after: F;
    label: string | null;
    landed: boolean;
  } | null>(null);
  const undoable = removal !== null && sameFilters(value, removal.after) ? removal : null;
  if (undoable !== null && !undoable.landed) setRemoval({ ...undoable, landed: true });
  else if (undoable === null && removal?.landed) setRemoval(null);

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

  /** Take one filter off: what the x on its chip does. */
  const remove = (patch: Partial<F>, label: string) => {
    const after = edited(patch);
    setRemoval({ before: value, after, label, landed: false });
    onChange(after);
  };
  const clear = () => {
    setRemoval(active ? { before: value, after: empty, label: null, landed: false } : null);
    replace(empty);
  };

  // An empty result offers the same two, and Undo has to answer for them there.
  const ways = useRef({ remove, clear });
  useEffect(() => {
    ways.current = { remove, clear };
  });
  const setRemover = useFilterPanelStore((state) => state.setRemover);
  useEffect(() => {
    setRemover({
      remove: (patch, label) => ways.current.remove(patch as Partial<F>, label),
      clear: () => ways.current.clear(),
    });
    return () => setRemover(null);
  }, [setRemover]);

  return {
    searchText: text,
    setSearchText: setText,
    holdSearch,
    /** Search now rather than when the pause runs out. */
    submitSearch: () => {
      if (text !== sent) send(text);
    },
    patch: (patch: Partial<F>) => onChange(edited(patch)),
    remove,
    /** Apply the filter the typed text named, in place of searching for it. */
    applyTyped: (patch: Partial<F>) => replace({ ...edited(patch), search: '' }),
    replace,
    canClear: active || text !== '',
    clear,
    canUndo: undoable !== null,
    /** The filter Undo brings back; `undefined` where it is all of them. */
    removedLabel: undoable?.label ?? undefined,
    undo: () => {
      if (undoable !== null) replace(undoable.before);
    },
  };
}
