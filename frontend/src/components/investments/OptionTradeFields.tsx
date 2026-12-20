'use client';

import { useTranslations } from 'next-intl';
import { NumericInput } from '@/components/ui/NumericInput';
import { contractsToUnits, unitsToContracts } from '@/lib/option-position';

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
