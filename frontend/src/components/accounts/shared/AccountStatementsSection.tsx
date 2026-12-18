'use client';

import { Fragment, useCallback, useEffect, useId, useState } from 'react';
import { isAxiosError } from 'axios';
import { useLocale, useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { AttachmentsSection } from '@/components/transactions/AttachmentsSection';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { accountStatementsApi } from '@/lib/account-statements';
import { attachmentsApi } from '@/lib/attachments';
import { shiftDate } from '@/lib/calendar-month';
import { getErrorMessage } from '@/lib/errors';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { createLogger } from '@/lib/logger';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';
import type { StagedAttachment } from '@/types/attachment';
import { StatementFormModal, type StatementFormValues } from './StatementFormModal';

const logger = createLogger('AccountStatements');

interface AccountStatementsSectionProps {
  account: Account;
}

/**
 * The Statements section of an account's detail page: each statement's period,
 * date and printed balance, with its files one disclosure away.
 *
 * Owner-only like the Documents section (docs/future-plans/account-documents.md
 * D7): a joint account's grantee and an acting delegate see nothing, since the
 * server answers 404. The card is keyed by the account, so nothing typed or
 * loaded for one account survives a switch to another.
 */
export function AccountStatementsSection({ account }: AccountStatementsSectionProps) {
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  if (isDelegateView || account.isJoint) return null;
  return <StatementsCard key={account.id} account={account} />;
}

/** What one request answered, kept with the account that asked. */
type Loaded =
  | { accountId: string; rows: AccountStatement[]; error?: undefined }
  | { accountId: string; error: string; rows?: undefined };

function StatementsCard({ account }: AccountStatementsSectionProps) {
  const t = useTranslations('accountStatements');
  const locale = useLocale();
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const tableId = useId();
  const [result, setResult] = useState<Loaded | null>(null);
  const [tick, setTick] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState<{ statement: AccountStatement | null } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AccountStatement | null>(null);

  useEffect(() => {
    let cancelled = false;
    accountStatementsApi
      .list(account.id)
      .then((rows) => {
        if (!cancelled) setResult({ accountId: account.id, rows });
      })
      .catch((error) => {
        logger.error('Failed to load statements', error);
        if (!cancelled) {
          setResult({ accountId: account.id, error: getErrorMessage(error, t('loadFailed')) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [account.id, tick, t]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const retry = () => {
    setResult(null);
    reload();
  };

  // A response is current only for the account that asked for it.
  const current = result && result.accountId === account.id ? result : null;

  const periodText = (s: AccountStatement) =>
    s.periodStart
      ? t('period.range', {
          start: formatDate(shiftDate(s.periodStart, 1)),
          end: formatDate(s.statementDate),
        })
      : t('period.through', { end: formatDate(s.statementDate) });

  /**
   * Upload the staged files to the statement just ensured, one request per
   * file or scan pair. The statement already exists, so a failure is reported
   * by file name and never undoes it; nothing is retried. Returns how many
   * went up.
   */
  const uploadStagedFiles = async (
    statementId: string,
    staged: StagedAttachment[],
  ): Promise<number> => {
    const failed: string[] = [];
    for (const { file, original } of staged) {
      try {
        // A scan pair goes in ONE request, which is what makes it a pair.
        await attachmentsApi.upload({ accountStatementId: statementId }, file, original);
      } catch (error) {
        failed.push(file.name);
        logger.error('Failed to upload a staged statement file', error);
      }
    }
    if (failed.length > 0) {
      toast.error(
        t('uploadFailed', { count: failed.length, names: formatNameList(locale, failed) }),
      );
    }
    return staged.length - failed.length;
  };

  const submit = async (values: StatementFormValues): Promise<string | null> => {
    const editing = form?.statement ?? null;
    try {
      if (editing) {
        const changes: { statementDate?: string; statementBalance?: number | null } = {};
        if (values.statementDate !== editing.statementDate) {
          changes.statementDate = values.statementDate;
        }
        if (values.statementBalance !== editing.statementBalance) {
          changes.statementBalance = values.statementBalance;
        }
        if (Object.keys(changes).length > 0) {
          await accountStatementsApi.update(editing.id, changes);
          toast.success(t('saved'));
          reload();
        }
      } else {
        const { statement, created } = await accountStatementsApi.ensure(account.id, {
          statementDate: values.statementDate,
          statementBalance: values.statementBalance,
        });
        const uploaded = await uploadStagedFiles(statement.id, values.stagedFiles);
        if (created) {
          toast.success(t('added'));
        } else {
          // The server saved a typed balance onto the existing statement
          // (get-or-create writes a balance that differs), and the files went
          // to it, so say so.
          const noBalance = values.statementBalance === null;
          const key =
            uploaded > 0
              ? noBalance
                ? 'alreadyExistedFilesAdded'
                : 'alreadyExistedBalanceSavedFilesAdded'
              : noBalance
                ? 'alreadyExisted'
                : 'alreadyExistedBalanceSaved';
          toast(t(key, { date: formatDate(statement.statementDate), count: uploaded }));
        }
        setExpandedId(statement.id);
        reload();
      }
      setForm(null);
      return null;
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 409) {
        return getErrorMessage(error, t('form.dateTaken'));
      }
      logger.error('Failed to save statement', error);
      toast.error(getErrorMessage(error, t('saveFailed')));
      return null;
    }
  };

  const confirmDelete = async () => {
    const target = pendingDelete;
    if (!target) return;
    setPendingDelete(null);
    try {
      await accountStatementsApi.remove(target.id);
      toast.success(t('deleted'));
      setExpandedId((open) => (open === target.id ? null : open));
      reload();
    } catch (error) {
      logger.error('Failed to delete statement', error);
      toast.error(getErrorMessage(error, t('deleteFailed')));
    }
  };

  const rows = current?.rows;

  return (
    <Card as="section" padding="md" aria-label={t('title')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('title')}</h2>
        <Button size="sm" onClick={() => setForm({ statement: null })} disabled={!current?.rows}>
          {t('add')}
        </Button>
      </div>

      {!current && (
        <div role="status" aria-busy="true" className="space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {current?.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-red-600 dark:text-red-400">{current.error}</p>
          <Button variant="outline" size="sm" onClick={retry}>
            {t('retry')}
          </Button>
        </div>
      )}

      {rows && rows.length === 0 && (
        <EmptyState
          className="py-6"
          title={t('empty.title')}
          description={t('empty.description')}
          help="accountStatements"
        />
      )}

      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className={TABLE_CLASS}>
            <thead>
              <tr>
                <Th>{t('columns.period')}</Th>
                <Th className="hidden sm:table-cell">{t('columns.statementDate')}</Th>
                <Th align="right">{t('columns.balance')}</Th>
                <Th align="right" className="hidden sm:table-cell">
                  {t('columns.files')}
                </Th>
                <Th align="right">
                  <span className="sr-only">{t('columns.actions')}</span>
                </Th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY_CLASS}>
              {rows.map((s) => {
                const open = expandedId === s.id;
                const date = formatDate(s.statementDate);
                const panelId = `${tableId}-${s.id}`;
                return (
                  <Fragment key={s.id}>
                    <tr>
                      <Td>
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={panelId}
                          aria-label={t(open ? 'collapse' : 'expand', { date })}
                          onClick={() => setExpandedId(open ? null : s.id)}
                          className="flex items-center gap-1 text-left font-medium text-blue-700 hover:underline focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
                        >
                          <ChevronDownIcon
                            aria-hidden="true"
                            className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
                          />
                          <span>{periodText(s)}</span>
                        </button>
                      </Td>
                      <Td className="hidden whitespace-nowrap sm:table-cell">{date}</Td>
                      <Td align="right" className="whitespace-nowrap">
                        {s.statementBalance === null ? (
                          <span
                            role="img"
                            aria-label={t('balanceUnknown')}
                            className="text-gray-400 dark:text-gray-500"
                          >
                            &mdash;
                          </span>
                        ) : (
                          formatCurrency(s.statementBalance, s.currencyCode)
                        )}
                      </Td>
                      <Td align="right" className="hidden sm:table-cell">
                        {t('filesCount', { count: s.attachmentCount })}
                      </Td>
                      <Td align="right" className="whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('edit', { date })}
                          onClick={() => setForm({ statement: s })}
                        >
                          {t('form.editTitle')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('delete', { date })}
                          onClick={() => setPendingDelete(s)}
                        >
                          {t('deleteConfirm.confirm')}
                        </Button>
                      </Td>
                    </tr>
                    {open && (
                      <tr id={panelId}>
                        <Td colSpan={5} className="bg-gray-50 dark:bg-gray-900/40">
                          <AttachmentsSection accountStatementId={s.id} onChanged={reload} />
                        </Td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <StatementFormModal
          isOpen
          statement={form.statement}
          currencyCode={form.statement?.currencyCode ?? account.currencyCode}
          accountType={account.accountType}
          onSubmit={submit}
          onFilesChanged={reload}
          onClose={() => setForm(null)}
        />
      )}

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title={t('deleteConfirm.title')}
        message={
          pendingDelete
            ? pendingDelete.attachmentCount > 0
              ? t('deleteConfirm.message', {
                  date: formatDate(pendingDelete.statementDate),
                  count: pendingDelete.attachmentCount,
                })
              : t('deleteConfirm.messageNoFiles', {
                  date: formatDate(pendingDelete.statementDate),
                })
            : ''
        }
        confirmLabel={t('deleteConfirm.confirm')}
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </Card>
  );
}
