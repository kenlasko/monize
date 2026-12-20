'use client';

import { useTranslations } from 'next-intl';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useDensityPreference, type DensityView } from '@/store/densityStore';
import { useTransactionEntryMode } from '@/store/transactionEntryStore';
import { MONEY_VIEW_DENSITY, moneyShowsAllDetails } from './money-register';

/**
 * The Money register's stand-in for the density toggle: Microsoft Money's
 * "Top Line Only" and "All Details" views. It writes the same per-view
 * density preference (Compact and Normal), so switching style keeps a
 * reader's choice meaningful in both directions.
 *
 * With `entryToggle`, Microsoft Money's "Transaction Form" button follows:
 * pressed, a transaction is entered in the form docked beside the register;
 * released, straight into the register. Only the Transactions page asks for
 * it, as only that page draws either (docs/specs/money-transaction-entry.md).
 * Switching moves an open entry between the two, so the page's
 * `guardEntryChange` runs the switch only once unsaved changes are saved or
 * discarded.
 */
export function MoneyRegisterViewToggle({
  view,
  entryToggle = false,
  guardEntryChange,
}: {
  view: DensityView;
  entryToggle?: boolean;
  guardEntryChange?: (change: () => void) => void;
}) {
  const t = useTranslations('transactions');
  const { density, setDensity } = useDensityPreference(view);
  const allDetails = moneyShowsAllDetails(density);
  const group = (
    <div role="group" aria-label={t('list.moneyView.label')} className={`${SEGMENTED_GROUP_CLASS} flex-shrink-0`}>
      <button
        type="button"
        aria-pressed={!allDetails}
        onClick={() => setDensity(MONEY_VIEW_DENSITY.topLine)}
        className={`${segmentClass(!allDetails)} whitespace-nowrap`}
      >
        {t('list.moneyView.topLineOnly')}
      </button>
      <button
        type="button"
        aria-pressed={allDetails}
        onClick={() => setDensity(MONEY_VIEW_DENSITY.allDetails)}
        className={`${segmentClass(allDetails)} whitespace-nowrap`}
      >
        {t('list.moneyView.allDetails')}
      </button>
    </div>
  );
  if (!entryToggle) return group;
  return (
    <div className="flex flex-shrink-0 items-center gap-2">
      {group}
      <TransactionFormToggle guardEntryChange={guardEntryChange} />
    </div>
  );
}

function TransactionFormToggle({
  guardEntryChange = (change) => change(),
}: {
  guardEntryChange?: (change: () => void) => void;
}) {
  const t = useTranslations('transactions');
  const { mode, setMode } = useTransactionEntryMode();
  const pressed = mode === 'form';
  return (
    <div className={`${SEGMENTED_GROUP_CLASS} flex-shrink-0`}>
      <button
        type="button"
        aria-pressed={pressed}
        onClick={() => guardEntryChange(() => setMode(pressed ? 'inline' : 'form'))}
        title={t('list.moneyView.transactionFormHelp')}
        className={`${segmentClass(pressed)} whitespace-nowrap`}
      >
        {t('list.moneyView.transactionForm')}
      </button>
    </div>
  );
}
