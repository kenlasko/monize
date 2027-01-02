'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { bankSyncApi } from '@/lib/bank-sync';
import { getErrorMessage } from '@/lib/errors';
import type { BankRowDecision, BankRowDecisionEntry } from '@/types/bank-row-decisions';

type LogState =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; entries: BankRowDecisionEntry[] };

const DECISION_VARIANT: Record<BankRowDecision, BadgeVariant> = {
  merge: 'green',
  keep: 'blue',
  except: 'gray',
};

const LINK_CLASS = 'text-blue-600 hover:underline dark:text-blue-400';

interface BankSyncDecisionLogCardProps {
  /** Say that there is nothing yet; without it an empty log shows nothing. */
  showEmpty: boolean;
  disabled?: boolean;
  /** An undo makes the bank account need its preview again. */
  onChanged: () => Promise<void> | void;
}

/**
 * What an AI assistant proposed for possible duplicates and the person approved,
 * with an undo per entry (docs/specs/bank-sync-assistant-matches.md sections 6
 * and 7). A log that failed to load says so and is never shown as empty.
 */
export function BankSyncDecisionLogCard({
  showEmpty,
  disabled = false,
  onChanged,
}: BankSyncDecisionLogCardProps) {
  const t = useTranslations('settings.bankSync.decisions');
  const [log, setLog] = useState<LogState>({ state: 'loading' });
  const [undoTarget, setUndoTarget] = useState<BankRowDecisionEntry | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  // Only the newest read may write the log.
  const latestLoad = useRef(0);

  const load = useCallback(() => {
    const request = ++latestLoad.current;
    return bankSyncApi
      .listDecisions()
      .then((entries) => {
        if (request === latestLoad.current) setLog({ state: 'ready', entries });
      })
      .catch(() => {
        if (request === latestLoad.current) setLog({ state: 'failed' });
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const retry = () => {
    setLog({ state: 'loading' });
    void load();
  };

  const undo = async () => {
    const target = undoTarget;
    setUndoTarget(null);
    if (!target) return;
    setUndoing(target.id);
    try {
      const { waitsAgain } = await bankSyncApi.undoDecision(target.id);
      if (waitsAgain) toast.success(t('undone'));
      else toast(t('undoneNotOffered'), { duration: 8000 });
    } catch (error) {
      toast.error(getErrorMessage(error, t('undoFailed')));
    } finally {
      // Undone or refused, the log and the bank account are read again: a
      // refusal usually means something on this page is no longer current.
      await load();
      setUndoing(null);
      await onChanged();
    }
  };

  if (log.state === 'ready' && log.entries.length === 0 && !showEmpty) return null;

  return (
    <Card padding="md" className="mb-6">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('title')}</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('description')}</p>
      {log.state === 'loading' && <LoadingSpinner text={t('loading')} />}
      {log.state === 'failed' && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {t('loadFailed')}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            {t('retry')}
          </Button>
        </div>
      )}
      {log.state === 'ready' && log.entries.length === 0 && (
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          {t('empty')}{' '}
          <Link href="/ai-reviews?kind=bank_sync_match" className={LINK_CLASS}>
            {t('openInbox')}
          </Link>
        </p>
      )}
      {log.state === 'ready' && log.entries.length > 0 && (
        <ul className={`mt-4 ${TABLE_BODY_CLASS}`}>
          {log.entries.map((entry) => (
            <DecisionRow
              key={entry.id}
              entry={entry}
              disabled={disabled || undoing !== null}
              undoing={undoing === entry.id}
              onUndo={() => setUndoTarget(entry)}
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        isOpen={undoTarget !== null}
        title={t('undoDialog.title')}
        message={t(undoTarget?.decision === 'merge' ? 'undoDialog.merge' : 'undoDialog.other')}
        confirmLabel={t('undoDialog.confirm')}
        variant="warning"
        onConfirm={() => void undo()}
        onCancel={() => setUndoTarget(null)}
      />
    </Card>
  );
}

interface DecisionRowProps {
  entry: BankRowDecisionEntry;
  disabled: boolean;
  undoing: boolean;
  onUndo: () => void;
}

function DecisionRow({ entry, disabled, undoing, onUndo }: DecisionRowProps) {
  const t = useTranslations('settings.bankSync.decisions');
  const tDuplicate = useTranslations('import.preview.duplicate');
  const { formatDate, formatDateTime } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const { bank, before, after } = entry;
  const payee = bank.payee ?? bank.description ?? t('noPayee');
  const reference = (value: string | null) => value ?? t('noReference');
  const changes = [
    before.date !== after.date &&
      t('changed.date', { before: formatDate(before.date), after: formatDate(after.date) }),
    before.reference !== after.reference &&
      t('changed.reference', { before: reference(before.reference), after: reference(after.reference) }),
    before.status !== after.status &&
      t('changed.status', {
        before: tDuplicate(`statuses.${before.status}`),
        after: tDuplicate(`statuses.${after.status}`),
      }),
  ].filter((line): line is string => line !== false);
  const time = formatDateTime(entry.decidedAt);

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-1 text-sm text-gray-600 dark:text-gray-300">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words font-medium text-gray-900 dark:text-gray-100">{payee}</span>
          <span className="whitespace-nowrap text-gray-900 dark:text-gray-100">
            {formatCurrency(Number(bank.amount), bank.currencyCode)}
          </span>
          <Badge variant={DECISION_VARIANT[entry.decision]}>{tDuplicate(`choice.${entry.decision}`)}</Badge>
          {entry.undoneAt && (
            <Badge variant="amber">{t('undoneAt', { time: formatDateTime(entry.undoneAt) })}</Badge>
          )}
        </div>
        <p>{t('bankRow', { account: entry.accountName, date: formatDate(bank.date) })}</p>
        {changes.length > 0 && (
          <ul>
            {changes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {entry.assistantName
            ? t('by', { time, assistant: entry.assistantName })
            : t(entry.assistantSource === 'monize' ? 'byMonize' : 'byUnnamed', { time })}
        </p>
        {entry.transactionId ? (
          <Link href={`/transactions?targetTransactionId=${entry.transactionId}`} className={LINK_CLASS}>
            {t('viewTransaction')}
          </Link>
        ) : (
          <p>{t('transactionDeleted')}</p>
        )}
      </div>
      {!entry.undoneAt && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          onClick={onUndo}
          disabled={disabled}
          isLoading={undoing}
          aria-label={t('undoNamed', { payee })}
        >
          {t('undo')}
        </Button>
      )}
    </li>
  );
}
