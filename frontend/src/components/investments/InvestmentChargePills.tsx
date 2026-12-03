'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { InvestmentTransaction } from '@/types/investment';
import { cashDistributionGross, isCashDistribution } from '@/lib/investment-actions';
import { transactionNeedsChargeReview } from '@/lib/investment-charges';
import { rowCommissionCurrency } from '@/lib/investment-row-currency';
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
   * Only the review marker: a Compact or Dense row has no second line for the
   * pills, but a row left for review is marked at every density.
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

  if (reviewOnly) {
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
  if ((!showCharges || (fees.count === 0 && taxes.count === 0)) && !incomeCategory && !needsReview) return null;

  return (
    <span
      data-testid="investment-charge-pills"
      className={`flex flex-wrap items-center gap-1 ${className}`}
    >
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
