'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { InvestmentTransaction } from '@/types/investment';
import { rowBasisAdjustment, signedAmount } from '@/lib/basis-adjustment';
import { cashDistributionGross, isBasisAdjustment, isCashDistribution } from '@/lib/investment-actions';
import { transactionNeedsChargeReview } from '@/lib/investment-charges';
import { rowAmountCurrency, rowCommissionCurrency } from '@/lib/investment-row-currency';
import { useOptionLegOrigin, type OptionLegOrigin } from '@/components/investments/linked-investment-rows';
import { sumMoney } from '@/lib/format';

type FormatCurrency = (amount: number, currencyCode?: string, fractionDigits?: number) => string;

interface ChargeGroup {
  count: number;
  amount: number;
}

/**
 * A row's fees and taxes, grouped by kind. A row whose response names no lines
 * but carries a positive commission (a backend that predates charge lines) is
 * one fee of that commission, the shape the form opens it as.
 */
export function investmentChargeGroups(
  tx: Pick<InvestmentTransaction, 'charges' | 'commission'>,
): { fees: ChargeGroup; taxes: ChargeGroup } {
  const lines =
    tx.charges && tx.charges.length > 0
      ? tx.charges
      : Number(tx.commission) > 0
        ? [{ kind: 'FEE' as const, amount: Number(tx.commission) }]
        : [];
  const group = (kind: 'FEE' | 'TAX'): ChargeGroup => {
    const of = lines.filter((line) => line.kind === kind);
    return { count: of.length, amount: sumMoney(of.map((line) => Number(line.amount) || 0), 8) };
  };
  return { fees: group('FEE'), taxes: group('TAX') };
}

/** "From exercise of {option}": what the marker on an exercise's stock row says. */
export function optionLegMarkerText(
  t: (key: string, values?: Record<string, string>) => string,
  origin: OptionLegOrigin,
): string {
  if (origin.kind === 'employeeExercise') return t('transactionList.fromEmployeeExercise');
  if (origin.option && origin.kind === 'exercise') return t('transactionList.fromExercise', { option: origin.option });
  if (origin.option && origin.kind === 'assignment') return t('transactionList.fromAssignment', { option: origin.option });
  return t('transactionList.fromOptionLeg');
}

/**
 * What a brokerage register row says about its fees, taxes and income
 * (`docs/specs/investment-charges.md` section 13): a Fee pill and a Tax pill,
 * each with its count and amount; the gross a distribution paid before them;
 * its income category; and the migration's review marker (spec 11.3). Read by
 * the tier row, the phone card and the Pebble row, so the three layouts say the
 * same thing. Renders nothing for a row that has none of them.
 *
 * Amounts are in the row's own commission currency, never the reader's; a row
 * whose currency is unknown shows the counts and names no amount.
 */
export function InvestmentChargePills({
  tx,
  formatCurrency,
  className = '',
  reviewOnly = false,
  hideCharges = false,
}: {
  tx: InvestmentTransaction;
  formatCurrency: FormatCurrency;
  className?: string;
  /**
   * Only the review marker, and the change of a cost basis adjustment: a
   * Compact or Dense row has no second line for the pills, but a row left for
   * review is marked at every density, and an adjustment's total and shares
   * are both zero, so the change is the only figure it has.
   */
  reviewOnly?: boolean;
  /**
   * Leave out the Fee and Tax pills: the layout already has a fees/taxes
   * column, so the pills would say the same thing twice.
   */
  hideCharges?: boolean;
}) {
  const t = useTranslations('investments');
  const { fees, taxes } = investmentChargeGroups(tx);
  const currency = rowCommissionCurrency(tx);
  const amountText = (amount: number) => (currency ? formatCurrency(amount, currency) : '');
  const showsGross = isCashDistribution(tx.action) && fees.count + taxes.count > 0;
  const gross = tx.grossAmount ?? cashDistributionGross(tx);
  const incomeCategory = tx.incomeCategory?.name;
  const needsReview = transactionNeedsChargeReview(tx);
  const legOrigin = useOptionLegOrigin(tx);
  // An adjustment's own change, or the premium an exercise or assignment
  // carried into this stock row: null is unknown (the option's own basis was),
  // a number is known, undefined is a row that has none.
  const basisAdjustment = rowBasisAdjustment(tx, legOrigin?.hasBasis);
  const basisCurrency = rowAmountCurrency(tx);
  // An adjustment goes either way, so its sign is always written.
  const signed = isBasisAdjustment(tx.action);
  const basisAmount = (amount: number) => {
    if (!basisCurrency) return '';
    const format = (value: number) => formatCurrency(value, basisCurrency);
    return signed ? signedAmount(amount, format) : format(amount);
  };
  const basisPill =
    basisAdjustment === undefined ? null : (
      <Badge variant="gray" data-testid="basis-adjustment-pill" className={reviewOnly ? className : undefined}>
        {basisAdjustment === null
          ? t('transactionList.basisAdjustmentUnknown')
          : t('transactionList.basisAdjustmentPill', { amount: basisAmount(basisAdjustment) })}
      </Badge>
    );

  if (reviewOnly) {
    if (signed) return basisPill;
    return needsReview ? (
      <Badge
        variant="amber"
        title={t('transactionList.chargesReviewTitle')}
        data-testid="investment-charge-review-mark"
        className={className}
      >
        {t('transactionList.chargesReview')}
      </Badge>
    ) : null;
  }

  const showCharges = !hideCharges;
  if (
    (!showCharges || (fees.count === 0 && taxes.count === 0)) &&
    !incomeCategory &&
    !needsReview &&
    legOrigin === null &&
    basisAdjustment === undefined
  ) {
    return null;
  }

  return (
    <span
      data-testid="investment-charge-pills"
      className={`flex flex-wrap items-center gap-1 ${className}`}
    >
      {legOrigin !== null && (
        <Badge variant="amber" data-testid="option-leg-marker" className="whitespace-normal">
          {optionLegMarkerText(t, legOrigin)}
        </Badge>
      )}
      {basisPill}
      {incomeCategory && (
        <Badge variant="blue" title={t('transactionList.incomeCategoryTitle')}>
          {incomeCategory}
        </Badge>
      )}
      {showsGross && (
        <Badge variant="gray">{t('transactionList.grossPill', { amount: amountText(gross) })}</Badge>
      )}
      {showCharges && fees.count > 0 && (
        <Badge variant="gray">
          {t('transactionList.feePill', { count: fees.count, amount: amountText(fees.amount) })}
        </Badge>
      )}
      {showCharges && taxes.count > 0 && (
        <Badge variant="purple">
          {t('transactionList.taxPill', { count: taxes.count, amount: amountText(taxes.amount) })}
        </Badge>
      )}
      {needsReview && (
        <Badge variant="amber" title={t('transactionList.chargesReviewTitle')}>
          {t('transactionList.chargesReview')}
        </Badge>
      )}
    </span>
  );
}
