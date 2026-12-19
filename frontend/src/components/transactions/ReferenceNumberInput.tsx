'use client';

import { forwardRef, type InputHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/Input';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const INPUT_ID = 'transaction-reference-number';

interface ReferenceNumberInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  error?: string;
}

/**
 * The transaction form's Reference Number field, with its help beside the label:
 * the order number kept here is what matches a shipping email to the purchase, so
 * the help says so and links to the Email Receipts guide. The guide opens in the
 * help panel, which leaves the unsaved form where it is. Shared by the normal and
 * split layouts; the register's `{...register('referenceNumber')}` passes through.
 */
export const ReferenceNumberInput = forwardRef<HTMLInputElement, ReferenceNumberInputProps>(
  function ReferenceNumberInput({ error, ...props }, ref) {
    const t = useTranslations('transactions');
    return (
      <div className="w-full" {...tourAnchor(TOUR_ANCHORS.transactionReferenceNumber)}>
        <div className="mb-1 flex items-center gap-1">
          <label htmlFor={INPUT_ID} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('form.fields.referenceNumber')}
          </label>
          <InfoTooltip
            text={t('form.fieldHelp.referenceNumber')}
            placement="top"
            learnMore="emailReceipts"
            usePortal
          />
        </div>
        <Input
          ref={ref}
          id={INPUT_ID}
          type="text"
          placeholder={t('form.placeholders.referenceNumber')}
          error={error}
          {...props}
        />
      </div>
    );
  },
);
