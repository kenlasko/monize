'use client';

import { useTranslations } from 'next-intl';
import { XMarkIcon } from '@heroicons/react/20/solid';

interface FilterChipProps {
  /** The filter's name: "Category". */
  label: string;
  /** What it is set to: "Food: Groceries +1". */
  value: string;
  /** Every name `value` is short for. */
  full?: string;
  /** Open the filter to change it; omitted for one only a link can set. */
  onEdit?: () => void;
  onRemove: () => void;
}

/**
 * One applied filter: its name and value, which open it, and a button that
 * takes it off. One chip per filter, however many values it holds, so the row
 * stays short and always names what each value belongs to.
 */
export function FilterChip({ label, value, full, onEdit, onRemove }: FilterChipProps) {
  const t = useTranslations('common');
  const text = (
    <span className="flex min-w-0 items-baseline gap-1">
      <span className="shrink-0 text-gray-600 dark:text-gray-300">
        {t('filters.chipLabel', { label })}
      </span>{' '}
      <span className="truncate font-medium text-gray-900 dark:text-gray-100">{value}</span>
    </span>
  );
  const body = 'flex min-w-0 items-center rounded-l-md pl-2.5 pr-1.5 text-sm whitespace-nowrap';
  return (
    <li className="inline-flex h-11 max-w-72 shrink-0 rounded-md border border-blue-200 bg-blue-50 sm:h-8 dark:border-blue-800 dark:bg-blue-900/30">
      {onEdit ? (
        <button
          type="button"
          onClick={onEdit}
          title={t('filters.labelled', { label: t('filters.edit', { label }), value: full ?? value })}
          className={`${body} hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-blue-900/60`}
        >
          {text}
        </button>
      ) : (
        <span className={body} title={full ?? value}>
          {text}
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('filters.remove', { label })}
        title={t('filters.remove', { label })}
        className="flex w-9 shrink-0 items-center justify-center rounded-r-md text-gray-500 hover:bg-blue-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:w-7 dark:text-gray-400 dark:hover:bg-blue-900/60 dark:hover:text-gray-100"
      >
        <XMarkIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}
