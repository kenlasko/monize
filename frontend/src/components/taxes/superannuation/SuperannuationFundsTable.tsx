'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { CARD_CLASS } from '@/components/ui/Card';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { SUPER_ROLES, type SuperFundYear } from '@/types/superannuation';

/** Whether the fund's balance can be reached yet, by the date the reader gave. */
function PreservationBadge({ fund }: { fund: SuperFundYear }) {
  const t = useTranslations('taxes.superannuation');
  const { formatDate } = useDateFormat();
  if (fund.preserved === null) return <Badge variant="gray">{t('funds.preservationUnknown')}</Badge>;
  return fund.preserved ? (
    <Badge variant="amber">{t('funds.preservedUntil', { date: formatDate(fund.preservationDate!) })}</Badge>
  ) : (
    <Badge variant="green">{t('funds.accessibleSince', { date: formatDate(fund.preservationDate!) })}</Badge>
  );
}

/** Each fund's contributions and deductions for the year, one row per fund. */
export function SuperannuationFundsTable({ funds }: { funds: SuperFundYear[] }) {
  const t = useTranslations('taxes.superannuation');
  const { formatCurrency } = useNumberFormat();
  const withTransfers = funds.filter((f) => f.uncategorisedTransfersIn.count > 0);
  return (
    <div className={`${CARD_CLASS} overflow-x-auto`}>
      <table className={TABLE_CLASS}>
        <thead>
          <tr>
            <Th>{t('funds.fund')}</Th>
            {SUPER_ROLES.map((role) => (
              <Th key={role} align="right">
                {t(`roles.${role}`)}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody className={TABLE_BODY_CLASS}>
          {funds.map((fund) => (
            <tr key={fund.fundId}>
              <Td>
                <div className="font-medium">{fund.accountName}</div>
                <div className="mt-1">
                  <PreservationBadge fund={fund} />
                </div>
              </Td>
              {SUPER_ROLES.map((role) => (
                <Td key={role} align="right">
                  {formatCurrency(fund.amounts[role], fund.currencyCode)}
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {withTransfers.length > 0 && (
        <ul className="border-t border-gray-200 dark:border-gray-700 p-4 space-y-1 text-sm text-amber-700 dark:text-amber-300">
          {withTransfers.map((fund) => (
            <li key={fund.fundId}>
              {t('funds.uncategorisedTransfers', {
                fund: fund.accountName,
                count: fund.uncategorisedTransfersIn.count,
                amount: formatCurrency(fund.uncategorisedTransfersIn.amount, fund.currencyCode),
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
