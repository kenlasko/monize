'use client';

import { useTranslations } from 'next-intl';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { HelpLink } from '@/components/help/HelpLink';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  signedAmount,
  type BasisAdjustmentMode,
  type BasisAdjustmentPreview,
  type BasisAdjustmentProblem,
} from '@/lib/basis-adjustment';
import { FIAT_MONEY_DECIMALS, entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import type { PositionBasisResult } from './usePositionBasisAt';

interface BasisAdjustmentFieldsProps {
  mode: BasisAdjustmentMode;
  onModeChange: (mode: BasisAdjustmentMode) => void;
  target: number | undefined;
  onTargetChange: (value: number | undefined) => void;
  targetError?: string;
  change: number | undefined;
  onChangeChange: (value: number | undefined) => void;
  changeError?: string;
  /** The security's currency, which the basis is kept in. */
  currencyCode: string;
  /** The entry's own date, YYYY-MM-DD. */
  date: string;
  /** The position just before the entry, as the server reads it. */
  basis: PositionBasisResult;
  /** What the entry does to that position; null until it has been read. */
  preview: BasisAdjustmentPreview | null;
}

/** Why the entry cannot be saved as it stands, said in place of a figure. */
const PROBLEM_KEYS = {
  noShares: 'transactionForm.basisAdjustment.noShares',
  shortPosition: 'transactionForm.basisAdjustment.shortPosition',
  basisUnknown: 'transactionForm.basisAdjustment.basisUnknown',
  noChange: 'transactionForm.basisAdjustment.noChange',
  belowZero: 'transactionForm.basisAdjustment.belowZero',
} as const satisfies Record<BasisAdjustmentProblem, string>;

/**
 * An Adjust Cost Basis entry (`docs/specs/adjust-cost-basis.md`): the cost basis
 * the broker's statement shows, or the signed change, with what the position
 * cost before the entry, the difference and what it costs after. The figures
 * are the server's read of the position at the entry's own place; a position
 * whose cost is unknown says since when and what to correct.
 */
export function BasisAdjustmentFields({
  mode,
  onModeChange,
  target,
  onTargetChange,
  targetError,
  change,
  onChangeChange,
  changeError,
  currencyCode,
  date,
  basis,
  preview,
}: BasisAdjustmentFieldsProps) {
  const t = useTranslations('investments');
  const tHelp = useTranslations('help');
  const { formatCurrency, formatShareQuantity } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const money = (amount: number) => formatCurrency(amount, currencyCode);
  const day = formatDate(date);
  // The change is stored to four decimals, a coin's too.
  const places = Math.min(entryDecimalPlaces(currencyCode), FIAT_MONEY_DECIMALS);
  const { position } = basis;
  const unknown = t('transactionForm.basisAdjustment.unknown');
  const unknownSince = position?.basisUnknownSince ?? null;
  const problem = preview?.problem ?? null;

  const modes: { value: BasisAdjustmentMode; label: string }[] = [
    { value: 'target', label: t('transactionForm.basisAdjustment.byTarget') },
    { value: 'change', label: t('transactionForm.basisAdjustment.byChange') },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
        {t('transactionForm.basisAdjustment.note')}{' '}
        <HelpLink link="investmentAdjustCostBasis" className="underline">
          {tHelp('learnMore')}
        </HelpLink>
      </div>
      <div className="space-y-2">
        <div
          role="group"
          aria-label={t('transactionForm.basisAdjustment.enterBy')}
          className={SEGMENTED_GROUP_CLASS}
        >
          {modes.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={mode === option.value}
              onClick={() => onModeChange(option.value)}
              className={segmentClass(mode === option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        {mode === 'target' ? (
          <div>
            <CurrencyInput
              label={t('transactionForm.basisAdjustment.targetLabel')}
              prefix={getCurrencySymbol(currencyCode)}
              decimalPlaces={places}
              value={target}
              onChange={onTargetChange}
              error={targetError}
              allowNegative={false}
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t('transactionForm.basisAdjustment.targetHelp')}
            </p>
          </div>
        ) : (
          <div>
            <CurrencyInput
              label={t('transactionForm.basisAdjustment.changeLabel')}
              prefix={getCurrencySymbol(currencyCode)}
              decimalPlaces={places}
              value={change}
              onChange={onChangeChange}
              error={changeError}
              allowSignToggle
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t('transactionForm.basisAdjustment.changeHelp')}
            </p>
          </div>
        )}
      </div>

      {basis.loading && (
        <p role="status" className="text-xs text-gray-500 dark:text-gray-400">
          {t('transactionForm.basisAdjustment.loading', { date: day })}
        </p>
      )}
      {basis.failed && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {t('transactionForm.basisAdjustment.loadFailed', { date: day })}
        </p>
      )}
      {position && preview && (
        <div
          data-testid="basis-adjustment-summary"
          className="space-y-1 rounded-lg bg-gray-100 px-4 py-2.5 text-sm text-gray-700 dark:bg-gray-700 dark:text-gray-300"
        >
          <div className="flex justify-between gap-4">
            <span>{t('transactionForm.basisAdjustment.sharesHeld', { date: day })}</span>
            <span data-testid="basis-shares">{formatShareQuantity(position.quantity)}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span>{t('transactionForm.basisAdjustment.before', { date: day })}</span>
            <span data-testid="basis-before">
              {preview.before === null ? unknown : money(preview.before)}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span>{t('transactionForm.basisAdjustment.changeLabel')}</span>
            <span data-testid="basis-change">
              {preview.change === null ? '-' : signedAmount(preview.change, money)}
            </span>
          </div>
          <div className="flex justify-between gap-4 border-t border-gray-200 pt-1 font-medium text-gray-900 dark:border-gray-600 dark:text-gray-100">
            <span>{t('transactionForm.basisAdjustment.after')}</span>
            <span data-testid="basis-after">
              {preview.after === null ? '-' : money(preview.after)}
            </span>
          </div>
          {problem !== null && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {problem === 'basisUnknown' && unknownSince !== null
                ? t('transactionForm.basisAdjustment.basisUnknownSince', {
                    since: formatDate(unknownSince),
                  })
                : t(PROBLEM_KEYS[problem], { date: day })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
