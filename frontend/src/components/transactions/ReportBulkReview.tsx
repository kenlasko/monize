'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { getErrorMessage, isRequestTimeout } from '@/lib/errors';
import { transactionsApi } from '@/lib/transactions';
import { TransactionStatus, type BulkUpdateData, type ReportBulkPreview } from '@/types/transaction';

interface Props {
  action: 'delete' | 'update';
  initialData: BulkUpdateData;
  onClose: () => void;
  onConfirm: (data: BulkUpdateData) => Promise<void>;
}

export function ReportBulkReview({ action, initialData, onClose, onConfirm }: Props) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  const { formatCurrencyPrecise } = useNumberFormat();
  const [data, setData] = useState(initialData);
  const [preview, setPreview] = useState<ReportBulkPreview | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const fallback = tc('errorPage.title');

  useEffect(() => {
    let current = true;
    transactionsApi.previewReportBulk(action, data).then(result => {
      if (current) setPreview(result);
    }).catch(cause => {
      if (current) setError(getErrorMessage(cause, fallback));
    });
    return () => { current = false; };
  }, [action, data, attempt, fallback]);

  function exclude(id: string) {
    setPreview(null);
    setData(data.mode === 'ids'
      ? { ...data, transactionIds: data.transactionIds?.filter(selected => selected !== id) }
      : { ...data, excludedIds: [...(data.excludedIds ?? []), id] });
  }

  async function confirm() {
    if (!preview?.count || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      await onConfirm({ ...data, previewDigest: preview.digest });
    } catch (cause) {
      if (isRequestTimeout(cause)) {
        // The write may still commit after this client stopped waiting. A
        // retry from this review could apply it twice, so the review closes
        // and says to reload first, as the register's own dialogs do (issue
        // #3067).
        toast.error(t('bulk.toasts.timedOut'), { duration: 8000 });
        onClose();
        return;
      }
      setPreview(null);
      setError(getErrorMessage(cause, fallback));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  const parentFields = [];
  if ('payeeId' in data || 'payeeName' in data) parentFields.push(t('bulk.modal.payee'));
  if ('description' in data) parentFields.push(t('bulk.modal.description'));
  if (data.status) {
    const label = data.status === TransactionStatus.VOID ? 'void' :
      data.status === TransactionStatus.CLEARED ? 'cleared' : 'pending';
    parentFields.push(`${t('bulk.modal.status')} (${t(`bulk.modal.statusOptions.${label}`)})`);
  }

  return (
    <Modal isOpen onClose={() => { if (!submitting.current) onClose(); }} maxWidth="lg" className="p-6"
      title={t(action === 'delete' ? 'page.bulkDelete.title' : 'bulk.modal.title')}>
      {error && <div role="alert">
        <p>{error}</p>
        <Button variant="outline" onClick={() => { setError(''); setAttempt(value => value + 1); }}>
          {tc('errorPage.tryAgain')}
        </Button>
      </div>}
      {!preview && !error && <p role="status">{tc('loading')}</p>}
      {preview && <div className="space-y-3">
        <p>{t('bulk.banner.selected', { count: preview.count })}</p>
        {preview.partial.length > 0 && <>
          {(action === 'delete' || parentFields.length > 0) &&
            <p>{t('bulk.review.whole', { fields: action === 'delete' ? tc('delete') : parentFields.join(', ') })}</p>}
          {'categoryId' in data && <p>{t('bulk.review.category')}</p>}
          {'tagIds' in data && <p>{t('bulk.review.tags')}</p>}
          {preview.partial.map(parent => (
            <section key={parent.id} className="space-y-2 rounded border p-3">
              <h3 className="font-semibold">{[formatDate(parent.date), parent.account, parent.payee].filter(Boolean).join(' · ')}</h3>
              <p>{t('form.fields.totalAmount')} · {formatCurrencyPrecise(Number(parent.amount), parent.currency)} {parent.currency}</p>
              <ul>{parent.lines.map(line => <li key={line.id}>
                {[t(line.matches ? 'bulk.review.match' : 'bulk.review.hidden'), line.label, line.memo,
                  formatCurrencyPrecise(Number(line.amount), parent.currency)].filter(Boolean).join(' · ')}
              </li>)}</ul>
              <Button variant="outline" size="sm" disabled={saving} onClick={() => exclude(parent.id)}>
                {t('bulk.review.exclude')}
              </Button>
            </section>
          ))}
        </>}
      </div>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>{tc('cancel')}</Button>
        <Button variant={action === 'delete' ? 'danger' : 'primary'} disabled={!preview?.count || saving} onClick={confirm}>
          {action === 'delete' ? tc('delete') : t('bulk.modal.submitLabel', { count: preview?.count ?? 0 })}
        </Button>
      </div>
    </Modal>
  );
}
