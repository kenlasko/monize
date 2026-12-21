'use client';

import { useTranslations } from 'next-intl';
import { NumericInput } from '@/components/ui/NumericInput';
import { HelpLink } from '@/components/help/HelpLink';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  contractsToUnits,
  unitsToContracts,
  type OptionStockLegSummary,
} from '@/lib/option-position';

interface OptionContractsFieldProps {
  /** The form's quantity, in units of the underlying (what is stored). */
  units: number;
  contractSize: number;
  /** Receives the units that are stored: contracts x contract size. */
  onUnitsChange: (units: number | undefined) => void;
  error?: string;
}

/**
 * The Contracts entry of a trade in a traded option. The form keeps its
 * quantity in units, as the server stores it, so a total, a payload and a
 * stored row all read as before: this field only shows `units / size` and
 * writes `contracts x size` back.
 */
export function OptionContractsField({
  units,
  contractSize,
  onUnitsChange,
  error,
}: OptionContractsFieldProps) {
  const t = useTranslations('investments');
  return (
    <NumericInput
      label={t('transactionForm.contracts')}
      value={units ? unitsToContracts(units, contractSize) : undefined}
      onChange={(contracts) =>
        onUnitsChange(contracts ? contractsToUnits(contracts, contractSize) : contracts)
      }
      decimalPlaces={2}
      min={0}
      error={error}
    />
  );
}

/** Under the price of an option trade: the quote is per share, not per contract. */
export function OptionPremiumHint({ contractSize }: { contractSize: number }) {
  const t = useTranslations('investments');
  return (
    <p className="text-xs text-gray-500 dark:text-gray-400">
      {t('transactionForm.premiumHint', { size: contractSize })}
    </p>
  );
}

/** What Expire does, in place of the quantity, price and cash fields it hides. */
export function OptionExpireNote() {
  const t = useTranslations('investments');
  return (
    <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
      {t('transactionForm.expireNote')}
    </div>
  );
}

/**
 * What an exercise or assignment records, read-only: the stock that changes
 * hands, the strike, the cash that moves (the strike times the units, with the
 * commission) and where the option's premium goes (spec 6.3). Every figure is
 * the server's own arithmetic restated; an unknown strike or right is said so
 * rather than guessed. When the cash account holds another currency, also what
 * posts to it at the form's rate, as a trade's total does.
 */
export function ExerciseSummary({
  action,
  right,
  summary,
  underlyingSymbol,
  currencyCode,
  cashPosting = null,
}: {
  action: 'EXERCISE' | 'ASSIGNMENT';
  right: string | null | undefined;
  summary: OptionStockLegSummary;
  underlyingSymbol: string | null;
  currencyCode: string;
  /** The cash in the cash account's currency; `amount` null while no rate is resolved. */
  cashPosting?: { currencyCode: string; amount: number | null } | null;
}) {
  const t = useTranslations('investments');
  const tHelp = useTranslations('help');
  const { formatCurrency, formatShareQuantity } = useNumberFormat();
  const symbol = underlyingSymbol ?? '';
  const units = formatShareQuantity(summary.units);
  const stockLine =
    summary.stockAction === 'BUY'
      ? t('transactionForm.exerciseSummary.stockBuy', { units, symbol })
      : summary.stockAction === 'SELL'
        ? t('transactionForm.exerciseSummary.stockSell', { units, symbol })
        : t('transactionForm.exerciseSummary.stockUnknown', { units, symbol });
  const unknown = t('transactionForm.exerciseSummary.unknown');
  const cashLabel =
    summary.cash === null
      ? t('transactionForm.exerciseSummary.cash')
      : summary.cash < 0
        ? t('transactionForm.exerciseSummary.cashPaid')
        : t('transactionForm.exerciseSummary.cashReceived');
  const premiumKey =
    right === 'CALL' || right === 'PUT'
      ? `premium${action === 'EXERCISE' ? 'Exercise' : 'Assignment'}${right === 'CALL' ? 'Call' : 'Put'}`
      : 'premiumUnknown';
  return (
    <div data-testid="exercise-summary" className="space-y-1 rounded-lg bg-gray-100 px-4 py-2.5 text-sm text-gray-700 dark:bg-gray-700 dark:text-gray-300">
      <div className="font-medium text-gray-900 dark:text-gray-100">
        {t('transactionForm.exerciseSummary.title')}
      </div>
      <div>{stockLine}</div>
      <div className="flex justify-between">
        <span>{t('transactionForm.exerciseSummary.strike')}</span>
        <span>{summary.strike === null ? unknown : formatCurrency(summary.strike, currencyCode)}</span>
      </div>
      <div className="flex justify-between font-medium">
        <span>{cashLabel}</span>
        <span data-testid="exercise-cash">
          {summary.cash === null ? unknown : formatCurrency(Math.abs(summary.cash), currencyCode)}
        </span>
      </div>
      {cashPosting && (
        <div className="flex justify-between border-t border-gray-200 pt-1 dark:border-gray-600">
          <span>{t('transactionForm.postsToCashAccount', { currency: cashPosting.currencyCode })}</span>
          <span data-testid="exercise-cash-converted">
            {cashPosting.amount === null
              ? t('transactionForm.notAvailable')
              : formatCurrency(cashPosting.amount, cashPosting.currencyCode)}
          </span>
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {t(`transactionForm.exerciseSummary.${premiumKey}`)}{' '}
        <HelpLink link="optionExercise" className="text-blue-600 hover:underline dark:text-blue-400">
          {tHelp('learnMore')}
        </HelpLink>
      </p>
    </div>
  );
}
