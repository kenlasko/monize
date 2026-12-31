'use client';

import { useTranslations } from 'next-intl';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import { balanceLabelKey } from '@/lib/running-balance';
import type { TransactionSort, TransactionSortField } from '@/lib/transaction-sort';
import type { StartingBalanceBasis } from '@/types/transaction';
import { CompactDatesToggle, RegisterHeader } from '../register-header';
import { registerColumnClass } from '../register-columns';
import { MONEY_REGISTER_HEAD_CELL } from './money-register';

const HEAD = `${MONEY_REGISTER_HEAD_CELL} text-xs font-medium`;

/**
 * The Money register's header row, in Microsoft Money's order: Num, Date,
 * Payee (with Category and Memo under it in "All Details"), C, Payment,
 * Deposit, Balance, then Monize's row actions. A register of more than one
 * account leads with Account, as Money's all-accounts view did; like the
 * standard register's, that column is structural, never hidden. Each sortable column sorts as
 * it does in the standard register; Num and C keep the long-press "Hide
 * column" sheet of the columns they are.
 */
export function MoneyRegisterHead({
  allDetails,
  showAccount,
  hidden,
  showRunningBalance,
  balanceBasis,
  sort,
  onSortChange,
  headerHandlers,
  selectionMode,
  isAllOnPageSelected,
  onToggleAllOnPage,
  compactDates,
  onToggleCompactDates,
}: {
  allDetails: boolean;
  /** The register spans more than one account (`!isSingleAccountView`). */
  showAccount: boolean;
  hidden: ReadonlySet<string>;
  showRunningBalance: boolean;
  balanceBasis?: StartingBalanceBasis;
  sort?: TransactionSort;
  onSortChange?: (field: TransactionSortField) => void;
  headerHandlers: (id: string) => LongPressRowHandlers | undefined;
  selectionMode?: boolean;
  isAllOnPageSelected?: boolean;
  onToggleAllOnPage?: () => void;
  compactDates: boolean;
  onToggleCompactDates: () => void;
}) {
  const t = useTranslations('transactions');
  const shows = (id: string) => !hidden.has(id);
  return (
    <tr>
      {selectionMode && (
        <th className={`${HEAD} w-8 text-center`}>
          <input
            type="checkbox"
            checked={isAllOnPageSelected || false}
            onChange={() => onToggleAllOnPage?.()}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus-visible:ring-blue-500 h-4 w-4 cursor-pointer align-middle"
          />
        </th>
      )}
      {showAccount && (
        <RegisterHeader field="account" sort={sort} onSortChange={onSortChange} className={`${HEAD} text-left`}>
          {t('list.header.account')}
        </RegisterHeader>
      )}
      {shows('refNumber') && (
        <RegisterHeader
          field="refNumber"
          sort={sort}
          onSortChange={onSortChange}
          className={`${HEAD} ui-money-col-num text-left`}
          pressHandlers={headerHandlers('refNumber')}
        >
          {t('list.header.num')}
        </RegisterHeader>
      )}
      <RegisterHeader
        field="date"
        sort={sort}
        onSortChange={onSortChange}
        className={`${HEAD} ui-money-col-date text-left`}
        controls={
          <CompactDatesToggle
            active={compactDates}
            onToggle={onToggleCompactDates}
            label={t('list.dateDisplay.toggleLabel')}
            title={t('list.dateDisplay.toggleTitle')}
          />
        }
      >
        {t('list.header.date')}
      </RegisterHeader>
      <RegisterHeader
        field="payee"
        sort={sort}
        onSortChange={onSortChange}
        className={`${HEAD} ui-register-payee text-left`}
      >
        {allDetails ? t('list.header.payeeDetails') : t('list.header.payee')}
      </RegisterHeader>
      {shows('status') && (
        <RegisterHeader
          field="status"
          sort={sort}
          onSortChange={onSortChange}
          align="center"
          className={`${HEAD} text-center`}
          pressHandlers={headerHandlers('status')}
          controls={<InfoTooltip text={t('list.header.statusHelp')} usePortal learnMore="transactionStatus" />}
        >
          <span title={t('list.header.status')}>{t('list.header.statusShort')}</span>
        </RegisterHeader>
      )}
      {(['payment', 'deposit'] as const).map((kind) => (
        <RegisterHeader
          key={kind}
          field="amount"
          sort={sort}
          onSortChange={onSortChange}
          align="right"
          className={`${HEAD} ui-register-money ui-money-col-amount text-right`}
        >
          {t(`list.header.${kind}`)}
        </RegisterHeader>
      ))}
      {showRunningBalance && (
        <th className={`${HEAD} ui-register-money ui-register-balance text-right`}>{t(balanceLabelKey(balanceBasis))}</th>
      )}
      <th className={`${HEAD} text-right ${registerColumnClass('actions')} sticky right-0`}>{t('list.header.actions')}</th>
    </tr>
  );
}

/** How many columns the Money register draws, for a full-width row's colSpan. */
export function moneyRegisterColumnCount({
  showAccount,
  hidden,
  showRunningBalance,
  selectionMode,
}: {
  showAccount: boolean;
  hidden: ReadonlySet<string>;
  showRunningBalance: boolean;
  selectionMode?: boolean;
}): number {
  // Date, Payee, Payment, Deposit and Actions always; the rest when drawn.
  return 5
    + (selectionMode ? 1 : 0)
    + (showAccount ? 1 : 0)
    + (hidden.has('refNumber') ? 0 : 1)
    + (hidden.has('status') ? 0 : 1)
    + (showRunningBalance ? 1 : 0);
}
