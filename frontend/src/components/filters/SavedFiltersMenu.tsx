'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { CheckIcon, ChevronDownIcon, PencilIcon } from '@heroicons/react/20/solid';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { MENU_ENTER_CLASS, MENU_ORIGIN_LEFT } from '@/components/ui/menu-motion';
import { useAnchoredList } from '@/hooks/useAnchoredList';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { getErrorMessage } from '@/lib/errors';
import {
  hasFilterValues,
  sameFilterValues,
  savedFiltersApi,
  SAVED_FILTER_NAME_MAX,
  type SavedFilter,
  type SavedFilterSurface,
  type SavedFilterValues,
} from '@/lib/saved-filters';

export interface SavedFiltersMenuProps {
  surface: SavedFilterSurface;
  /** The filters on now, as they would be saved. */
  current: SavedFilterValues;
  /** A saved filter in words: "Category: Groceries; Date: Last Month". */
  describe: (filters: SavedFilterValues) => string;
  /** Put a saved filter in force in place of whatever is on. */
  onApply: (filters: SavedFilterValues) => void;
  /**
   * Changes when something else replaced the filters (a link, Back). They are
   * then no longer an edit of the saved filter last put in force.
   */
  replacements?: number;
}

/** The server's list is no longer the one on screen: a name taken, a filter gone. */
const listIsOutOfDate = (cause: unknown) =>
  isAxiosError(cause) && (cause.response?.status === 404 || cause.response?.status === 409);

/** Whether the component is still on screen, for a request that outlives it. */
function useOnScreen(): RefObject<boolean> {
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  return onScreen;
}

const ROW_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500';

/**
 * The filters a person named on this page: one click brings a set back, and
 * the filters on now can be named from the same place. They are kept with the
 * account, so they are the same on every device.
 */
export function SavedFiltersMenu({
  anchorRef,
  ...props
}: SavedFiltersMenuProps & {
  /** What the menu hangs from: the Filters button and this one together. */
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  // The one last put in force, which "save" offers to replace until the
  // filters are cleared.
  const [appliedId, setAppliedId] = useState<string | null>(null);
  if (appliedId !== null && !hasFilterValues(props.current)) setAppliedId(null);
  const [seenReplacements, setSeenReplacements] = useState(props.replacements);
  if (props.replacements !== seenReplacements) {
    setSeenReplacements(props.replacements);
    setAppliedId(null);
    setOpen(false);
  }
  // Raised to read the list again, whichever opening of the menu is on screen.
  const [version, setVersion] = useState(0);
  const readAgain = useCallback(() => setVersion((n) => n + 1), []);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  const closeToTrigger = () => {
    close();
    triggerRef.current?.focus();
  };
  useClickOutside([triggerRef, menuRef], close, { enabled: open, onEscape: closeToTrigger });
  useAnchoredList(anchorRef, menuRef, open, { minWidth: 340, maxListHeight: 480 });
  useFocusTrap(menuRef, open);

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen((was) => !was)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('savedFilters.title')}
        title={t('savedFilters.title')}
        className="-ml-px h-11 shrink-0 gap-0.5 rounded-l-none px-2 focus-visible:z-10 sm:h-10"
      >
        <BookmarkIcon className="h-5 w-5 text-gray-500 dark:text-gray-400" aria-hidden="true" />
        <ChevronDownIcon className="h-4 w-4 text-gray-500 dark:text-gray-400" aria-hidden="true" />
      </Button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={t('savedFilters.title')}
            className={`fixed z-[100] flex flex-col overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-800 ${MENU_ENTER_CLASS} ${MENU_ORIGIN_LEFT}`}
          >
            <SavedFilterList
              {...props}
              appliedId={appliedId}
              onUsed={setAppliedId}
              onDone={closeToTrigger}
              version={version}
              onOutOfDate={readAgain}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

function SavedFilterList({
  surface,
  current,
  describe,
  onApply,
  appliedId,
  onUsed,
  onDone,
  version,
  onOutOfDate,
}: SavedFiltersMenuProps & {
  appliedId: string | null;
  onUsed: Dispatch<SetStateAction<string | null>>;
  onDone: () => void;
  version: number;
  onOutOfDate: () => void;
}) {
  const t = useTranslations('common');
  const [saved, setSaved] = useState<SavedFilter[] | 'failed' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The row whose editor just closed, so its pencil takes the keyboard back.
  const returnTo = useRef<string | null>(null);
  const onScreen = useOnScreen();
  // Changes that landed here, so a list asked for before one is not drawn over it.
  const changes = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const asked = changes.current;
    savedFiltersApi.getAll(surface).then(
      (rows) => {
        if (cancelled) return;
        if (changes.current === asked) setSaved(rows);
        else onOutOfDate();
      },
      () => {
        // A list already on screen stays: it was read, and it can still be used.
        if (!cancelled) setSaved((was) => (Array.isArray(was) ? was : 'failed'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [surface, version, onOutOfDate]);

  // The keyboard moves in with the list, onto the first thing to use.
  const loaded = saved !== null;
  useEffect(() => {
    (bodyRef.current?.querySelector<HTMLElement>('button, input') ?? bodyRef.current)?.focus({
      preventScroll: true,
    });
  }, [loaded]);

  if (saved === null || saved === 'failed') {
    return (
      <div ref={bodyRef} tabIndex={-1} className="p-4 text-sm text-gray-600 outline-none dark:text-gray-300">
        {saved === null ? (
          t('loading')
        ) : (
          <div role="alert" className="space-y-3">
            <p>{t('savedFilters.loadFailed')}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSaved(null);
                onOutOfDate();
              }}
            >
              {t('errorPage.tryAgain')}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const byName = (rows: SavedFilter[]) =>
    [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  // Two rows can be waiting on the server at once, so a reply changes its own
  // row in the list as it is then, and closes its own editor only.
  const replaceRow = (id: string, row?: SavedFilter) => {
    changes.current += 1;
    setSaved((was) => {
      if (!Array.isArray(was)) return was;
      const others = was.filter((other) => other.id !== id);
      return row ? byName([...others, row]) : others;
    });
    setEditingId((open) => (open === id ? null : open));
    if (!onScreen.current) onOutOfDate();
  };
  const isOn = (row: SavedFilter) => sameFilterValues(row.filters, current);
  const canSave = hasFilterValues(current) && !saved.some(isOn);

  return (
    <div ref={bodyRef} tabIndex={-1} className="outline-none">
      {saved.length === 0 ? (
        <p className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
          {t(canSave ? 'savedFilters.empty' : 'savedFilters.emptyHint')}
        </p>
      ) : (
        <ul className="py-1">
          {saved.map((row) =>
            row.id === editingId ? (
              <EditSavedFilter
                key={row.id}
                row={row}
                onRenamed={(next, stillOpen) => {
                  if (stillOpen) returnTo.current = row.id;
                  replaceRow(row.id, next);
                }}
                onDeleted={(stillOpen) => {
                  replaceRow(row.id);
                  onUsed((id) => (id === row.id ? null : id));
                  if (stillOpen) bodyRef.current?.focus({ preventScroll: true });
                }}
                onCancel={() => {
                  returnTo.current = row.id;
                  setEditingId(null);
                }}
                onOutOfDate={onOutOfDate}
              />
            ) : (
              <li key={row.id} className="flex items-stretch">
                <button
                  type="button"
                  aria-current={isOn(row) || undefined}
                  onClick={() => {
                    onApply(row.filters);
                    onUsed(row.id);
                    onDone();
                  }}
                  className={`flex min-h-12 min-w-0 flex-1 items-center gap-2 py-1.5 pl-4 text-left ${HOVER_ROW_ON_CARD} ${ROW_FOCUS}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                      {row.name}
                    </span>
                    <span
                      title={describe(row.filters)}
                      className="block truncate text-xs text-gray-600 dark:text-gray-300"
                    >
                      {describe(row.filters)}
                    </span>
                  </span>
                  {isOn(row) && (
                    <CheckIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  )}
                </button>
                <button
                  ref={(pencil) => {
                    if (!pencil || returnTo.current !== row.id) return;
                    returnTo.current = null;
                    pencil.focus({ preventScroll: true });
                  }}
                  type="button"
                  onClick={() => setEditingId(row.id)}
                  aria-label={t('savedFilters.change', { name: row.name })}
                  title={t('savedFilters.change', { name: row.name })}
                  className={`flex w-11 shrink-0 items-center justify-center text-gray-500 dark:text-gray-400 ${HOVER_ROW_ON_CARD} ${ROW_FOCUS}`}
                >
                  <PencilIcon className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {canSave && (
        <SaveCurrentFilters
          surface={surface}
          current={current}
          saved={saved}
          initialName={saved.find((row) => row.id === appliedId)?.name ?? ''}
          onSaved={(row, stillOpen) => {
            // Saved after the menu was closed: the one opened since stays as
            // it is, and only learns of the new filter.
            if (!stillOpen) {
              onOutOfDate();
              return;
            }
            onUsed(row.id);
            onDone();
          }}
          onOutOfDate={onOutOfDate}
        />
      )}
    </div>
  );
}

/** Name the filters on now. A name already taken replaces that one's filters. */
function SaveCurrentFilters({
  surface,
  current,
  saved,
  initialName,
  onSaved,
  onOutOfDate,
}: {
  surface: SavedFilterSurface;
  current: SavedFilterValues;
  saved: readonly SavedFilter[];
  initialName: string;
  /** `stillOpen` is whether this form is still the one on screen. */
  onSaved: (row: SavedFilter, stillOpen: boolean) => void;
  onOutOfDate: () => void;
}) {
  const t = useTranslations('common');
  const onScreen = useOnScreen();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const taken = saved.find((row) => row.name.toLowerCase() === trimmed.toLowerCase());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The page around the menu has forms of its own.
    event.stopPropagation();
    if (trimmed === '' || busy) return;
    setBusy(true);
    try {
      const row = taken
        ? await savedFiltersApi.update(taken.id, { filters: current })
        : await savedFiltersApi.create({ surface, name: trimmed, filters: current });
      toast.success(t(taken ? 'savedFilters.replaced' : 'savedFilters.saved', { name: row.name }));
      onSaved(row, onScreen.current);
    } catch (cause) {
      const message = getErrorMessage(cause, t('savedFilters.saveFailed'));
      if (onScreen.current) setError(message);
      else toast.error(message);
      if (listIsOutOfDate(cause)) onOutOfDate();
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-2 border-t border-gray-200 px-4 py-3 first:border-t-0 dark:border-gray-700"
    >
      <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
        {t('savedFilters.saveCurrent')}
      </p>
      <div className="flex items-start gap-2">
        <Input
          id="saved-filter-name"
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
          {t(taken ? 'savedFilters.replace' : 'save')}
        </Button>
      </div>
    </form>
  );
}

function EditSavedFilter({
  row,
  onRenamed,
  onDeleted,
  onCancel,
  onOutOfDate,
}: {
  row: SavedFilter;
  /** `stillOpen` is whether this editor is still the one on screen. */
  onRenamed: (row: SavedFilter, stillOpen: boolean) => void;
  onDeleted: (stillOpen: boolean) => void;
  onCancel: () => void;
  onOutOfDate: () => void;
}) {
  const t = useTranslations('common');
  const onScreen = useOnScreen();
  const [name, setName] = useState(row.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);
  const trimmed = name.trim();

  const attempt = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (cause) {
      const message = getErrorMessage(cause, fallback);
      const gone = isAxiosError(cause) && cause.response?.status === 404;
      // A filter deleted elsewhere takes this editor with it when the list is
      // read again, so the reason cannot stand inside it.
      if (gone || !onScreen.current) toast.error(message);
      else setError(message);
      if (listIsOutOfDate(cause)) onOutOfDate();
      setBusy(false);
    }
  };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (trimmed === '') return;
    if (trimmed === row.name) {
      onCancel();
      return;
    }
    void attempt(
      async () => {
        const renamed = await savedFiltersApi.update(row.id, { name: trimmed });
        onRenamed(renamed, onScreen.current);
      },
      t('savedFilters.saveFailed'),
    );
  };
  const remove = () =>
    void attempt(async () => {
      await savedFiltersApi.delete(row.id);
      toast.success(t('savedFilters.deleted', { name: row.name }));
      onDeleted(onScreen.current);
    }, t('savedFilters.deleteFailed'));

  return (
    <li className="bg-gray-50 px-4 py-3 dark:bg-gray-700/30">
      <form onSubmit={rename} className="space-y-2">
        <Input
          ref={inputRef}
          id={`saved-filter-${row.id}`}
          aria-label={t('savedFilters.name')}
          value={name}
          maxLength={SAVED_FILTER_NAME_MAX}
          error={error}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={trimmed === '' || busy}>
            {t('savedFilters.rename')}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button type="button" variant="danger" size="sm" disabled={busy} onClick={remove} className="ml-auto">
            {t('delete')}
          </Button>
        </div>
      </form>
    </li>
  );
}
