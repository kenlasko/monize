'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { InvestmentTransaction } from '@/types/investment';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { MoneyFigure } from '@/components/ui/MoneyFigure';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { StatusCellButton } from '@/components/transactions/StatusCellButton';
import {
  PEBBLE_INSPECTOR_DELETE_PILL,
  PEBBLE_INSPECTOR_PILL,
  PebbleInspectorAside,
  PebbleInspectorRow,
} from '@/components/transactions/variants/PebbleInspectorFrame';
import { InvestmentChargePills, optionLegMarkerText } from '@/components/investments/InvestmentChargePills';
import { useOptionLegOrigin } from '@/components/investments/linked-investment-rows';
import {
  InvestmentChargesValue,
  InvestmentPriceValue,
  InvestmentSharesValue,
  InvestmentTotalValue,
  type InvestmentActionInfo,
} from '@/components/investments/InvestmentTransactionListParts';
import { rowBasisAdjustment, signedAmount } from '@/lib/basis-adjustment';
import {
  actionMovesShares,
  cashDistributionGross,
  isBasisAdjustment,
  investmentRowTotal,
  isCashDistribution,
  supportsAccruedInterest,
} from '@/lib/investment-actions';
import { rowAmountCurrency, rowCommissionCurrency } from '@/lib/investment-row-currency';
import { useDateFormat } from '@/hooks/useDateFormat';
import { SecurityAvatar } from './SecurityAvatar';

type FormatCurrency = (amount: number, currencyCode?: string, fractionDigits?: number) => string;

export interface InvestmentPebbleInspectorProps {
  tx: InvestmentTransaction;
  actionInfo: InvestmentActionInfo;
  accountName: string | undefined;
  defaultCurrency: string;
  formatCurrency: FormatCurrency;
  formatQuantity: (value: number) => string;
  onCycleStatus: (tx: InvestmentTransaction) => void;
  onEdit?: (tx: InvestmentTransaction) => void;
  onDuplicate?: (tx: InvestmentTransaction) => void;
  /** Opens the list's delete confirmation; absent where the surface offers no delete. */
  onDeleteClick?: (tx: InvestmentTransaction) => void;
}

/** A money figure in a currency the row names, or unknown when it names none. */
function RowMoney({
  amount,
  currencyCode,
  defaultCurrency,
  formatCurrency,
}: {
  amount: number;
  currencyCode: string | null;
  defaultCurrency: string;
  formatCurrency: FormatCurrency;
}) {
  if (!currencyCode) return <UnknownAmount reason="unknownCurrency" />;
  return (
    <>
      {formatCurrency(amount, currencyCode)}
      {currencyCode !== defaultCurrency && <span className="ml-1 font-normal">{currencyCode}</span>}
    </>
  );
}

/**
 * The brokerage register's selected-trade sidebar in Pebble (issue #2903), in
 * the cash register's frame (`PebbleInspectorFrame`): the security and action
 * at the top, the total large beneath, then every field the trade carries --
 * the details the row has no room for (its cash account, each fee and tax
 * line, a distribution's gross and income category, a redemption's accrued
 * interest, the description) -- and the actions the row offers.
 *
 * Every figure is drawn by the renderer the register's own cells use, in the
 * row's own currency, so the sidebar cannot say something the row does not.
 */
export function InvestmentPebbleInspector({
  tx,
  actionInfo,
  accountName,
  defaultCurrency,
  formatCurrency,
  formatQuantity,
  onCycleStatus,
  onEdit,
  onDuplicate,
  onDeleteClick,
}: InvestmentPebbleInspectorProps) {
  const t = useTranslations('investments');
  const tTx = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  const symbol = tx.security?.symbol;
  const amountCurrency = rowAmountCurrency(tx);
  const commissionCurrency = rowCommissionCurrency(tx);
  const legOrigin = useOptionLegOrigin(tx);
  const basisAdjustment = rowBasisAdjustment(tx, legOrigin?.hasBasis);
  // The lines the form opens: a response without charge lines but with a
  // positive commission (a backend that predates them) is one fee.
  const chargeLines =
    tx.charges && tx.charges.length > 0
      ? tx.charges
      : Number(tx.commission) > 0
        ? [{ id: 'commission', kind: 'FEE' as const, amount: Number(tx.commission), category: null, memo: null }]
        : [];
  const showsGross = isCashDistribution(tx.action) && chargeLines.length > 0;
  const accruedInterest =
    supportsAccruedInterest(tx.action) && tx.accruedInterest != null && Number(tx.accruedInterest) !== 0
      ? Number(tx.accruedInterest)
      : null;
  // As the row (issue #2902): a cash distribution moved no shares and its
  // `price` is the amount paid, already the total, and an other expense or an
  // option event moved none either; a SPLIT has a ratio, no price.
  const movesShares = actionMovesShares(tx.action);
  const showPrice = movesShares && tx.action !== 'SPLIT';
  const showActions = !!onEdit || !!onDuplicate || !!onDeleteClick;

  return (
    <PebbleInspectorAside label={t('transactionList.inspector.label')}>
      <div className="flex items-center gap-3.5">
        <SecurityAvatar symbol={symbol} size="lg" />
        <div className="min-w-0">
          <div className="ui-page-title truncate text-2xl leading-tight">{symbol || '-'}</div>
          <div className="text-gray-500 dark:text-gray-400">
            {t('transactionList.inspector.subtitle', {
              action: actionInfo.label,
              date: formatDate(tx.transactionDate),
            })}
          </div>
        </div>
      </div>
      <div className="ui-page-title ui-pebble-inspector-amount">
        {amountCurrency ? (
          <>
            <MoneyFigure amount={investmentRowTotal(tx)} currencyCode={amountCurrency} display />
            {amountCurrency !== defaultCurrency && (
              <span className="ml-2 text-base font-normal">{amountCurrency}</span>
            )}
          </>
        ) : (
          <InvestmentTotalValue tx={tx} formatCurrency={formatCurrency} defaultCurrency={defaultCurrency} />
        )}
      </div>
      {/* The adjustment's change has its own row below. */}
      {!isBasisAdjustment(tx.action) && (
        <InvestmentChargePills tx={tx} formatCurrency={formatCurrency} reviewOnly />
      )}
      <dl className="flex flex-col">
        {tx.security?.name && (
          <PebbleInspectorRow label={t('transactionList.inspector.security')}>
            <span className="break-words">{tx.security.name}</span>
          </PebbleInspectorRow>
        )}
        <PebbleInspectorRow label={t('transactionList.actionColumn')}>
          <span className={actionInfo.color}>{actionInfo.label}</span>
        </PebbleInspectorRow>
        <PebbleInspectorRow label={t('transactionList.dateColumn')}>{formatDate(tx.transactionDate)}</PebbleInspectorRow>
        {accountName && (
          <PebbleInspectorRow label={t('transactionList.accountColumn')}>{accountName}</PebbleInspectorRow>
        )}
        {tx.fundingAccount?.name && (
          <PebbleInspectorRow label={t('transactionList.inspector.cashAccount')}>
            {tx.fundingAccount.name}
          </PebbleInspectorRow>
        )}
        {movesShares && (
          <PebbleInspectorRow label={t('transactionList.sharesColumn')}>
            <InvestmentSharesValue tx={tx} formatQuantity={formatQuantity} />
          </PebbleInspectorRow>
        )}
        {showPrice && (
          <PebbleInspectorRow label={t('transactionList.priceColumn')}>
            <InvestmentPriceValue tx={tx} formatCurrency={formatCurrency} defaultCurrency={defaultCurrency} />
          </PebbleInspectorRow>
        )}
        {showsGross && (
          <PebbleInspectorRow label={t('transactionList.inspector.gross')}>
            <RowMoney
              amount={tx.grossAmount ?? cashDistributionGross(tx)}
              currencyCode={commissionCurrency}
              defaultCurrency={defaultCurrency}
              formatCurrency={formatCurrency}
            />
          </PebbleInspectorRow>
        )}
        {legOrigin !== null && (
          <PebbleInspectorRow label={t('transactionList.inspector.optionLeg')}>
            {optionLegMarkerText(t, legOrigin)}
          </PebbleInspectorRow>
        )}
        {basisAdjustment !== undefined && (
          <PebbleInspectorRow label={t('transactionList.inspector.basisAdjustment')}>
            {basisAdjustment === null ? (
              t('transactionList.inspector.basisAdjustmentUnknown')
            ) : (
              <RowMoney
                amount={basisAdjustment}
                currencyCode={amountCurrency}
                defaultCurrency={defaultCurrency}
                formatCurrency={
                  isBasisAdjustment(tx.action)
                    ? (amount, code) => signedAmount(amount, (value) => formatCurrency(value, code))
                    : formatCurrency
                }
              />
            )}
          </PebbleInspectorRow>
        )}
        {chargeLines.map((line, index) => {
          const kind = line.kind === 'TAX' ? t('charges.kindTax') : t('charges.kindFee');
          const detail = line.category?.name ?? line.memo ?? null;
          return (
            <PebbleInspectorRow
              key={line.id ?? index}
              label={detail ? t('transactionList.inspector.chargeLine', { kind, detail }) : kind}
            >
              <RowMoney
                amount={Number(line.amount) || 0}
                currencyCode={commissionCurrency}
                defaultCurrency={defaultCurrency}
                formatCurrency={formatCurrency}
              />
            </PebbleInspectorRow>
          );
        })}
        {chargeLines.length > 1 && (
          <PebbleInspectorRow label={t('transactionList.chargesColumn')}>
            <InvestmentChargesValue tx={tx} formatCurrency={formatCurrency} defaultCurrency={defaultCurrency} />
          </PebbleInspectorRow>
        )}
        {tx.incomeCategory?.name && (
          <PebbleInspectorRow label={t('transactionList.incomeCategoryTitle')}>
            {tx.incomeCategory.name}
          </PebbleInspectorRow>
        )}
        {accruedInterest !== null && (
          <PebbleInspectorRow label={t('transactionList.inspector.accruedInterest')}>
            <RowMoney
              amount={accruedInterest}
              currencyCode={amountCurrency}
              defaultCurrency={defaultCurrency}
              formatCurrency={formatCurrency}
            />
          </PebbleInspectorRow>
        )}
        <PebbleInspectorRow label={tTx('list.header.status')}>
          <StatusCellButton
            status={tx.status}
            dense={false}
            onCycle={() => onCycleStatus(tx)}
            disabled={tx.account?.isClosed === true}
          />
        </PebbleInspectorRow>
        {tx.description && (
          <PebbleInspectorRow label={t('transactionList.inspector.description')}>
            <LinkifiedText text={tx.description} />
          </PebbleInspectorRow>
        )}
      </dl>
      {showActions && (
        <div className="flex flex-wrap gap-2">
          {onEdit && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => onEdit(tx)}>
              {tc('actions.edit')}
            </button>
          )}
          {onDuplicate && (
            <button type="button" className={PEBBLE_INSPECTOR_PILL} onClick={() => onDuplicate(tx)}>
              {tc('actions.duplicate')}
            </button>
          )}
          {onDeleteClick && (
            <button type="button" className={PEBBLE_INSPECTOR_DELETE_PILL} onClick={() => onDeleteClick(tx)}>
              {tc('actions.delete')}
            </button>
          )}
        </div>
      )}
    </PebbleInspectorAside>
  );
}
