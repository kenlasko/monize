'use client';

import { Fragment, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ImportPreviewCheckbox } from '@/components/import-preview/ImportPreviewCheckbox';
import { ImportPreviewChoice } from '@/components/import-preview/ImportPreviewChoice';
import { ImportPreviewDuplicatePanel } from '@/components/import-preview/ImportPreviewDuplicatePanel';
import { ImportPreviewExpandButton } from '@/components/import-preview/ImportPreviewExpandButton';
import { ImportPreviewPayeeCell } from '@/components/import-preview/ImportPreviewPayeeCell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { Td } from '@/components/ui/Table';
import type { HandPick } from '@/lib/bank-sync-hand-picks';
import { OUTCOME_VARIANTS } from '@/lib/bank-sync-preview';
import type { DuplicateChoice } from '@/lib/import-duplicates';
import type { UncheckedChoice } from '@/lib/import-preview';
import type { BankSyncHandPickAction, BankSyncPreviewRow } from '@/types/bank-sync';
import { BankSyncHandPickPanel } from './BankSyncHandPickPanel';
import { PreviewRowDetails, previewDetailsId } from './BankSyncPreviewRowDetails';
import { useBankRowText } from './useBankRowText';

/** Body cells: tighter than the default so five columns fit one screen. */
export const CELL_CLASS = 'px-3 align-top';

/** What both layouts of a row print, worked out once. */
function useRowDisplay(row: BankSyncPreviewRow, accountCurrency: string) {
  const t = useTranslations('settings.bankSync.preview');
  const { dateText, amountText, amountClass, refusalText } = useBankRowText(row, accountCurrency);

  return {
    dateText,
    payeeText: row.payeeName ?? row.payeeText ?? t('noPayee'),
    amountText,
    amountClass,
    status: row.outcome === 'refused' ? refusalText : t(`outcome.${row.outcome}`),
    dimmed: row.outcome !== 'new' && row.outcome !== 'possible_duplicate',
  };
}

export interface PreviewRowControls {
  /** Whether the row has a box at all: a new row always, an exception only in the Exceptions tab. */
  boxed: boolean;
  /**
   * For a `new` row: checked means it will be imported. For an `excluded` row:
   * checked means it will be removed from the exceptions.
   */
  checked: boolean;
  /** What an unchecked `new` row does. */
  choice: UncheckedChoice;
  onCheckedChange: (checked: boolean) => void;
  onChoiceChange: (choice: UncheckedChoice) => void;
  /** An import or a removal is running: nothing can be changed under it. */
  disabled: boolean;
  /** For a `possible_duplicate` row: the decision about it, and the choices it offers. */
  duplicate?: {
    options: readonly DuplicateChoice[];
    choice: DuplicateChoice;
    onChange: (choice: DuplicateChoice) => void;
    /** Its transaction was matched to another row by hand. */
    taken: boolean;
  };
  /** For a row the person decides about: the match made by hand, and the way to make one. */
  match?: {
    /** Set for a matched row, whose checkbox or decision is set aside. */
    pick: HandPick | null;
    onFind: () => void;
    onActionChange: (action: BankSyncHandPickAction) => void;
    onRemove: () => void;
  };
}

interface PreviewRowProps {
  row: BankSyncPreviewRow;
  accountCurrency: string;
  controls: PreviewRowControls;
}

function RowBox({ row, controls, payeeText }: { row: BankSyncPreviewRow; controls: PreviewRowControls; payeeText: string }) {
  const t = useTranslations('settings.bankSync.preview');
  if (!controls.boxed) return null;
  return (
    <ImportPreviewCheckbox
      state={controls.checked ? 'all' : 'none'}
      onChange={controls.onCheckedChange}
      disabled={controls.disabled}
      label={t(row.outcome === 'new' ? 'selectRow' : 'selectException', { payee: payeeText })}
    />
  );
}

const hasDetails = (row: BankSyncPreviewRow): boolean =>
  (row.outcome === 'new' || row.outcome === 'possible_duplicate') && row.externalKey !== null;

/** Opens the register entries a row without a match can be matched to. */
function FindMatchButton({ controls, payeeText }: { controls: PreviewRowControls; payeeText: string }) {
  const t = useTranslations('settings.bankSync.preview.match');
  if (!controls.match || controls.match.pick) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={controls.match.onFind}
      disabled={controls.disabled}
      aria-label={t('findFor', { payee: payeeText })}
    >
      {t('find')}
    </Button>
  );
}

const hasDecisionPanel = (row: BankSyncPreviewRow, controls: PreviewRowControls): boolean =>
  !!controls.match?.pick || (!!controls.duplicate && !!row.existingTransaction);

/**
 * The transaction a row was matched to by hand, or the one a possible duplicate
 * looks like, and the decision about it.
 */
function DecisionPanel({
  row,
  rowId,
  payeeText,
  accountCurrency,
  controls,
}: {
  row: BankSyncPreviewRow;
  rowId: string;
  payeeText: string;
  accountCurrency: string;
  controls: PreviewRowControls;
}) {
  const t = useTranslations('settings.bankSync.preview.match');
  if (controls.match?.pick) {
    return (
      <BankSyncHandPickPanel
        pick={controls.match.pick}
        rowId={rowId}
        rowLabel={payeeText}
        currencyCode={accountCurrency}
        disabled={controls.disabled}
        onActionChange={controls.match.onActionChange}
        onFind={controls.match.onFind}
        onRemove={controls.match.onRemove}
      />
    );
  }
  if (!controls.duplicate || !row.existingTransaction) return null;
  return (
    <ImportPreviewDuplicatePanel
      rowId={rowId}
      rowLabel={payeeText}
      existing={row.existingTransaction}
      currencyCode={accountCurrency}
      options={controls.duplicate.options}
      choice={controls.duplicate.choice}
      onChange={controls.duplicate.onChange}
      disabled={controls.disabled}
      note={controls.duplicate.taken ? <p>{t('taken')}</p> : undefined}
    />
  );
}

export function PreviewRow({ row, accountCurrency, controls }: PreviewRowProps) {
  const { dateText, payeeText, amountText, amountClass, status, dimmed } = useRowDisplay(row, accountCurrency);
  const idPrefix = useId();
  const [expanded, setExpanded] = useState(false);
  const detailsId = previewDetailsId(idPrefix, row.externalKey ?? 'row');
  const unchecked = row.outcome === 'new' && controls.boxed && !controls.checked;

  return (
    <Fragment>
      <tr className={dimmed ? 'text-gray-500 dark:text-gray-400' : undefined}>
        <Td className={CELL_CLASS}>
          <div className="flex items-center gap-2">
            <RowBox row={row} controls={controls} payeeText={payeeText} />
            {hasDetails(row) && (
              <ImportPreviewExpandButton
                expanded={expanded}
                detailsId={detailsId}
                rowLabel={payeeText}
                onToggle={() => setExpanded((open) => !open)}
              />
            )}
          </div>
        </Td>
        <Td className={`${CELL_CLASS} whitespace-nowrap`}>{dateText}</Td>
        <Td className={CELL_CLASS}>
          <ImportPreviewPayeeCell text={payeeText} payee={row.payee} />
          {row.description && (
            <div
              className="min-w-0 truncate text-xs text-gray-500 dark:text-gray-400"
              title={row.description}
            >
              <LinkifiedText text={row.description} />
            </div>
          )}
        </Td>
        <Td className={`${CELL_CLASS} hidden lg:table-cell`}>
          {row.categoryName && (
            <div className="min-w-0 truncate" title={row.categoryName}>
              {row.categoryName}
            </div>
          )}
          {row.tagNames.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {row.tagNames.map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
            </div>
          )}
        </Td>
        <Td align="right" className={`${CELL_CLASS} whitespace-nowrap tabular-nums`}>
          <span className={amountClass}>{amountText}</span>
        </Td>
        <Td className={`${CELL_CLASS} whitespace-nowrap`}>
          <Badge variant={OUTCOME_VARIANTS[row.outcome]}>{status}</Badge>
          {unchecked && (
            <ImportPreviewChoice
              rowId={idPrefix}
              rowLabel={payeeText}
              choice={controls.choice}
              onChange={controls.onChoiceChange}
              disabled={controls.disabled}
            />
          )}
          <div className="mt-1 empty:hidden">
            <FindMatchButton controls={controls} payeeText={payeeText} />
          </div>
        </Td>
      </tr>
      {hasDecisionPanel(row, controls) && (
        <tr>
          <Td colSpan={6} className="px-3 pb-3">
            <DecisionPanel
              row={row}
              rowId={idPrefix}
              payeeText={payeeText}
              accountCurrency={accountCurrency}
              controls={controls}
            />
          </Td>
        </tr>
      )}
      {expanded && hasDetails(row) && (
        <tr>
          <Td colSpan={6} className="px-3 pb-3">
            <PreviewRowDetails id={detailsId} row={row} />
          </Td>
        </tr>
      )}
    </Fragment>
  );
}

/** A row on a phone: date and amount, the payee, the description, then the outcome. */
export function PreviewCard({ row, accountCurrency, controls }: PreviewRowProps) {
  const { dateText, payeeText, amountText, amountClass, status, dimmed } = useRowDisplay(row, accountCurrency);
  const idPrefix = useId();
  const [expanded, setExpanded] = useState(false);
  const detailsId = previewDetailsId(idPrefix, row.externalKey ?? 'row');
  const unchecked = row.outcome === 'new' && controls.boxed && !controls.checked;

  return (
    <li
      className={`space-y-1 py-3 text-sm ${
        dimmed ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <RowBox row={row} controls={controls} payeeText={payeeText} />
          <span className="whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">{dateText}</span>
        </span>
        <span className={`whitespace-nowrap font-medium tabular-nums ${amountClass}`}>{amountText}</span>
      </div>
      <div className="flex items-center gap-1 font-medium">
        <div className="min-w-0 flex-1">
          <ImportPreviewPayeeCell text={payeeText} payee={row.payee} />
        </div>
        {hasDetails(row) && (
          <ImportPreviewExpandButton
            expanded={expanded}
            detailsId={detailsId}
            rowLabel={payeeText}
            onToggle={() => setExpanded((open) => !open)}
          />
        )}
      </div>
      {row.description && (
        <div
          className="min-w-0 truncate text-xs text-gray-500 dark:text-gray-400"
          title={row.description}
        >
          <LinkifiedText text={row.description} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 pt-0.5">
        <Badge variant={OUTCOME_VARIANTS[row.outcome]}>{status}</Badge>
        {row.categoryName && (
          <span className="min-w-0 truncate text-xs text-gray-500 dark:text-gray-400">{row.categoryName}</span>
        )}
        {row.tagNames.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>
      {unchecked && (
        <ImportPreviewChoice
          rowId={idPrefix}
          rowLabel={payeeText}
          choice={controls.choice}
          onChange={controls.onChoiceChange}
          disabled={controls.disabled}
        />
      )}
      <FindMatchButton controls={controls} payeeText={payeeText} />
      <DecisionPanel
        row={row}
        rowId={idPrefix}
        payeeText={payeeText}
        accountCurrency={accountCurrency}
        controls={controls}
      />
      {expanded && hasDetails(row) && <PreviewRowDetails id={detailsId} row={row} />}
    </li>
  );
}
