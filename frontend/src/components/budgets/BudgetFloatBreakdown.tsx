'use client';

import { useTranslations } from 'next-intl';
import { Card, HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { TABLE_CLASS, TABLE_BODY_CLASS, Th, Td } from '@/components/ui/Table';
import { activateOnKey, INTERACTIVE_ROW_FOCUS_CLASS } from '@/components/ui/interactive-row';
import { useLongPress } from '@/hooks/useLongPress';
import { useBudgetPartialReason } from '@/hooks/useBudgetPartialReason';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import type { CategoryBreakdown, FloatBreakdownRow } from '@/types/budget';

/** The card's heading, which the float's row in Category Budgets scrolls to. */
export const FLOAT_BREAKDOWN_HEADING_ID = 'budget-float-breakdown-heading';

interface BudgetFloatBreakdownProps {
  /** The summary's float line; nothing renders without one. */
  floatLine: CategoryBreakdown | undefined;
  formatCurrency: (amount: number) => string;
  /** Opens the period's transactions in a category, `null` for uncategorized. */
  onCategoryClick?: (categoryId: string | null) => void;
}

/**
 * Where the float went: the float line's actual by category, as the server
 * read it in the same pass as the line's figure. Nothing here is summed.
 */
export function BudgetFloatBreakdown({
  floatLine,
  formatCurrency,
  onCategoryClick,
}: BudgetFloatBreakdownProps) {
  const t = useTranslations('budgets');
  const partialReason = useBudgetPartialReason();
  const open = (row: FloatBreakdownRow) => onCategoryClick?.(row.categoryId);
  const { getRowHandlers } = useLongPress({
    onClick: open,
    onLongPress: open,
    enabled: onCategoryClick !== undefined,
  });

  if (floatLine?.isFloat !== true) return null;
  const rows = floatLine.floatBreakdown ?? [];
  const skipped = floatLine.floatSkippedInflows ?? 0;
  const clickable = onCategoryClick !== undefined;

  return (
    <Card as="section" padding="md" aria-labelledby={FLOAT_BREAKDOWN_HEADING_ID}>
      <div className="flex items-center gap-1 mb-4">
        <h2
          id={FLOAT_BREAKDOWN_HEADING_ID}
          className="text-lg font-semibold text-gray-900 dark:text-gray-100"
        >
          {t('floatBreakdown.title')}
        </h2>
        <InfoTooltip text={t('floatBreakdown.tooltip')} learnMore="budgetFloat" />
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('floatBreakdown.empty')}</p>
      ) : (
        <table className={`${TABLE_CLASS} w-full`}>
          <thead>
            <tr>
              <Th>{t('floatBreakdown.category')}</Th>
              <Th align="right">{t('floatBreakdown.spent')}</Th>
            </tr>
          </thead>
          <tbody className={TABLE_BODY_CLASS}>
            {rows.map((row) => (
              <tr
                key={row.categoryId ?? 'uncategorized'}
                {...(clickable
                  ? {
                      ...getRowHandlers(row),
                      tabIndex: 0,
                      onKeyDown: activateOnKey(() => open(row)),
                      className: `cursor-pointer ${HOVER_ROW_ON_CARD} ${INTERACTIVE_ROW_FOCUS_CLASS}`,
                    }
                  : {})}
              >
                <Td>{row.categoryName ?? t('floatBreakdown.uncategorized')}</Td>
                <Td align="right">
                  {row.spent === null ? (
                    <UnknownAmount reasonText={partialReason(row.missingRatePairs)} />
                  ) : (
                    formatCurrency(row.spent)
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {skipped > 0 && (
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">
          {t('floatBreakdown.skippedInflows', { count: skipped })}
        </p>
      )}
    </Card>
  );
}
