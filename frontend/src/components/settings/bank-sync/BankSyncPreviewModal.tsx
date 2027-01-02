'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { useTranslations } from 'next-intl';
import { ImportPreviewRuleTestProvider } from '@/components/import-preview/ImportPreviewRuleTestProvider';
import { useDateFormat } from '@/hooks/useDateFormat';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useDuplicateChoices } from '@/hooks/useDuplicateChoices';
import { useImportPreviewSelection } from '@/hooks/useImportPreviewSelection';
import { bankSyncApi } from '@/lib/bank-sync';
import { isUnknownSyncOutcome } from '@/lib/bank-sync-outcome';
import {
  duplicatePairsOf,
  duplicateRowsOf,
  initialPreviewFilter,
  keysWithSamePair,
  previewBalances,
  selectableKeys,
  undecidedRows,
  type PreviewFilter,
} from '@/lib/bank-sync-preview';
import { bankDuplicateLists } from '@/lib/import-duplicates';
import { getErrorMessage } from '@/lib/errors';
import type { BankSyncPreview, BankSyncResult } from '@/types/bank-sync';
import { BankSyncPreviewList } from './BankSyncPreviewList';

interface BankSyncPreviewModalProps {
  isOpen: boolean;
  /**
   * `preview`: an account whose first import is not confirmed, every row listed.
   * `review`: an account that syncs, only the rows that need a decision listed.
   */
  mode: 'preview' | 'review';
  bankAccountId: string;
  /** The Monize account the rows would go into, by name. */
  accountName: string;
  onClose: () => void;
  /** The sync that confirmed the preview finished; the modal has closed its own business. */
  onImported: (result: BankSyncResult) => void;
  /** The confirmation's result could not be learned (a timeout, a 5xx); the server may have written. */
  onOutcomeUnknown: () => void;
}

/** One read of the preview: settled, with its answer or with the error that stopped it. */
type Loaded =
  | { state: 'loading' }
  | { state: 'failed'; error: unknown }
  | { state: 'ready'; preview: BankSyncPreview };

/**
 * What a sync of one bank account would do, row by row, before it does it
 * (docs/specs/bank-sync.md sections 7a and 7b).
 *
 * **Nothing is written to open it**, and what the button writes is exactly
 * what the list shows: the import carries the preview's `planFingerprint`, and
 * the server refuses it (409) when the bank's answer changed in between. The
 * modal then says so and reads the preview again, so the person confirms what
 * the bank says now, not what it said a minute ago.
 *
 * **The person chooses the rows.** Every new row starts checked. An unchecked
 * row is skipped for now (written nowhere, shown again next time) or added to
 * the exceptions (never imported until taken back out). The import sends the
 * fingerprint of the whole plan together with both lists of keys, and the
 * server refuses a key that is not a new row of that plan.
 *
 * **A possible duplicate waits for a decision**
 * (docs/specs/import-duplicate-review.md): it is left for later until the
 * person picks what to do with it beside the transaction it looks like, and the
 * fingerprint the import sends pins that transaction.
 *
 * **A review lists only what needs a decision.** The account syncs already, so
 * its other new rows are imported by the confirmation as any sync would, and the
 * modal says how many. What became of the rest of the download is in "Downloaded
 * transactions" (`BankSyncDownloadsModal`).
 *
 * **Choices are not thrown away without a question.** Once one differs from
 * what the preview opened with, every way of closing (the button, Escape, the
 * backdrop, Back) asks first. Saving there is the footer's own confirmation.
 * Nothing closes it while the import runs, and a newly read list takes the
 * question down, so Save never confirms rows the person has not seen.
 *
 * **A figure the bank did not give is unknown, not zero**: a missing bank
 * balance says so, and the difference is shown only when both balances are
 * known in one currency. An amount the bank sent unreadable reads "Unknown".
 */
export function BankSyncPreviewModal({
  isOpen,
  mode,
  bankAccountId,
  accountName,
  onClose,
  onImported,
  onOutcomeUnknown,
}: BankSyncPreviewModalProps) {
  const t = useTranslations('settings.bankSync.preview');
  const review = mode === 'review';
  const { formatDate, formatDateTime } = useDateFormat();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [filter, setFilter] = useState<PreviewFilter>('all');
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState(false);
  // The person's choices about the new rows, and the exceptions picked for removal.
  const selection = useImportPreviewSelection();
  const { prune } = selection;
  const duplicates = useDuplicateChoices();
  const { prune: pruneDuplicates } = duplicates;
  const [removeKeys, setRemoveKeys] = useState<ReadonlySet<string>>(new Set());
  const [askingToClose, setAskingToClose] = useState(false);
  // The read the modal is waiting for; an answer to an older one is dropped.
  const latestRequest = useRef(0);
  // The account the first read was started for. A read costs the bank a request
  // and takes the account's lease, so the effect below must not start a second
  // one when React runs it twice in development.
  const startedFor = useRef<string | null>(null);
  // The pairs of the last list shown, which the kept decisions were made on.
  const shownPairs = useRef<ReadonlyMap<string, string>>(new Map());

  const fetchPreview = useCallback(async (refresh = false) => {
    const request = ++latestRequest.current;
    try {
      const preview = await bankSyncApi.previewAccount(bankAccountId, { refresh });
      if (request !== latestRequest.current) return;
      // Every row of a review needs a decision, so it opens on all of them.
      setFilter(review ? 'all' : initialPreviewFilter(preview));
      // A choice about a row the bank still lists as new stands; one about a row
      // that is gone (or already imported) has nothing to apply to. A decision
      // about a possible duplicate stands only while it pairs with the same
      // transaction (INV-IMPORT-004).
      prune(selectableKeys(preview.rows));
      const pairs = duplicatePairsOf(preview.rows);
      pruneDuplicates(keysWithSamePair(shownPairs.current, pairs));
      shownPairs.current = pairs;
      setRemoveKeys(new Set());
      // A question asked over the old list must not confirm this one unseen.
      setAskingToClose(false);
      setLoaded({ state: 'ready', preview });
    } catch (error) {
      if (request !== latestRequest.current) return;
      setLoaded({ state: 'failed', error });
    }
  }, [bankAccountId, review, prune, pruneDuplicates]);

  const reload = useCallback(
    (refresh = false) => {
      setLoaded({ state: 'loading' });
      return fetchPreview(refresh);
    },
    [fetchPreview],
  );

  // The modal is mounted when it is opened, and this is the one read it starts.
  useEffect(() => {
    if (startedFor.current === bankAccountId) return;
    startedFor.current = bankAccountId;
    void fetchPreview();
  }, [bankAccountId, fetchPreview]);

  const ready = loaded.state === 'ready' ? loaded.preview : null;
  const listed = ready ? (review ? undecidedRows(ready.rows) : ready.rows) : [];
  const listedKeys = new Set(selectableKeys(listed));
  // New rows a review does not list. They need no decision and every sync imports
  // them; left out of the selection, they would wait for one from now on.
  const otherKeys = ready ? selectableKeys(ready.rows).filter((key) => !listedKeys.has(key)) : [];
  const chosen = ready ? selection.selectionFor([...listedKeys]) : null;
  const decided = ready ? bankDuplicateLists(duplicateRowsOf(listed), duplicates.choices) : null;
  const newCount = listedKeys.size;
  const duplicateCount = duplicateRowsOf(listed).length;
  // A replaced transaction's row is imported too.
  const importCount =
    otherKeys.length +
    (chosen?.importKeys.length ?? 0) +
    (decided?.importKeys.length ?? 0) +
    (decided?.replaceKeys.length ?? 0);
  const linkCount = (decided?.mergeKeys.length ?? 0) + (decided?.keepKeys.length ?? 0);
  // What confirming now would send; the balance shown is worked out from the same lists.
  const body =
    chosen && decided
      ? {
          importKeys: [...chosen.importKeys, ...otherKeys, ...decided.importKeys],
          excludeKeys: [...chosen.excludeKeys, ...decided.excludeKeys],
          mergeKeys: decided.mergeKeys,
          keepKeys: decided.keepKeys,
          replaceKeys: decided.replaceKeys,
        }
      : null;

  const handleImport = async () => {
    if (!ready || !body) return;
    setImporting(true);
    try {
      const result = await bankSyncApi.syncAccount(
        bankAccountId,
        ready.planFingerprint,
        body,
        ready.download?.fetchedAt,
      );
      onImported(result);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 409) {
        // Nothing was written. Read the bank again and show what it says now.
        toast.error(t(review ? 'review.planChanged' : 'planChanged'));
        // The import is over: closing during the read below asks like any other time.
        setImporting(false);
        await reload();
      } else if (isUnknownSyncOutcome(error)) {
        onOutcomeUnknown();
      } else {
        toast.error(getErrorMessage(error, t('importFailed')));
      }
    } finally {
      setImporting(false);
    }
  };

  const handleRemove = async () => {
    if (removeKeys.size === 0) return;
    setRemoving(true);
    try {
      const { removed } = await bankSyncApi.removeExceptions(bankAccountId, [...removeKeys]);
      toast.success(removed > 0 ? t('exceptions.removed', { count: removed }) : t('exceptions.removedNone'));
      // Done with, whether or not the read below answers.
      setRemoveKeys(new Set());
      // The rows are new again only once the bank has been read again.
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, t('exceptions.removeFailed')));
    } finally {
      setRemoving(false);
    }
  };

  const absent = ready?.waitingAbsent ?? { notListed: 0, later: 0 };
  const busy = importing || removing;
  // A row checked again is no choice, and neither is a duplicate that is left
  // for later: both are what the preview opens with. While there are no rows to
  // ask about (a second read is running or failed), the kept choices answer.
  const hasDuplicateDecision = decided
    ? [decided.importKeys, decided.excludeKeys, decided.mergeKeys, decided.keepKeys, decided.replaceKeys].some(
        (keys) => keys.length > 0,
      )
    : [...duplicates.choices.values()].some((choice) => choice !== 'later');
  const hasUnsavedChoices = selection.choices.size > 0 || removeKeys.size > 0 || hasDuplicateDecision;
  // The dialog stays while the import runs: a refused one leaves the choices here.
  const onBeforeClose = () => {
    if (importing) return false;
    if (!hasUnsavedChoices) return undefined;
    setAskingToClose(true);
    return false;
  };
  const requestClose = () => {
    if (onBeforeClose() !== false) onClose();
  };
  // Saving confirms the import, which takes no exception picked for removal.
  const saveDisabledReason =
    removeKeys.size > 0
      ? t('unsaved.removalPending')
      : loaded.state === 'failed'
        ? t('unsaved.readFailed')
        : ready === null || busy
          ? t('unsaved.notReady')
          : undefined;
  const importLabel = importing
    ? t('importing')
    : importCount === 0 && linkCount > 0
      ? t('applyDecisions')
      : (newCount > 0 || duplicateCount > 0) && importCount === 0
        ? t('importNothing')
        : t('import', { count: importCount });

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        onBeforeClose={onBeforeClose}
        title={t(review ? 'review.title' : 'title', { account: accountName })}
        description={t(review ? 'review.description' : 'description')}
        padding="md"
        maxWidth="6xl"
        fullScreenOnPhone
        fixedHeight
        pushHistory
        footer={
          <>
            {chosen && decided && (newCount > 0 || duplicateCount > 0) && (
              <div
                className="w-full space-y-0.5 text-sm text-gray-600 sm:mr-auto sm:w-auto dark:text-gray-300"
                aria-live="polite"
              >
                {newCount > 0 && (
                  <p>
                    {t('summary', {
                      import: chosen.importKeys.length,
                      skip: chosen.skipCount,
                      except: chosen.excludeKeys.length,
                    })}
                  </p>
                )}
                {duplicateCount > 0 && (
                  <p>
                    {t('duplicates.summary', {
                      later: decided.laterCount,
                      merge: decided.mergeKeys.length,
                      keep: decided.keepKeys.length,
                      replace: decided.replaceKeys.length,
                      import: decided.importKeys.length,
                      except: decided.excludeKeys.length,
                    })}
                  </p>
                )}
              </div>
            )}
            <Button type="button" variant="outline" onClick={requestClose} disabled={busy}>
              {t('close')}
            </Button>
            <Button type="button" onClick={handleImport} disabled={ready === null || busy}>
              {importLabel}
            </Button>
          </>
        }
      >
        {loaded.state === 'loading' && (
          <div className="flex items-center gap-2 py-8 text-sm text-gray-600 dark:text-gray-300">
            <LoadingSpinner />
            <span>{t('loading')}</span>
          </div>
        )}
        {loaded.state === 'failed' && (
          <div className="space-y-3 py-4">
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {getErrorMessage(loaded.error, t(review ? 'review.loadFailed' : 'loadFailed'))}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
              {t('retry')}
            </Button>
          </div>
        )}
        {ready && body && (
          <ImportPreviewRuleTestProvider scope={ready}>
            {ready.download && (
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <p role="status">
                  {t(ready.download.reused ? 'download.reused' : 'download.fresh', {
                    time: formatDateTime(ready.download.fetchedAt),
                  })}
                </p>
                {/* A download seconds old is not worth another of the day's requests. */}
                {ready.download.reused && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void reload(true)}
                    disabled={busy}
                  >
                    {t('download.again')}
                  </Button>
                )}
                {ready.download.coversFrom && (
                  <p className="w-full">
                    {t('download.coversFrom', { date: formatDate(ready.download.coversFrom) })}
                  </p>
                )}
              </div>
            )}
            {ready.history && (
              <p role="status" className="mb-3 text-sm">
                {t(ready.history.remaining ? 'historyBatchRemaining' : 'historyBatch', {
                  from: formatDate(ready.history.dateFrom),
                  to: formatDate(ready.history.dateTo),
                })}
              </p>
            )}
            {review && (otherKeys.length > 0 || absent.notListed > 0 || absent.later > 0) && (
              <div role="status" className="mb-3 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                {otherKeys.length > 0 && <p>{t('review.others', { count: otherKeys.length })}</p>}
                {absent.notListed > 0 && <p>{t('review.notListed', { count: absent.notListed })}</p>}
                {absent.later > 0 && <p>{t('review.later', { count: absent.later })}</p>}
              </div>
            )}
            <BankSyncPreviewList
              preview={ready}
              review={review}
              balances={previewBalances(ready, body)}
              filter={filter}
              onFilterChange={setFilter}
              selection={selection}
              duplicates={duplicates}
              removeKeys={removeKeys}
              onRemoveKeysChange={setRemoveKeys}
              onRemove={() => void handleRemove()}
              busy={busy}
              removing={removing}
            />
          </ImportPreviewRuleTestProvider>
        )}
      </Modal>
      {/* Beside the dialog, not inside it: a click in it must not reach this one. */}
      <UnsavedChangesDialog
        isOpen={askingToClose}
        saveDisabledReason={saveDisabledReason}
        onSave={() => {
          setAskingToClose(false);
          void handleImport();
        }}
        onDiscard={() => {
          setAskingToClose(false);
          onClose();
        }}
        onCancel={() => setAskingToClose(false)}
      />
    </>
  );
}
