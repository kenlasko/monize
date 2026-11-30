'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { WarrantyStatusBadge } from '@/components/warranties/WarrantyStatusBadge';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { warrantiesApi } from '@/lib/warranties';
import type { Warranty } from '@/types/warranty';

const logger = createLogger('TransactionLinkWarrantyDialog');

/** One bounded page; a longer list is narrowed with the search box, not paged. */
export const LINK_WARRANTY_PAGE_SIZE = 50;
/** How long the typed search rests before it becomes a request. */
export const LINK_WARRANTY_SEARCH_DEBOUNCE_MS = 300;

/** What one request asked for, and what it answered: `rows === null` is a request that failed. */
interface Answer {
  key: string;
  rows: Warranty[] | null;
  hasMore: boolean;
}

interface TransactionLinkWarrantyDialogProps {
  transactionId: string;
  onClose: () => void;
  /** The link is saved; the Warranties line reads its list again. */
  onLinked: (updated: Warranty) => void;
}

/**
 * "Link Existing" on a transaction's Warranties line: the reader's current
 * warranties by name, narrowed by a search as the reader types, each with a
 * Link button that sets the warranty's `transactionId` to this transaction
 * (issue #2595). A warranty links to one purchase (design decision 4), so one
 * already linked to another purchase says so, and linking it moves it here
 * after a confirmation, since the other purchase loses it. A warranty already
 * on this transaction is not offered again.
 *
 * The list belongs to the request that produced it (`Answer.key`), and a
 * failed read is an error, never "no warranties".
 */
export function TransactionLinkWarrantyDialog({ transactionId, onClose, onLinked }: TransactionLinkWarrantyDialogProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();

  const [draft, setDraft] = useState('');
  const search = useDebouncedValue(draft.trim(), LINK_WARRANTY_SEARCH_DEBOUNCE_MS);
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Bumped by the retry button; each value is one request.
  const [attempt, setAttempt] = useState(0);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  // A warranty on another purchase, waiting for the reader to confirm the move.
  const [confirmMove, setConfirmMove] = useState<Warranty | null>(null);

  const key = `${search}|${attempt}`;

  useEffect(() => {
    let cancelled = false;
    warrantiesApi
      .list({
        archived: false,
        sort: 'name',
        sortDir: 'asc',
        limit: LINK_WARRANTY_PAGE_SIZE,
        ...(search !== '' ? { q: search } : {}),
      })
      .then((page) => {
        if (!cancelled) setAnswer({ key, rows: page.data, hasMore: page.pagination.hasMore });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setAnswer({ key, rows: null, hasMore: false });
      });
    return () => {
      cancelled = true;
    };
  }, [search, key]);

  const current = answer !== null && answer.key === key ? answer : null;
  const linkable = useMemo(
    () => (current?.rows ?? []).filter((warranty) => warranty.transactionId !== transactionId),
    [current, transactionId],
  );

  const link = async (warrantyId: string) => {
    if (linkingId !== null) return;
    setLinkingId(warrantyId);
    setLinkError(null);
    try {
      const updated = await warrantiesApi.update(warrantyId, { transactionId });
      onLinked(updated);
    } catch (error) {
      setLinkError(getErrorMessage(error, t('form.warranties.link.failed')));
      setLinkingId(null);
    }
  };

  const choose = (warranty: Warranty) => {
    if (warranty.transactionId !== undefined) {
      setConfirmMove(warranty);
      return;
    }
    void link(warranty.id);
  };

  let list;
  if (current === null) {
    list = <LoadingSpinner text={t('form.warranties.loading')} />;
  } else if (current.rows === null) {
    list = (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-red-600 dark:text-red-400">{t('form.warranties.link.loadFailed')}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          {t('form.warranties.link.retry')}
        </Button>
      </div>
    );
  } else if (linkable.length === 0) {
    // A full page whose rows were all left out is not "none": tell the reader to search.
    let empty = search === '' ? t('form.warranties.link.empty') : t('form.warranties.link.emptySearch');
    if (current.hasMore) empty = t('form.warranties.link.hasMore', { count: LINK_WARRANTY_PAGE_SIZE });
    list = <p className="text-sm text-gray-500 dark:text-gray-400">{empty}</p>;
  } else {
    list = (
      <>
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {linkable.map((warranty) => (
            <li key={warranty.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-0.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-words font-medium text-gray-900 dark:text-gray-100">{warranty.name}</span>
                  <WarrantyStatusBadge warranty={warranty} />
                </div>
                <div className="break-words text-gray-500 dark:text-gray-400">
                  {warranty.vendorName !== null
                    ? t('form.warranties.link.boughtFrom', {
                        date: formatDate(warranty.purchaseDate),
                        vendor: warranty.vendorName,
                      })
                    : t('form.warranties.link.bought', { date: formatDate(warranty.purchaseDate) })}
                </div>
                {warranty.transactionId !== undefined && (
                  <div className="text-xs text-amber-700 dark:text-amber-400">
                    {t('form.warranties.link.linkedElsewhere')}
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={linkingId === warranty.id}
                disabled={linkingId !== null}
                aria-label={t('form.warranties.link.linkRow', { name: warranty.name })}
                onClick={() => choose(warranty)}
              >
                {t('form.warranties.link.linkButton')}
              </Button>
            </li>
          ))}
        </ul>
        {current.hasMore && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('form.warranties.link.hasMore', { count: LINK_WARRANTY_PAGE_SIZE })}
          </p>
        )}
      </>
    );
  }

  return (
    <Modal
      isOpen
      title={t('form.warranties.link.title')}
      description={t('form.warranties.link.help')}
      padding="none"
      className="p-6"
      maxWidth="lg"
      onClose={linkingId !== null ? undefined : onClose}
    >
      <div className="space-y-4">
        <Input
          id="transaction-link-warranty-search"
          type="search"
          aria-label={t('form.warranties.link.searchPlaceholder')}
          value={draft}
          maxLength={200}
          autoComplete="off"
          placeholder={t('form.warranties.link.searchPlaceholder')}
          onChange={(e) => setDraft(e.target.value)}
        />
        {linkError !== null && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {linkError}
          </p>
        )}
        {list}
        <div className="flex justify-end pt-4">
          <Button type="button" variant="outline" disabled={linkingId !== null} onClick={onClose}>
            {tc('cancel')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        isOpen={confirmMove !== null}
        title={t('form.warranties.link.moveTitle')}
        message={t('form.warranties.link.moveMessage', { name: confirmMove?.name ?? '' })}
        confirmLabel={t('form.warranties.link.moveConfirm')}
        variant="warning"
        onConfirm={() => {
          const moving = confirmMove;
          setConfirmMove(null);
          if (moving !== null) void link(moving.id);
        }}
        onCancel={() => setConfirmMove(null)}
      />
    </Modal>
  );
}
