'use client';

import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { CheckIcon, ChevronDownIcon, PencilIcon } from '@heroicons/react/20/solid';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { BookmarkIcon as BookmarkOnIcon } from '@heroicons/react/24/solid';
import { Button } from '@/components/ui/Button';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { MENU_ENTER_CLASS, MENU_ORIGIN_LEFT } from '@/components/ui/menu-motion';
import { useAnchoredList } from '@/hooks/useAnchoredList';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { getErrorMessage } from '@/lib/errors';
import {
  hasFilterValues,
  savedFiltersApi,
  SAVED_FILTER_NAME_MAX,
  type SavedFilter,
} from '@/lib/saved-filters';
import { SaveCurrentFilters, listIsOutOfDate, useOnScreen } from './SaveCurrentFilters';
import type { SavedFilters } from './useSavedFilters';

const ROW_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500';

/**
 * The filters a person named on this page: one click brings a set back, and
 * the filters on now can be named from the same place. They are kept with the
 * account, so they are the same on every device.
 */
export function SavedFiltersMenu({
  saved,
  anchorRef,
}: {
  saved: SavedFilters;
  /** What the menu hangs from: the Filters button and this one together. */
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [seenReplacements, setSeenReplacements] = useState(saved.replacements);
  if (saved.replacements !== seenReplacements) {
    setSeenReplacements(saved.replacements);
    setOpen(false);
  }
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

  const { named } = saved;
  const says = named && (named.changed ? t('savedFilters.changed', { name: named.name }) : named.name);
  const label = says ? t('filters.labelled', { label: t('savedFilters.title'), value: says }) : t('savedFilters.title');
  const Icon = named ? BookmarkOnIcon : BookmarkIcon;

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
        aria-label={label}
        title={label}
        className="-ml-px h-11 shrink-0 gap-0.5 rounded-l-none px-2 focus-visible:z-10 sm:h-10 sm:gap-1.5 sm:px-3"
      >
        <Icon
          className={`h-5 w-5 shrink-0 ${named ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}
          aria-hidden="true"
        />
        {/* A phone's bar has room for the icon only, filled while one is on. */}
        <span className="hidden max-w-48 truncate sm:inline">{says ?? t('savedFilters.button')}</span>
        <ChevronDownIcon className="hidden h-4 w-4 text-gray-500 sm:block dark:text-gray-400" aria-hidden="true" />
      </Button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={t('savedFilters.title')}
            className={`fixed z-[100] flex flex-col overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-800 ${MENU_ENTER_CLASS} ${MENU_ORIGIN_LEFT}`}
          >
            <SavedFilterList saved={saved} onDone={closeToTrigger} />
          </div>,
          document.body,
        )}
    </>
  );
}

function SavedFilterList({
  saved: { surface, current, isOn: areOn, describe, onApply, appliedId, onUsed, version, readAgain, onChanged },
  onDone,
}: {
  saved: SavedFilters;
  onDone: () => void;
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
        else readAgain();
      },
      () => {
        // A list already on screen stays: it was read, and it can still be used.
        if (!cancelled) setSaved((was) => (Array.isArray(was) ? was : 'failed'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [surface, version, readAgain]);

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
                readAgain();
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
    if (!onScreen.current) readAgain();
    onChanged();
  };
  const isOn = (row: SavedFilter) => areOn(row.filters);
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
                onOutOfDate={readAgain}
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
          changedFrom={saved.find((row) => row.id === appliedId)}
          onSaved={(row, stillOpen) => {
            onChanged();
            // Saved after the menu was closed: the one opened since stays as
            // it is, and only learns of the new filter.
            if (!stillOpen) {
              readAgain();
              return;
            }
            onUsed(row.id);
            onDone();
          }}
          onOutOfDate={readAgain}
        />
      )}
    </div>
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
  const [asking, setAsking] = useState(false);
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
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => setAsking(true)}
            className="ml-auto"
          >
            {t('delete')}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        isOpen={asking}
        overMenu
        title={t('savedFilters.deleteTitle')}
        message={t('savedFilters.deleteMessage', { name: row.name })}
        confirmLabel={t('delete')}
        onConfirm={() => {
          setAsking(false);
          remove();
        }}
        onCancel={() => setAsking(false)}
      />
    </li>
  );
}
