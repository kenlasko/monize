'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { getErrorMessage } from '@/lib/errors';
import {
  savedFiltersApi,
  SAVED_FILTER_NAME_MAX,
  type SavedFilter,
  type SavedFilterSurface,
  type SavedFilterValues,
} from '@/lib/saved-filters';

/** The server's list is no longer the one on screen: a name taken, a filter gone. */
export const listIsOutOfDate = (cause: unknown) =>
  isAxiosError(cause) && (cause.response?.status === 404 || cause.response?.status === 409);

/**
 * Whether the component is still on screen, for a request that outlives it. One
 * its surroundings hide for a while is not, though it is still mounted.
 */
export function useOnScreen(hidden = false): RefObject<boolean> {
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = !hidden;
    return () => {
      onScreen.current = false;
    };
  }, [hidden]);
  return onScreen;
}

interface SaveCurrentFiltersProps {
  surface: SavedFilterSurface;
  current: SavedFilterValues;
  saved: readonly SavedFilter[];
  /** The saved filter these were changed from: updating it is a button of its own. */
  changedFrom?: SavedFilter;
  /** What the filter replaced says from now on, where that is not `current`. */
  replacement?: (row: SavedFilter) => SavedFilterValues;
  /** The line over the name box; "Save the filters that are on now" without one. */
  heading?: string;
  /** Under the heading: what is being saved, where the reader has a choice. */
  scope?: ReactNode;
  /** `stillOpen` is whether this form is still the one on screen. */
  onSaved: (row: SavedFilter, stillOpen: boolean) => void;
  onOutOfDate: () => void;
  /**
   * Where the form was opened by a button of its own, the way back to it, on
   * Cancel and Escape. Not while a save is under way, which neither would stop.
   */
  onCancel?: () => void;
  /** Set while the form is kept, name and all, but cannot be seen. */
  hidden?: boolean;
}

/**
 * Name the filters on now. A name already taken replaces that one's filters.
 * The name box starts empty even where a saved filter was changed: a name put
 * there for the reader made Enter overwrite it.
 */
export function SaveCurrentFilters({
  surface,
  current,
  saved,
  changedFrom,
  replacement,
  heading,
  scope,
  onSaved,
  onOutOfDate,
  onCancel,
  hidden,
}: SaveCurrentFiltersProps) {
  const t = useTranslations('common');
  const onScreen = useOnScreen(hidden);
  // The menu and the panel can each have one open.
  const nameId = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Refused by one list says nothing of the other; the name typed stays.
  const [triedOn, setTriedOn] = useState(surface);
  if (surface !== triedOn) {
    setTriedOn(surface);
    setError(undefined);
  }
  const trimmed = name.trim();
  const taken = saved.find((row) => row.name.toLowerCase() === trimmed.toLowerCase());

  /** Over `replaced`, or as a new one under the name typed. */
  const save = async (replaced: SavedFilter | undefined) => {
    if (busy) return;
    setBusy(true);
    try {
      const row = replaced
        ? await savedFiltersApi.update(replaced.id, { filters: replacement?.(replaced) ?? current })
        : await savedFiltersApi.create({ surface, name: trimmed, filters: current });
      toast.success(t(replaced ? 'savedFilters.replaced' : 'savedFilters.saved', { name: row.name }));
      onSaved(row, onScreen.current);
    } catch (cause) {
      const message = getErrorMessage(cause, t('savedFilters.saveFailed'));
      if (onScreen.current) setError(message);
      else toast.error(message);
      if (listIsOutOfDate(cause)) onOutOfDate();
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // The page around the form has forms of its own.
    event.stopPropagation();
    if (trimmed !== '') void save(taken);
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (!onCancel || event.key !== 'Escape') return;
        // One press closes the form, the next one the panel around it.
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="space-y-2 border-t border-gray-200 px-4 py-3 first:border-t-0 dark:border-gray-700"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {heading ?? t('savedFilters.saveCurrent')}
        </p>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="shrink-0 rounded text-sm font-medium text-blue-700 enabled:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-blue-300"
          >
            {t('cancel')}
          </button>
        )}
      </div>
      {scope}
      {changedFrom && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void save(changedFrom)}
          className="h-10 w-full"
        >
          <span className="min-w-0 truncate">{t('savedFilters.update', { name: changedFrom.name })}</span>
        </Button>
      )}
      <div className="flex items-start gap-2">
        <Input
          id={nameId}
          aria-label={t('savedFilters.name')}
          placeholder={t('savedFilters.name')}
          value={name}
          maxLength={SAVED_FILTER_NAME_MAX}
          error={error}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }}
        />
        <Button type="submit" size="sm" disabled={trimmed === ''} isLoading={busy} className="h-10 shrink-0">
          {t(taken ? 'savedFilters.replace' : changedFrom ? 'savedFilters.saveAsNew' : 'save')}
        </Button>
      </div>
    </form>
  );
}
