'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { Card, HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { getErrorMessage } from '@/lib/errors';
import { investmentsApi } from '@/lib/investments';
import type { Security, SecuritySplit, SecuritySplitData } from '@/types/investment';
import { SecuritySplitForm } from './SecuritySplitForm';

interface SecuritySplitHistoryProps {
  security: Security;
}

/** Narrow enough on a phone for the four columns to fit beside each other. */
const CELL_PADDING = 'px-2 py-2 sm:px-3';

/** The dialog the card has open: adding, editing one entry, or none. */
type SplitDialog = { split?: SecuritySplit } | null;

/**
 * The splits a security has had (`docs/specs/security-split-history.md`): what
 * a Microsoft Money file recorded, and what the reader enters.
 *
 * A record only. The card says so beside its title, because a split entered
 * here by somebody expecting their shares to double would look like a bug.
 */
export function SecuritySplitHistory({ security }: SecuritySplitHistoryProps) {
  const t = useTranslations('securityDetail');
  const { formatDate } = useDateFormat();
  const { formatShareQuantity } = useNumberFormat();
  const [dialog, setDialog] = useState<SplitDialog>(null);
  const [deleting, setDeleting] = useState<SecuritySplit | null>(null);

  const request = useReportData<SecuritySplit[]>(
    () => investmentsApi.getSecuritySplits(security.id),
    [security.id],
    { requestKey: security.id },
  );
  // Another security's history is not this one's while its own loads.
  const splits = request.dataKey === security.id ? request.data : null;

  const ratioText = (split: SecuritySplit) =>
    `${formatShareQuantity(split.newShares)}:${formatShareQuantity(split.oldShares)}`;

  const handleSubmit = async (data: SecuritySplitData) => {
    const editing = dialog?.split;
    try {
      if (editing) {
        await investmentsApi.updateSecuritySplit(security.id, editing.id, data);
      } else {
        await investmentsApi.createSecuritySplit(security.id, data);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, t('splits.toasts.saveFailed')));
      // Rethrown so the form stays open with the values in it.
      throw err;
    }
    toast.success(t(editing ? 'splits.toasts.updated' : 'splits.toasts.created'));
    setDialog(null);
    request.reload();
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await investmentsApi.deleteSecuritySplit(security.id, deleting.id);
    } catch (err) {
      toast.error(getErrorMessage(err, t('splits.toasts.deleteFailed')));
      return;
    }
    toast.success(t('splits.toasts.deleted'));
    setDeleting(null);
    request.reload();
  };

  const actionsFor = (split: SecuritySplit): RowAction[] => [
    {
      key: 'edit',
      label: t('splits.actions.edit'),
      icon: 'edit',
      tone: 'primary',
      onClick: () => setDialog({ split }),
    },
    {
      key: 'delete',
      label: t('splits.actions.delete'),
      icon: 'delete',
      tone: 'delete',
      destructive: true,
      onClick: () => setDeleting(split),
    },
  ];

  return (
    <Card as="section" padding="sm" aria-label={t('splits.title')}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('splits.title')}
        </h3>
        <Button size="sm" className="shrink-0" onClick={() => setDialog({})}>
          {t('splits.add')}
        </Button>
      </div>
      <p className="mb-3 mt-2 max-w-4xl text-sm text-gray-500 dark:text-gray-400">
        {t('splits.description')}
      </p>

      {request.error ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-red-600 dark:text-red-400">
            {getErrorMessage(request.error, t('splits.loadFailed'))}
          </p>
          <Button variant="outline" size="sm" onClick={request.reload}>
            {t('error.retry')}
          </Button>
        </div>
      ) : splits === null ? (
        <div className="flex justify-center py-6">
          <LoadingSpinner />
        </div>
      ) : splits.length === 0 ? (
        <p className="py-3 text-sm text-gray-500 dark:text-gray-400">{t('splits.empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={TABLE_CLASS}>
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <Th scope="col" className={CELL_PADDING}>{t('splits.columns.date')}</Th>
                <Th scope="col" className={CELL_PADDING}>{t('splits.columns.ratio')}</Th>
                <Th scope="col" className={CELL_PADDING}>{t('splits.columns.source')}</Th>
                <Th scope="col" align="right" className={CELL_PADDING}>
                  {t('splits.columns.actions')}
                </Th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY_CLASS}>
              {splits.map((split) => (
                <tr key={split.id} className={HOVER_ROW_ON_CARD}>
                  <Td className={`whitespace-nowrap ${CELL_PADDING}`}>{formatDate(split.splitDate)}</Td>
                  <Td className={`whitespace-nowrap tabular-nums ${CELL_PADDING}`}>{ratioText(split)}</Td>
                  <Td className={CELL_PADDING}>{t(`splits.sources.${split.source}`)}</Td>
                  <Td align="right" className={CELL_PADDING}>
                    <RowActions actions={actionsFor(split)} density="compact" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        isOpen={dialog !== null}
        onClose={() => setDialog(null)}
        maxWidth="lg"
        className="p-6"
        pushHistory
        title={dialog?.split ? t('splits.form.editTitle') : t('splits.form.addTitle')}
      >
        {dialog && (
          <SecuritySplitForm
            split={dialog.split}
            onSubmit={handleSubmit}
            onCancel={() => setDialog(null)}
          />
        )}
      </Modal>

      <ConfirmDialog
        isOpen={deleting !== null}
        title={t('splits.delete.title')}
        message={
          deleting
            ? t('splits.delete.message', {
                ratio: ratioText(deleting),
                date: formatDate(deleting.splitDate),
              })
            : ''
        }
        confirmLabel={t('splits.actions.delete')}
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  );
}
