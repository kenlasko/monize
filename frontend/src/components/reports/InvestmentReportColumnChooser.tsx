'use client';

import { useMemo } from 'react';
import {
  INVESTMENT_REPORT_COLUMNS,
  investmentColumnLabel,
  investmentColumnDescription,
} from '@/types/investment-report';
import { useTranslations } from 'next-intl';
import { useDragReorder, dropIndicatorClass } from '@/hooks/useDragReorder';

interface InvestmentReportColumnChooserProps {
  /** Ordered selected column keys. */
  value: string[];
  onChange: (columns: string[]) => void;
}

/**
 * Lets the user pick which MS Money-style columns appear in the report and the
 * order they appear in. Columns are added from the available list, removed with
 * the ✕, and reordered by dragging.
 */
export function InvestmentReportColumnChooser({
  value,
  onChange,
}: InvestmentReportColumnChooserProps) {
  const t = useTranslations('reports');

  const available = useMemo(
    () => INVESTMENT_REPORT_COLUMNS.filter((c) => !value.includes(c.key)),
    [value],
  );

  const add = (key: string) => onChange([...value, key]);
  const remove = (key: string) => onChange(value.filter((c) => c !== key));

  const moveColumn = (from: number, to: number) => {
    const next = [...value];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const { dragIndex, rowProps, dropIndicator } = useDragReorder(moveColumn);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* Selected (ordered, drag to reorder) */}
      <div>
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('columnChooser.selectedColumns', { count: value.length })}
        </div>
        <ul className="border border-gray-200 dark:border-gray-700 rounded-md divide-y divide-gray-200 dark:divide-gray-700 max-h-96 overflow-auto">
          {value.length === 0 && (
            <li className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
              {t('columnChooser.addAtLeastOne')}
            </li>
          )}
          {value.map((key, index) => {
            const label = investmentColumnLabel(t, key);
            return (
              <li
                key={key}
                data-testid={`selected-${key}`}
                {...rowProps(index)}
                className={`flex items-center gap-2 px-3 py-2 text-sm cursor-grab ${
                  dragIndex === index ? 'opacity-50' : ''
                } ${dropIndicatorClass(dropIndicator(index, value.length))}`}
              >
                <span aria-hidden="true" className="select-none text-gray-400">
                  ⠿
                </span>
                <span className="flex-1 text-gray-900 dark:text-gray-100">
                  {label}
                </span>
                <button
                  type="button"
                  aria-label={t('investmentReportLabels.removeColumn', { column: label })}
                  onClick={() => remove(key)}
                  className="text-gray-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {t('columnChooser.dragToReorder')}
        </p>
      </div>

      {/* Available */}
      <div>
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('columnChooser.availableColumns', { count: available.length })}
        </div>
        <ul className="border border-gray-200 dark:border-gray-700 rounded-md divide-y divide-gray-200 dark:divide-gray-700 max-h-96 overflow-auto">
          {available.length === 0 && (
            <li className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
              {t('columnChooser.allColumnsSelected')}
            </li>
          )}
          {available.map((col) => (
            <li key={col.key} className="flex items-start gap-2 px-3 py-2 text-sm">
              <button
                type="button"
                aria-label={t('investmentReportLabels.addColumn', { column: investmentColumnLabel(t, col.key) })}
                onClick={() => add(col.key)}
                className="mt-0.5 text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-medium leading-none"
              >
                +
              </button>
              <div className="flex-1">
                <div className="text-gray-900 dark:text-gray-100">{investmentColumnLabel(t, col.key)}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {investmentColumnDescription(t, col.key)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
