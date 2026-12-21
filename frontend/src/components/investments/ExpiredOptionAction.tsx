'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { getErrorMessage } from '@/lib/errors';
import { investmentsApi } from '@/lib/investments';
import type { HoldingWithMarketValue } from '@/types/investment';

/**
 * What "record an exercise or assignment instead" opens the transaction form
 * on: this account and option, dated the expiry, as an exercise of a long
 * position or an assignment of a written one.
 */
export interface RecordOptionInsteadRequest {
  accountId: string;
  securityId: string;
  action: 'EXERCISE' | 'ASSIGNMENT';
  date: string;
}

interface ExpiredOptionActionProps {
  holding: Pick<
    HoldingWithMarketValue,
    'accountId' | 'securityId' | 'symbol' | 'expirationDate' | 'quantity'
  >;
  /** Called once the Expire is recorded, so the host reloads what it shows. */
  onExpired?: () => void;
  /**
   * Opens the transaction form to record an exercise or assignment instead,
   * on the expiry date. Absent where the host has no form: no link then.
   */
  onRecordInstead?: (request: RecordOptionInsteadRequest) => void;
}

/**
 * A traded option still open past its expiry date, flagged and never closed
 * for the person (docs/specs/stock-options.md, decision 7): an "Expired, still
 * open" badge, a one-click Expire behind a confirmation, and a way to record
 * an exercise or assignment instead.
 */
export function ExpiredOptionAction({
  holding,
  onExpired,
  onRecordInstead,
}: ExpiredOptionActionProps) {
  const t = useTranslations('investments');
  const { formatDate } = useDateFormat();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const expiration = holding.expirationDate;

  const expire = async () => {
    if (!expiration || saving) return;
    setSaving(true);
    try {
      // The server derives the quantity: the whole position as of the date.
      await investmentsApi.createTransaction({
        action: 'EXPIRATION',
        accountId: holding.accountId,
        securityId: holding.securityId,
        transactionDate: expiration,
      });
      toast.success(t('expiredOption.toastExpired', { symbol: holding.symbol }));
      setConfirming(false);
      onExpired?.();
    } catch (error) {
      toast.error(getErrorMessage(error, t('expiredOption.toastFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge variant="amber">{t('expiredOption.badge')}</Badge>
      {expiration && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setConfirming(true)}
          isLoading={saving}
          aria-label={t('expiredOption.expireNamed', { symbol: holding.symbol })}
        >
          {t('expiredOption.expire')}
        </Button>
      )}
      {expiration && onRecordInstead && (
        <button
          type="button"
          onClick={() =>
            onRecordInstead({
              accountId: holding.accountId,
              securityId: holding.securityId,
              // A long position is exercised, a written one assigned.
              action: Number(holding.quantity) > 0 ? 'EXERCISE' : 'ASSIGNMENT',
              date: expiration,
            })
          }
          className="rounded-sm text-xs text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
          aria-label={t('expiredOption.recordInsteadNamed', { symbol: holding.symbol })}
        >
          {t('expiredOption.recordInstead')}
        </button>
      )}
      {expiration && (
        <ConfirmDialog
          isOpen={confirming}
          title={t('expiredOption.confirmTitle', { symbol: holding.symbol })}
          message={t('expiredOption.confirmMessage', { date: formatDate(expiration) })}
          confirmLabel={t('expiredOption.expire')}
          variant="warning"
          onConfirm={expire}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
