'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { InvestmentPriceValue, InvestmentSharesValue, useInvestmentActionInfo } from '@/components/investments/InvestmentTransactionListParts';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { rowAmountCurrency } from '@/lib/investment-row-currency';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import type { InvestmentTransaction } from '@/types/investment';

const logger = createLogger('OptionStockLegView');

interface OptionStockLegViewProps {
  /** The BUY or SELL an exercise or assignment wrote. */
  transaction: InvestmentTransaction;
  /** Opens the option row the stock row belongs to, in the host's own form. */
  onEditLinked?: (optionRow: InvestmentTransaction) => void;
  onClose?: () => void;
}

/**
 * The stock row of an exercise or assignment, read-only (docs/specs/stock-options.md,
 * 6.3). Its security, action, quantity and price are derived from the option
 * row and edited there, so this shows them as facts and offers the way to the
 * entry that owns them.
 */
export function OptionStockLegView({ transaction, onEditLinked, onClose }: OptionStockLegViewProps) {
  const t = useTranslations('investments');
  const { formatCurrency, formatShareQuantity, defaultCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const actionInfoFor = useInvestmentActionInfo();
  const [optionRow, setOptionRow] = useState<InvestmentTransaction | null>(null);
  const linkedId = transaction.linkedTransactionId;

  useEffect(() => {
    if (!linkedId) return;
    let cancelled = false;
    investmentsApi
      .getTransaction(linkedId)
      .then((row) => {
        if (!cancelled) setOptionRow(row);
      })
      .catch((error) => {
        if (!cancelled) logger.error('Failed to load the option entry of a stock row:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [linkedId]);

  const openOption = async () => {
    if (!linkedId || !onEditLinked) return;
    try {
      onEditLinked(optionRow ?? (await investmentsApi.getTransaction(linkedId)));
    } catch (error) {
      logger.error('Failed to open the option entry of a stock row:', error);
      toast.error(t('transactionForm.stockLeg.editFailed'));
    }
  };

  // A row of an employee option exercise: the whole group is deleted and
  // recorded again from Employee options, so there is no entry to open.
  const isEmployeeExercise = optionRow?.action === 'OPTION_EXERCISE';
  const optionSymbol = optionRow?.security?.symbol;
  const origin =
    optionSymbol && optionRow?.action === 'EXERCISE'
      ? t('transactionForm.stockLeg.exerciseOf', { option: optionSymbol })
      : optionSymbol && optionRow?.action === 'ASSIGNMENT'
        ? t('transactionForm.stockLeg.assignmentOf', { option: optionSymbol })
        : null;
  const editLabel =
    optionRow?.action === 'EXERCISE'
      ? t('transactionForm.stockLeg.editExercise')
      : optionRow?.action === 'ASSIGNMENT'
        ? t('transactionForm.stockLeg.editAssignment')
        : t('transactionForm.stockLeg.editOption');
  const amountCurrency = rowAmountCurrency(transaction);
  const basis = transaction.action === 'MISC_EXPENSE' ? undefined : transaction.basisAdjustment;

  const rows: Array<[string, React.ReactNode]> = [
    [t('transactionList.dateColumn'), formatDate(transaction.transactionDate)],
    [
      t('transactionForm.security'),
      transaction.security ? `${transaction.security.symbol} - ${transaction.security.name}` : '-',
    ],
    [t('transactionForm.transactionType'), actionInfoFor(transaction.action).label],
    ...(transaction.action === 'MISC_EXPENSE'
      ? ([
          [
            t('transactionForm.stockLeg.amount'),
            amountCurrency
              ? formatCurrency(Math.abs(Number(transaction.totalAmount)), amountCurrency)
              : t('transactionForm.stockLeg.unknown'),
          ],
        ] as Array<[string, React.ReactNode]>)
      : ([
          [
            t('transactionList.sharesColumn'),
            <InvestmentSharesValue key="q" tx={transaction} formatQuantity={formatShareQuantity} />,
          ],
          [
            t('transactionList.priceColumn'),
            <InvestmentPriceValue
              key="p"
              tx={transaction}
              formatCurrency={formatCurrency}
              defaultCurrency={defaultCurrency}
            />,
          ],
        ] as Array<[string, React.ReactNode]>)),
  ];
  if (basis !== undefined) {
    rows.push([
      t('transactionForm.stockLeg.basisAdjustment'),
      basis === null || !amountCurrency
        ? t('transactionForm.stockLeg.unknown')
        : formatCurrency(Number(basis), amountCurrency),
    ]);
  }

  return (
    <div className="space-y-4" data-testid="option-stock-leg-view">
      <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
        {isEmployeeExercise
          ? t('transactionForm.stockLeg.employeeNote')
          : origin
            ? t('transactionForm.stockLeg.note', { option: origin })
            : t('transactionForm.stockLeg.noteUnknown')}
      </div>
      <dl className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
            <dd className="text-right font-medium text-gray-900 dark:text-gray-100">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {onEditLinked && !isEmployeeExercise ? (
          <button
            type="button"
            onClick={openOption}
            className="rounded-sm text-sm text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
          >
            {editLabel}
          </button>
        ) : (
          <span />
        )}
        {onClose && (
          <Button type="button" variant="outline" onClick={onClose}>
            {t('transactionForm.stockLeg.close')}
          </Button>
        )}
      </div>
    </div>
  );
}
