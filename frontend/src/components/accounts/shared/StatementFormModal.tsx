'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { AttachmentsSection } from '@/components/transactions/AttachmentsSection';
import { Modal } from '@/components/ui/Modal';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import { nextLiabilityEntry } from '@/lib/liability-sign';
import { isLiabilityAccountType, type AccountType } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';
import type { StagedAttachment } from '@/types/attachment';

export interface StatementFormValues {
  statementDate: string;
  /** Null when the field was emptied: "no balance recorded", never zero. */
  statementBalance: number | null;
  /** Files staged in an add, uploaded by the owner once the statement exists. Empty on an edit. */
  stagedFiles: StagedAttachment[];
}

interface StatementFormModalProps {
  isOpen: boolean;
  /** The statement being edited, or null to add one. */
  statement: AccountStatement | null;
  currencyCode: string;
  /** Decides the sign rule: a liability's figure is stored negative, as on the reconcile page. */
  accountType: AccountType;
  /** Resolves to a message to show on the date field, or null on success. */
  onSubmit: (values: StatementFormValues) => Promise<string | null>;
  /** An edit's saved files changed (uploaded or deleted), so the list's file count is stale. */
  onFilesChanged?: () => void;
  onClose: () => void;
}

/** Add or edit one statement: its date and, optionally, its printed balance. */
export function StatementFormModal({
  isOpen,
  statement,
  currencyCode,
  accountType,
  onSubmit,
  onFilesChanged,
  onClose,
}: StatementFormModalProps) {
  // Mounted only while open (the section renders it conditionally), so the
  // initial values below are the row's every time the dialog opens.
  const t = useTranslations('accountStatements');
  const tc = useTranslations('common');
  const [date, setDate] = useState(statement?.statementDate ?? '');
  const [balance, setBalance] = useState<number | undefined>(
    statement?.statementBalance ?? undefined,
  );
  // An add's files. The dialog is mounted only while open, so closing it,
  // saved or cancelled, drops them with the component.
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const [dateError, setDateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!date) {
      setDateError(t('form.dateRequired'));
      return;
    }
    setSaving(true);
    setDateError(null);
    try {
      const message = await onSubmit({
        statementDate: date,
        statementBalance: balance ?? null,
        stagedFiles: statement ? [] : stagedFiles,
      });
      if (message) setDateError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={statement ? t('form.editTitle') : t('form.addTitle')}
      maxWidth="sm"
      padding="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {tc('cancel')}
          </Button>
          <Button onClick={submit} disabled={saving}>
            {t('form.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <DateInput
          id="statement-date"
          label={t('form.date')}
          required
          value={date}
          onDateChange={(next) => {
            setDate(next);
            setDateError(null);
          }}
          error={dateError ?? undefined}
        />
        <CurrencyInput
          label={t('form.balance')}
          prefix={getCurrencySymbol(currencyCode)}
          decimalPlaces={entryDecimalPlaces(currencyCode)}
          value={balance}
          onChange={(typed) =>
            setBalance((previous) =>
              nextLiabilityEntry(previous, typed, isLiabilityAccountType(accountType)),
            )
          }
        />
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.balanceHint')}</p>
        {statement ? (
          <AttachmentsSection accountStatementId={statement.id} asField onChanged={onFilesChanged} />
        ) : (
          <AttachmentsSection
            stagedFiles={stagedFiles}
            onStagedFilesChange={setStagedFiles}
            stagedFor="accountStatement"
          />
        )}
      </div>
    </Modal>
  );
}
