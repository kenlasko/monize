'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { AttachmentsSection } from '@/components/transactions/AttachmentsSection';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useDateFormat } from '@/hooks/useDateFormat';
import { accountStatementsApi } from '@/lib/account-statements';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';

const logger = createLogger('ReconcileStatementFiles');

interface ReconcileStatementFilesProps {
  account: Account | undefined;
  statementDate: string;
  /**
   * Bumped by the page when the reconciliation finishes (which creates the
   * statement and records its balance), so the panel re-reads what exists.
   */
  reloadCount?: number;
}

/**
 * The reconcile page's "Statement files" panel
 * (docs/future-plans/account-documents.md, section 6). Shown once an account
 * and a statement date are chosen, on every step.
 *
 * Owner-only like the Account Details sections: a joint account's grantee and
 * an acting delegate see nothing, since the server answers 404. With no
 * statement for the date yet, "Add statement files" gets or creates it (with
 * no balance: the printed figure is recorded when the reconciliation finishes,
 * never a pre-filled ledger figure) and then shows the saved uploader, so there is no
 * unsaved state to lose.
 */
export function ReconcileStatementFiles({
  account,
  statementDate,
  reloadCount = 0,
}: ReconcileStatementFilesProps) {
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  if (!account || !statementDate || isDelegateView || account.isJoint) return null;
  return (
    <StatementFilesCard
      accountId={account.id}
      statementDate={statementDate}
      reloadCount={reloadCount}
    />
  );
}

/** What one request answered, kept with the key (account and date) that asked. */
type Loaded =
  | { key: string; rows: AccountStatement[]; error?: undefined }
  | { key: string; error: string; rows?: undefined };

function StatementFilesCard({
  accountId,
  statementDate,
  reloadCount,
}: {
  accountId: string;
  statementDate: string;
  reloadCount: number;
}) {
  const t = useTranslations('reconcile.statementFiles');
  const ta = useTranslations('accountStatements');
  const tf = useTranslations('attachments.statement');
  const { formatDate } = useDateFormat();
  const key = `${accountId}:${statementDate}`;
  const keyRef = useRef(key);
  const [result, setResult] = useState<Loaded | null>(null);
  const [tick, setTick] = useState(0);
  // Re-read when the page says the data changed (info from the previous render).
  const [seenReloadCount, setSeenReloadCount] = useState(reloadCount);
  if (seenReloadCount !== reloadCount) {
    setSeenReloadCount(reloadCount);
    setTick((n) => n + 1);
  }
  const [ensuring, setEnsuring] = useState(false);

  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  useEffect(() => {
    let cancelled = false;
    accountStatementsApi
      .list(accountId, statementDate)
      .then((rows) => {
        if (!cancelled) setResult({ key, rows });
      })
      .catch((error) => {
        logger.error('Failed to load the statement', error);
        if (!cancelled) setResult({ key, error: getErrorMessage(error, ta('loadFailed')) });
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, statementDate, key, tick, ta]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const retry = () => {
    setResult(null);
    reload();
  };

  const addFiles = async () => {
    const askedKey = key;
    setEnsuring(true);
    try {
      const { statement } = await accountStatementsApi.ensure(accountId, {
        statementDate,
      });
      // The account or date may have changed while the request was in flight.
      if (keyRef.current === askedKey) setResult({ key: askedKey, rows: [statement] });
    } catch (error) {
      logger.error('Failed to record the statement', error);
      toast.error(getErrorMessage(error, t('ensureFailed')));
    } finally {
      setEnsuring(false);
    }
  };

  // A response is current only for the account and date that asked for it.
  const current = result && result.key === key ? result : null;
  const statement = current?.rows?.[0];

  return (
    <Card
      as="section"
      padding="md"
      aria-label={tf('title')}
      data-testid="reconcile-statement-files"
      className="mx-auto mt-6 max-w-xl"
    >
      {!current && (
        <div role="status" aria-busy="true" className="space-y-2">
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {current?.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-red-600 dark:text-red-400">{current.error}</p>
          <Button variant="outline" size="sm" onClick={retry}>
            {ta('retry')}
          </Button>
        </div>
      )}

      {statement && <AttachmentsSection accountStatementId={statement.id} onChanged={reload} />}

      {current?.rows && !statement && (
        <>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{tf('title')}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {t('hint', { date: formatDate(statementDate) })}
          </p>
          <Button
            className="mt-3 w-full sm:w-auto"
            variant="outline"
            size="sm"
            onClick={addFiles}
            isLoading={ensuring}
          >
            {t('add')}
          </Button>
        </>
      )}
    </Card>
  );
}
