'use client';

import { useTranslations } from 'next-intl';
import { ImportPreviewDuplicatePanel } from '@/components/import-preview/ImportPreviewDuplicatePanel';
import { Button } from '@/components/ui/Button';
import type { HandPick } from '@/lib/bank-sync-hand-picks';
import { duplicateOptions } from '@/lib/import-duplicates';
import type { BankSyncHandPickAction } from '@/types/bank-sync';
import { HandPickConsequences } from './HandPickConsequences';

/** The transaction a bank row was matched to by hand, and the decision about it. */
export function BankSyncHandPickPanel({
  pick,
  rowId,
  rowLabel,
  currencyCode,
  disabled,
  onActionChange,
  onFind,
  onRemove,
}: {
  pick: HandPick;
  rowId: string;
  rowLabel: string;
  currencyCode: string;
  disabled: boolean;
  onActionChange: (action: BankSyncHandPickAction) => void;
  onFind: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations('settings.bankSync.preview.match');
  const buttons = (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button type="button" variant="outline" size="sm" onClick={onFind} disabled={disabled}>
        {t('findAnother')}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onRemove} disabled={disabled}>
        {t('remove')}
      </Button>
    </div>
  );

  if (pick.stale) {
    return (
      <div className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
        <p role="alert">{t('stale')}</p>
        {buttons}
      </div>
    );
  }
  return (
    <ImportPreviewDuplicatePanel
      rowId={rowId}
      rowLabel={rowLabel}
      heading={t('pickedHeading')}
      existing={pick.entry}
      currencyCode={currencyCode}
      options={duplicateOptions(pick.entry.actions)}
      choice={pick.action}
      onChange={(choice) => {
        if (choice === 'merge' || choice === 'keep') onActionChange(choice);
      }}
      disabled={disabled}
      note={
        <HandPickConsequences
          entry={pick.entry}
          bankDate={pick.bankDate}
          bankAmount={pick.bankAmount}
          currencyCode={currencyCode}
        />
      }
      actions={buttons}
    />
  );
}
