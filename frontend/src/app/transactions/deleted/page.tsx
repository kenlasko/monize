'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { ExclamationTriangleIcon, TrashIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { DeletedTransactionsTable } from '@/components/transactions/DeletedTransactionsTable';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateInput } from '@/components/ui/DateInput';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListBottomPager } from '@/components/ui/ListBottomPager';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { Input } from '@/components/ui/Input';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { accountsApi } from '@/lib/accounts';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { PAGE_SIZE } from '@/lib/constants';
import { createLogger } from '@/lib/logger';
import { transactionsApi } from '@/lib/transactions';
import type { Account } from '@/types/account';
import type { PaginatedDeletedTransactions } from '@/types/transaction';

const logger = createLogger('DeletedTransactions');

type Outcome =
  | { key: string; data: PaginatedDeletedTransactions }
  | { key: string; error: 'forbidden' | 'failed' };

export default function DeletedTransactionsPage() {
  return (
    <ProtectedRoute>
      <DeletedTransactionsContent />
    </ProtectedRoute>
  );
}

function DeletedTransactionsContent() {
  const t = useTranslations('transactions');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [includeSuperseded, setIncludeSuperseded] = useState(false);
  const [page, setPage] = useState(1);
  // Bumped by undo/redo and "Try Again" so the same query is asked again.
  const [reloadToken, setReloadToken] = useState(0);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const accountOptionLabel = useAccountOptionLabel();
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  // The debounced search is what is sent, so it is what returns to page 1:
  // resetting on each keystroke sent the old search on page 1 first.
  const [prevSearch, setPrevSearch] = useState(debouncedSearch);
  if (prevSearch !== debouncedSearch) {
    setPrevSearch(debouncedSearch);
    setPage(1);
  }

  const query = useMemo(
    () => ({
      page,
      limit: PAGE_SIZE,
      accountId: accountId || undefined,
      from: from || undefined,
      to: to || undefined,
      search: debouncedSearch || undefined,
      includeSuperseded: includeSuperseded || undefined,
    }),
    [page, accountId, from, to, debouncedSearch, includeSuperseded],
  );
  const requestKey = `${JSON.stringify(query)}|${reloadToken}`;

  useEffect(() => {
    let cancelled = false;
    accountsApi
      .getAll(true)
      .then((all) => {
        if (!cancelled) setAccounts(all.filter((a) => !a.isJoint));
      })
      // The filter is optional and "All accounts" still works, but a failed
      // lookup is said to be one, not drawn as an account-less user.
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setAccountsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The answer carries the key that produced it, so a slow older answer never
  // lands over a newer query.
  // A range that ends before it starts has no rows; ask nothing and say so.
  const rangeInvalid = !!from && !!to && from > to;

  useEffect(() => {
    if (rangeInvalid) return;
    let cancelled = false;
    transactionsApi
      .getDeleted(query)
      .then((data) => {
        if (!cancelled) setOutcome({ key: requestKey, data });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setOutcome({ key: requestKey, error: error?.response?.status === 403 ? 'forbidden' : 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [query, requestKey, rangeInvalid]);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);
  useOnUndoRedo(reload);
  useOnAiAction(reload);

  // A changed filter starts again from the first page.
  const change = <T,>(set: (v: T) => void) => (value: T) => {
    set(value);
    setPage(1);
  };

  const current = outcome?.key === requestKey ? outcome : null;
  // The last good answer stays drawn (dimmed) while the next one loads, so the
  // pager does not unmount; it is replaced only by a new answer or an error.
  const lastData = !rangeInvalid && outcome && 'data' in outcome ? outcome.data : null;
  const isFetching = !rangeInvalid && !current;
  const filtered = !!(debouncedSearch || accountId || from || to);

  const accountOptions = [
    { value: '', label: t('deleted.filters.allAccounts') },
    ...buildAccountDropdownOptions(accounts, () => true, accountOptionLabel),
  ];

  let body;
  if (rangeInvalid) {
    body = <EmptyState icon={<TrashIcon />} title={t('deleted.filteredEmptyTitle')} />;
  } else if (current && 'error' in current) {
    body = (
      <div role="alert">
        <EmptyState
          icon={<ExclamationTriangleIcon />}
          title={t(current.error === 'forbidden' ? 'deleted.forbiddenTitle' : 'deleted.loadFailedTitle')}
          description={t(current.error === 'forbidden' ? 'deleted.forbiddenBody' : 'deleted.loadFailedBody')}
          action={current.error === 'failed' ? <Button onClick={reload}>{t('deleted.tryAgain')}</Button> : undefined}
        />
      </div>
    );
  } else if (!lastData || (isFetching && lastData.data.length === 0)) {
    // An empty answer's wording belongs to the filters that produced it, not
    // to the ones now on screen, so it waits for the new answer.
    body = <LoadingSpinner text={t('deleted.loading')} />;
  } else if (lastData.data.length === 0) {
    body = filtered ? (
      <EmptyState icon={<TrashIcon />} title={t('deleted.filteredEmptyTitle')} description={t('deleted.filteredEmptyBody')} />
    ) : (
      <EmptyState icon={<TrashIcon />} title={t('deleted.emptyTitle')} description={t('deleted.emptyBody')} help="deletedTransactions" />
    );
  } else {
    body = (
      <div className={isFetching ? 'overflow-x-auto opacity-60' : 'overflow-x-auto'}>
        <DeletedTransactionsTable rows={lastData.data} />
      </div>
    );
  }

  const failed = !!current && 'error' in current;
  const total = !failed && lastData ? lastData.pagination.total : 0;
  const totalPages = !failed && lastData ? lastData.pagination.totalPages : 0;

  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <PageHeader title={t('deleted.title')} subtitle={t('deleted.subtitle')} help="deletedTransactions" />

        <div className="mb-6 flex flex-wrap items-end gap-4" {...tourAnchor(TOUR_ANCHORS.deletedTransactionsFilters)}>
          <div className="w-full lg:w-auto lg:flex-1 lg:max-w-md">
            <Input
              type="text"
              maxLength={100}
              placeholder={t('deleted.filters.searchPlaceholder')}
              aria-label={t('deleted.filters.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="w-full sm:w-56">
            <AccountSelect
              label={t('deleted.filters.account')}
              value={accountId}
              onChange={(e) => change(setAccountId)(e.target.value)}
              options={accountOptions}
            />
            {accountsFailed && (
              <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
                {t('deleted.accountsFailed')}
              </p>
            )}
          </div>
          <div className="w-full sm:w-44">
            <DateInput
              label={t('deleted.filters.from')}
              value={from}
              onDateChange={change(setFrom)}
              onChange={(e) => change(setFrom)(e.target.value)}
            />
          </div>
          <div className="w-full sm:w-44">
            <DateInput
              label={t('deleted.filters.to')}
              value={to}
              onDateChange={change(setTo)}
              onChange={(e) => change(setTo)(e.target.value)}
            />
          </div>
          <label
            className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer"
            {...tourAnchor(TOUR_ANCHORS.deletedTransactionsReplaced)}
          >
            <ToggleSwitch
              checked={includeSuperseded}
              onChange={change(setIncludeSuperseded)}
              label={t('deleted.filters.showReplaced')}
            />
            <span>{t('deleted.filters.showReplaced')}</span>
          </label>
        </div>

        {rangeInvalid && (
          <p role="alert" className="-mt-4 mb-6 text-sm text-red-600 dark:text-red-400">
            {t('deleted.dateRangeHint')}
          </p>
        )}

        <div className={`${CARD_CLASS} overflow-hidden`} {...tourAnchor(TOUR_ANCHORS.deletedTransactionsResults)}><div aria-busy={isFetching}>{body}</div></div>

        <ListBottomPager
          currentPage={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          itemName={t('deleted.itemName')}
          totalLabel={t('deleted.count', { count: total })}
        />
      </main>
    </PageLayout>
  );
}
