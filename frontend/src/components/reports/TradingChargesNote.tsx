'use client';

import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';

interface TradingChargesNoteProps {
  /**
   * `tradingCharges` from the server: the part of a category figure that is a
   * categorized fee or tax on a trade, so also inside a cost basis or a
   * realized gain. `null` or absent while it is unknown.
   */
  amount: number | null | undefined;
  /** The currency the figure it qualifies is in. */
  currency?: string;
  /**
   * The caller's own money formatter, already bound to the figure's currency
   * (a budget's), in place of `currency`.
   */
  format?: (amount: number) => string;
  /** The small print of a row rather than a report's note. */
  compact?: boolean;
  /** Spacing from the caller's layout, applied only when the note renders. */
  className?: string;
  /**
   * `span` inside phrasing content (a row that is itself a button), where a
   * paragraph is not allowed; it is a block either way.
   */
  as?: 'p' | 'span';
}

/**
 * The category side of a trading charge's double view
 * (`docs/specs/investment-charges.md` section 10, INV-CHARGE-006): a figure
 * that holds a categorized fee or tax on a BUY, SELL, REINVEST or
 * RETURN_OF_CAPITAL says how much of it is also inside an investment's cost
 * basis or realized gain. Renders nothing at zero or when the part is
 * unknown; {@link InvestmentGainNote} is the other side.
 */
export function TradingChargesNote({
  amount,
  currency,
  format,
  compact = false,
  className,
  as: Element = 'p',
}: TradingChargesNoteProps) {
  const t = useTranslations('common');
  const { formatCurrency } = useNumberFormat();
  if (typeof amount !== 'number' || amount === 0) return null;
  return (
    <Element
      className={`block ${compact ? 'text-xs' : 'text-sm'} text-gray-500 dark:text-gray-400${className ? ` ${className}` : ''}`}
      data-testid="trading-charges-note"
      role="note"
    >
      {t('tradingCharges.categoryNote', {
        amount: format ? format(amount) : formatCurrency(amount, currency),
      })}
    </Element>
  );
}

/**
 * The gain side of a trading charge's double view
 * (`docs/specs/investment-charges.md` section 10, INV-CHARGE-006): a fixed
 * note beside a gain, a cost basis or a fees figure saying that it is after
 * fees and taxes and that a categorized one also counts in category reports.
 */
export function InvestmentGainNote({ className }: { className?: string }) {
  const t = useTranslations('common');
  return (
    <p
      className={`text-xs text-gray-500 dark:text-gray-400${className ? ` ${className}` : ''}`}
      data-testid="investment-gain-note"
      role="note"
    >
      {t('tradingCharges.gainNote')}
    </p>
  );
}
