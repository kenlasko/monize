import { useTranslations } from 'next-intl';
import { CAPTION_CLASS, CellLabel, TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { AllocationBreakdownItem, AllocationView } from '@/types/investment';

const HEADER_CLASS =
  'px-4 py-2 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider';

// Below `sm` a row is a two-column card: the name across it, then the figures
// two to a line. From `sm` up it is the ordinary table row.
const ROW_CLASS =
  'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-3 sm:table-row sm:p-0';
const NAME_CLASS =
  'col-span-2 min-w-0 p-0 text-sm break-words text-gray-900 dark:text-gray-100 sm:table-cell sm:px-4 sm:py-2 sm:pl-10';
const FIGURE_CLASS =
  'p-0 text-xs whitespace-nowrap text-gray-600 dark:text-gray-400 sm:table-cell sm:px-4 sm:py-2 sm:text-right sm:text-sm';

interface AllocationItemTableProps {
  view: AllocationView;
  items: readonly AllocationBreakdownItem[];
  currencyCode: string;
  /** Names the table for a screen reader: the slice it belongs to. */
  label: string;
}

/**
 * What makes up one slice of the Asset Allocation report. By security the rows
 * are whole accounts, so the full value and percentage counted, which only say
 * something of a split security, are left out.
 */
export function AllocationItemTable({ view, items, currencyCode, label }: AllocationItemTableProps) {
  const t = useTranslations('reports');
  const { formatCurrency, formatPercent } = useNumberFormat();
  const showsPortion = view !== 'security';

  const columns: { key: string; label: string; value: (item: AllocationBreakdownItem) => string }[] = [
    {
      key: 'value',
      label: showsPortion ? t('assetAllocation.colPortion') : t('assetAllocation.colValue'),
      value: (item) => formatCurrency(item.value, currencyCode),
    },
    {
      key: 'ofSlice',
      label: t('assetAllocation.colShareOfSlice'),
      value: (item) => (item.percentageOfSlice === null ? '-' : formatPercent(item.percentageOfSlice, 1)),
    },
    {
      key: 'ofPortfolio',
      label: t('assetAllocation.colShareOfPortfolio'),
      value: (item) => formatPercent(item.percentageOfPortfolio, 1),
    },
    ...(showsPortion
      ? [
          {
            key: 'fullValue',
            label: t('assetAllocation.colFullValue'),
            value: (item: AllocationBreakdownItem) => formatCurrency(item.fullValue, currencyCode),
          },
          {
            key: 'counted',
            label: t('assetAllocation.colCounted'),
            value: (item: AllocationBreakdownItem) => formatPercent(item.weightPercent, 1),
          },
        ]
      : []),
  ];

  return (
    <div className="overflow-x-auto">
      <table role="table" aria-label={label} className="block min-w-full sm:table">
        <thead role="rowgroup" className="hidden sm:table-header-group">
          <tr role="row">
            <th role="columnheader" scope="col" className={`${HEADER_CLASS} pl-10 text-left`}>
              {showsPortion ? t('assetAllocation.colSecurity') : t('assetAllocation.colAccount')}
            </th>
            {columns.map((column) => (
              <th key={column.key} role="columnheader" scope="col" className={`${HEADER_CLASS} text-right`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody
          role="rowgroup"
          className={`block ${TABLE_BODY_CLASS} sm:table-row-group`}
        >
          {items.map((item) => (
            <tr key={`${item.kind}:${item.id}`} role="row" className={ROW_CLASS}>
              <td role="cell" className={NAME_CLASS}>
                {item.symbol && <span className="font-medium">{item.symbol} </span>}
                <span className={item.symbol ? 'text-gray-500 dark:text-gray-400' : undefined}>{item.name}</span>
                {item.reason && (
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {t(`assetAllocation.reasons.${item.reason}`)}
                  </span>
                )}
              </td>
              {columns.map((column) => (
                <td key={column.key} role="cell" className={FIGURE_CLASS}>
                  <CellLabel className={CAPTION_CLASS}>{column.label}</CellLabel>
                  {column.value(item)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
