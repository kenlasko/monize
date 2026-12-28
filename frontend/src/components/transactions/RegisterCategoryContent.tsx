'use client';

import { useTranslations } from 'next-intl';
import { ACTION_LABEL_KEYS } from '@/components/securities/detail/bond-labels';
import { figuresUnknown, unknownPairs } from '@/components/budgets/utils/line-completeness';
import { CategoryPill } from '@/components/transactions/CategoryPill';
import { Badge } from '@/components/ui/Badge';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { useBudgetPartialReason } from '@/hooks/useBudgetPartialReason';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DensityLevel } from '@/hooks/useTableDensity';
import { transferDirection } from '@/lib/transfer-label';
import type { CategoryBudgetStatus } from '@/types/budget';
import type { Transaction, TransactionSplit } from '@/types/transaction';

/** Folio's category is plain text with the room to name the whole "Parent: Child". */
export const LEDGER_CATEGORY_MAX_WIDTH = 'max-w-[24rem]';

/** The capsule's room for "Parent: Child". */
export const CAPSULE_CATEGORY_MAX_WIDTH =
  'max-w-[240px] @min-[900px]:@max-[1180px]:max-w-[170px]';

function describeInvestmentSplit(
  split: TransactionSplit,
  uncategorizedLabel: string,
  actionLabel: (action: string) => string,
): string {
  const inv = split.investmentTransaction;
  if (!inv) return uncategorizedLabel;
  const action = actionLabel(inv.action);
  const symbol = inv.security?.symbol;
  return symbol ? `${action}: ${symbol}` : action;
}

/**
 * What a split line is, as the register names it: the transfer account with
 * the arrow its own sign points, the investment action and symbol, or the
 * category's full "Parent: Child" path, else Uncategorized. One answer for the
 * Normal row's inline lines and the Compact / Dense tooltip.
 */
function splitLineLabel(
  split: TransactionSplit,
  uncategorizedLabel: string,
  actionLabel: (action: string) => string,
  categoryLabelMap: Map<string, string> | undefined,
): string {
  if (split.transferAccount) {
    return transferDirection(split.amount) === 'to'
      ? `\u2192 ${split.transferAccount.name}`
      : `${split.transferAccount.name} \u2192`;
  }
  if (split.investmentTransaction) {
    return describeInvestmentSplit(split, uncategorizedLabel, actionLabel);
  }
  return (
    (split.category ? (categoryLabelMap?.get(split.category.id) ?? split.category.name) : '') ||
    uncategorizedLabel
  );
}

/** A split line's amount as a number, or null when the payload did not carry one. */
function splitLineAmount(split: TransactionSplit): number | null {
  const raw: unknown = split.amount;
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export interface RegisterCategoryContentProps {
  transaction: Transaction;
  density: DensityLevel;
  /** The plain-text ledger form (Folio, Money) instead of the filled capsule. */
  ledger: boolean;
  categoryColorMap?: Map<string, string | null>;
  categoryIconMap?: Map<string, string | null>;
  categoryLabelMap?: Map<string, string>;
  budgetStatusMap?: Record<string, CategoryBudgetStatus>;
  onCategoryClick?: (categoryId: string) => void;
  onTransferClick?: (linkedAccountId: string, linkedTransactionId: string) => void;
}

/**
 * What a register row says it is: the investment badge, the transfer chip
 * (with any category beside it), the split pill and its lines, or the
 * category with its budget dot. Shared by the standard row's Category cell
 * and the Money row's category line; the caller owns the cell.
 */
export function RegisterCategoryContent({
  transaction,
  density,
  ledger,
  categoryColorMap,
  categoryIconMap,
  categoryLabelMap,
  budgetStatusMap,
  onCategoryClick,
  onTransferClick,
}: RegisterCategoryContentProps) {
  const t = useTranslations('transactions');
  const tb = useTranslations('budgets');
  const tInv = useTranslations('investments');
  // An investment split names its action by the investment screens' own label.
  const investmentActionLabel = (action: string): string => {
    const key = ACTION_LABEL_KEYS[action];
    return key === undefined ? action : tInv(`transactionList.${key}`);
  };
  const partialReasonOf = useBudgetPartialReason();
  const { formatCurrency, formatPercent } = useNumberFormat();
  const categoryColor = transaction.category
    ? (categoryColorMap?.get(transaction.category.id) ?? transaction.category.color)
    : null;
  const categoryIcon = transaction.category
    ? (categoryIconMap?.get(transaction.category.id) ?? transaction.category.icon)
    : null;
  const categoryPillName = transaction.category
    ? (categoryLabelMap?.get(transaction.category.id) ?? transaction.category.name)
    : '';
  const ledgerMaxWidth = ledger ? LEDGER_CATEGORY_MAX_WIDTH : CAPSULE_CATEGORY_MAX_WIDTH;

  return (
    <>
    {transaction.linkedInvestmentTransactionId ? (
      <Badge variant="green">{t('list.row.investmentLabel')}</Badge>
    ) : transaction.isTransfer ? (
      // A transfer shows where the money moved (the linked-account arrow
      // chip). When it also carries a spending category (e.g. a monthly
      // investment contribution surfaced in the category breakdown), show
      // the category chip alongside the arrow so the assigned category is
      // visible, not hidden behind the transfer chip.
      <span className="inline-flex items-center gap-1 flex-wrap">
        {transaction.category && (
          <CategoryPill
            ledger={ledger}
            name={categoryPillName}
            color={categoryColor}
            icon={categoryIcon}
            density={density}
            maxWidthClass={ledgerMaxWidth}
            title={
              onCategoryClick
                ? t('list.row.filterByCategory', { name: categoryPillName })
                : undefined
            }
            onClick={
              onCategoryClick
                ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                : undefined
            }
          />
        )}
        {onTransferClick && transaction.linkedTransaction?.account?.id && transaction.linkedTransactionId ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onTransferClick(transaction.linkedTransaction!.account!.id, transaction.linkedTransactionId!);
            }}
            className={`ui-register-chip inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] hover:bg-blue-200 dark:hover:bg-blue-800 transition-colors ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}
            title={t('list.row.viewInAccountTitle', { name: transaction.linkedTransaction.account.name })}
          >
            {transferDirection(transaction.amount) === 'to'
              ? `\u2192 ${transaction.linkedTransaction.account.name}`
              : `${transaction.linkedTransaction.account.name} \u2192`}
          </button>
        ) : (
          <span
            className={`ui-register-chip inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 truncate max-w-[160px] ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}
            title={transaction.linkedTransaction?.account?.name
              ? t('list.row.transferTitle', { direction: transferDirection(transaction.amount), name: transaction.linkedTransaction.account.name })
              : t('list.row.transfer')}
          >
            {transaction.linkedTransaction?.account?.name
              ? (transferDirection(transaction.amount) === 'to'
                  ? `\u2192 ${transaction.linkedTransaction.account.name}`
                  : `${transaction.linkedTransaction.account.name} \u2192`)
              : t('list.row.transfer')}
          </span>
        )}
      </span>
    ) : transaction.isSplit ? (
      <div>
        {(() => {
          const pill = (
            <span className={`ui-register-chip inline-flex text-xs leading-5 font-semibold rounded-full bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 ${density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'}`}>
              {transaction.splits
                ? t('list.row.splitWithCount', { count: transaction.splits.length })
                : t('list.row.split')}
            </span>
          );
          // Normal lists the lines under the pill; Compact and Dense keep
          // the row to one line, so the pill opens them as a tooltip.
          if (density === 'normal' || !transaction.splits || transaction.splits.length === 0) {
            return pill;
          }
          const lines = transaction.splits.map((split) => {
            const amount = splitLineAmount(split);
            const args = {
              label: splitLineLabel(split, t('list.row.uncategorized'), investmentActionLabel, categoryLabelMap),
              amount: amount === null
                ? t('list.row.splitAmountUnknown')
                : formatCurrency(amount, transaction.currencyCode),
            };
            return split.memo
              ? t('list.row.splitTooltipLineMemo', { ...args, memo: split.memo })
              : t('list.row.splitTooltipLine', args);
          });
          return (
            <InfoTooltip
              usePortal
              multiline
              trigger={pill}
              text={[
                t('list.row.splitTooltipHeading', { count: transaction.splits.length }),
                ...lines,
              ].join('\n')}
            />
          );
        })()}
        {density === 'normal' && transaction.splits && transaction.splits.length > 0 && (
          <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
            {[...transaction.splits]
              .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)))
              .slice(0, 3)
              .map((split, idx) => {
              const label = splitLineLabel(split, t('list.row.uncategorized'), investmentActionLabel, categoryLabelMap);
              return (
              <div key={split.id || idx} className="truncate max-w-[180px]">
                {split.transferAccount ? (
                  <span className="text-blue-600 dark:text-blue-400">
                    {label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}
                  </span>
                ) : split.investmentTransaction ? (
                  <span className="text-green-600 dark:text-green-400">
                    {label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}
                  </span>
                ) : (
                  <>{label}: {formatCurrency(Math.abs(Number(split.amount)), transaction.currencyCode)}</>
                )}
              </div>
              );
            })}
            {transaction.splits.length > 3 && (
              <div className="text-gray-400 dark:text-gray-500">{t('list.row.splitMore', { count: transaction.splits.length - 3 })}</div>
            )}
          </div>
        )}
      </div>
    ) : transaction.category ? (
      (() => {
        const budgetStatus = budgetStatusMap?.[transaction.category!.id];
        // A subcategory a parent's line includes reads that line's
        // figures, and a category no line claims reads the float's; the
        // tooltip names the line they belong to.
        const budgetLineName =
          budgetStatus?.isFloat === true
            ? tb('lineNames.float')
            : budgetStatus?.lineCategoryId !== undefined &&
                budgetStatus.lineCategoryId !== transaction.category!.id
              ? (budgetStatus.lineCategoryName ?? null)
              : null;
        // A partial figure (a row with no exchange rate) must not light an
        // over-budget or approaching-limit dot: a neutral dot says why.
        const budgetIndicator = budgetStatus && figuresUnknown(budgetStatus) && budgetStatus.budgeted > 0 ? (
          <span
            className="inline-block w-1.5 h-1.5 rounded-full ml-1 flex-shrink-0 bg-gray-400"
            title={partialReasonOf(unknownPairs(budgetStatus))}
          />
        ) : budgetStatus && budgetStatus.budgeted > 0 ? (
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ml-1 flex-shrink-0 ${
              budgetStatus.percentUsed > 100
                ? 'bg-red-500'
                : budgetStatus.percentUsed >= 80
                  ? 'bg-amber-500'
                  : ''
            }`}
            title={
              budgetStatus.percentUsed > 100
                ? t(budgetLineName ? 'list.row.overBudgetTitleIn' : 'list.row.overBudgetTitle', {
                    percent: formatPercent(budgetStatus.percentUsed, 0),
                    spent: formatCurrency(budgetStatus.spent, transaction.currencyCode),
                    budgeted: formatCurrency(budgetStatus.budgeted, transaction.currencyCode),
                    ...(budgetLineName ? { name: budgetLineName } : {}),
                  })
                : budgetStatus.percentUsed >= 80
                  ? t(budgetLineName ? 'list.row.approachingLimitTitleIn' : 'list.row.approachingLimitTitle', {
                      percent: formatPercent(budgetStatus.percentUsed, 0),
                      remaining: formatCurrency(budgetStatus.remaining, transaction.currencyCode),
                      ...(budgetLineName ? { name: budgetLineName } : {}),
                    })
                  : undefined
            }
          />
        ) : null;

        return (
          <span className="inline-flex items-center">
            <CategoryPill
              ledger={ledger}
              name={categoryPillName}
              color={categoryColor}
              icon={categoryIcon}
              density={density}
              maxWidthClass={ledgerMaxWidth}
              title={
                onCategoryClick
                  ? t('list.row.filterByCategory', { name: categoryPillName })
                  : undefined
              }
              onClick={
                onCategoryClick
                  ? (e) => { e.stopPropagation(); onCategoryClick(transaction.category!.id); }
                  : undefined
              }
            />
            {budgetIndicator}
          </span>
        );
      })()
    ) : (
      <span className="text-sm text-gray-400 dark:text-gray-500">-</span>
    )}
    </>
  );
}
