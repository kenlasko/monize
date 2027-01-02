'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { bankSyncApi } from '@/lib/bank-sync';
import type { MatchableRow } from '@/lib/bank-sync-hand-picks';
import { previewAmount } from '@/lib/bank-sync-preview';
import { getErrorMessage } from '@/lib/errors';
import { gainLossColor } from '@/lib/format';
import type { BankSyncHandPickAction, BankSyncRegisterEntry } from '@/types/bank-sync';
import { HandPickConsequences } from './HandPickConsequences';

/**
 * "Find a Match" (docs/specs/import-duplicate-review.md section 4a): the
 * transactions of the account one bank row can be matched to by hand. The
 * server filters, orders (closest amount, then closest date) and pages them by
 * the rule the confirmation checks, so nothing is filtered or sorted here.
 *
 * It opens on the days around the bank's date; a search reads every date.
 * **Nothing is written here**: the decision goes back to the review, and
 * closing without one leaves the review as it was.
 */
export function BankSyncFindMatchDialog({
  bankAccountId,
  row,
  payeeText,
  currencyCode,
  excludeTransactionIds,
  onPick,
  onClose,
}: {
  bankAccountId: string;
  row: MatchableRow;
  payeeText: string;
  currencyCode: string;
  /** Transactions already chosen for another row of the review. */
  excludeTransactionIds: readonly string[];
  onPick: (entry: BankSyncRegisterEntry, action: BankSyncHandPickAction) => void;
  onClose: () => void;
}) {
  const t = useTranslations('settings.bankSync.preview.match');
  const tPreview = useTranslations('settings.bankSync.preview');
  const tEntry = useTranslations('import.preview.duplicate');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const groupId = useId();
  const [draft, setDraft] = useState('');
  const search = useDebouncedValue(draft.trim(), 300);
  // The pages walked so far, the last one shown: the server names each next
  // offset, so going back returns to one it gave.
  const [offsets, setOffsets] = useState([0]);
  const offset = offsets[offsets.length - 1];
  const [selected, setSelected] = useState<{ pageKey: string; id: string } | null>(null);

  // Another page, or another try, takes the pressed button off the screen. Focus
  // goes to the list instead of falling out of the dialog.
  const listRef = useRef<HTMLDivElement>(null);
  const loadAnother = (load: () => void) => {
    listRef.current?.focus();
    load();
  };

  const pageKey = JSON.stringify({ bankAccountId, row: row.key, search, offset });
  const entries = useReportData(
    () =>
      bankSyncApi.listRegisterEntries(bankAccountId, {
        date: row.date,
        amount: Number(row.amount),
        ...(search ? { search } : {}),
        ...(offset > 0 ? { offset } : {}),
        ...(excludeTransactionIds.length > 0 ? { excludeTransactionIds: [...excludeTransactionIds] } : {}),
      }),
    [pageKey],
    { requestKey: pageKey },
  );
  const page =
    entries.dataKey === pageKey && !entries.isLoading && !entries.error && search === draft.trim()
      ? entries.data
      : null;
  // A choice belongs to the page it was made on: one not on screen picks nothing.
  const entry =
    page !== null && selected?.pageKey === pageKey
      ? (page.items.find(({ id }) => id === selected.id) ?? null)
      : null;

  const money = (value: string) => {
    const amount = previewAmount(value);
    return amount === null
      ? { text: tPreview('amountUnknown'), className: '' }
      : { text: formatCurrency(amount, currencyCode), className: gainLossColor(amount) };
  };
  const kindOf = (each: BankSyncRegisterEntry) =>
    each.isTransfer
      ? each.transferAccountName
        ? tEntry('transferWith', { account: each.transferAccountName })
        : tEntry('transfer')
      : each.isSplit
        ? tEntry('split')
        : each.categoryName;
  const bankAmount = money(row.amount);

  let list;
  if (entries.error && !entries.isLoading) {
    list = (
      <div className="space-y-3 py-4">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {getErrorMessage(entries.error, t('loadFailed'))}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => loadAnother(entries.reload)}>
          {t('tryAgain')}
        </Button>
      </div>
    );
  } else if (page === null) {
    list = <LoadingSpinner />;
  } else if (page.items.length === 0) {
    list = (
      <EmptyState
        className="py-4"
        title={
          page.window
            ? t('empty', { from: formatDate(page.window.dateFrom), to: formatDate(page.window.dateTo) })
            : t('emptySearch')
        }
        description={page.window ? t('emptyHelp') : undefined}
      />
    );
  } else {
    list = (
      <>
        <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
          {page.window
            ? t('window', { from: formatDate(page.window.dateFrom), to: formatDate(page.window.dateTo) })
            : t('everyDate')}
        </p>
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {page.items.map((each) => {
            const amount = money(each.amount);
            const details = [kindOf(each), tEntry(`statuses.${each.status}`), each.description].filter(Boolean);
            const checked = entry?.id === each.id;
            return (
              <li key={each.id} className={checked ? 'bg-blue-50 dark:bg-blue-950/30' : undefined}>
                <label className="flex cursor-pointer items-start gap-3 p-3">
                  <input
                    type="radio"
                    name={groupId}
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500"
                    checked={checked}
                    onChange={() => setSelected({ pageKey, id: each.id })}
                  />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex items-baseline justify-between gap-3">
                      <span
                        className="min-w-0 truncate font-medium text-gray-900 dark:text-gray-100"
                        title={each.payeeName ?? undefined}
                      >
                        {each.payeeName ?? tPreview('noPayee')}
                      </span>
                      <span className={`shrink-0 whitespace-nowrap tabular-nums ${amount.className}`}>
                        {amount.text}
                      </span>
                    </span>
                    <span className="flex gap-3 text-xs text-gray-500 dark:text-gray-400">
                      <span className="shrink-0 whitespace-nowrap">{formatDate(each.transactionDate)}</span>
                      <span className="min-w-0 truncate" title={details.join(' · ')}>
                        {details.join(' · ')}
                      </span>
                    </span>
                  </span>
                </label>
                {checked && (
                  <div role="status" className="px-3 pb-3 pl-10">
                    <HandPickConsequences
                      entry={each}
                      bankDate={row.date}
                      bankAmount={row.amount}
                      currencyCode={currencyCode}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  return (
    <Modal
      isOpen
      pushHistory
      title={t('title')}
      description={t('description')}
      padding="md"
      maxWidth="2xl"
      fixedHeight
      fullScreenOnPhone
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!entry?.actions.includes('keep')}
            onClick={() => entry && onPick(entry, 'keep')}
          >
            {t('keep')}
          </Button>
          <Button
            type="button"
            disabled={!entry?.actions.includes('merge')}
            onClick={() => entry && onPick(entry, 'merge')}
          >
            {t('merge')}
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <dl className="shrink-0 text-sm">
          <dt className="text-xs text-gray-500 dark:text-gray-400">{t('bankRow')}</dt>
          <dd className="flex items-baseline justify-between gap-3 text-gray-900 dark:text-gray-100">
            <span className="flex min-w-0 gap-3">
              <span className="shrink-0 whitespace-nowrap">{formatDate(row.date)}</span>
              <span className="min-w-0 truncate" title={payeeText}>
                {payeeText}
              </span>
            </span>
            <span className={`shrink-0 whitespace-nowrap font-medium tabular-nums ${bankAmount.className}`}>
              {bankAmount.text}
            </span>
          </dd>
        </dl>
        <Input
          type="search"
          aria-label={t('search')}
          placeholder={t('search')}
          value={draft}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.target.value);
            setOffsets([0]);
          }}
        />
        <div
          ref={listRef}
          role="region"
          aria-label={t('listLabel')}
          tabIndex={-1}
          className="scrollbar-slim min-h-40 flex-1 overflow-y-auto outline-none"
        >
          {list}
        </div>
        {page && (offset > 0 || page.nextOffset !== null) && (
          <div className="flex shrink-0 flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => loadAnother(() => setOffsets(offsets.slice(0, -1)))}
            >
              {t('previousPage')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page.nextOffset === null}
              onClick={() => {
                const { nextOffset } = page;
                if (nextOffset !== null) loadAnother(() => setOffsets([...offsets, nextOffset]));
              }}
            >
              {t('nextPage')}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
