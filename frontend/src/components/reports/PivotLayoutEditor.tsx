'use client';

import { useId, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { isSamePivotAxis } from '@/lib/pivot-table';
import { PivotPercentOf, PivotSortBy, type PivotAxisConfig, type PivotSortDirection } from '@/types/pivot';

export interface PivotLayoutValue<F extends string> {
  rows: PivotAxisConfig<F>;
  columns: PivotAxisConfig<F>;
  percentOf?: PivotPercentOf;
  /** Only with one Tag key axis (`canReconcilePivot`). */
  reconcileAccounts?: boolean;
}

interface PivotLayoutEditorProps<F extends string> {
  value: PivotLayoutValue<F>;
  onChange: (next: PivotLayoutValue<F>) => void;
  /** The fields either axis can be grouped by, in the order offered. */
  fields: readonly F[];
  fieldLabel: (field: F) => string;
  /** The field whose headers are a tag key's values, which then needs a key. */
  tagKeyField?: F;
  /** The tag keys the reader's tags use, as they spell them (`Project`). */
  tagKeys?: readonly string[];
  /** Whether the report's measure has shares (an average has none). */
  allowPercent?: boolean;
  /** Controls of the report's own, laid out with the rest (an investment measure). */
  children?: ReactNode;
  /** What a cell of this report's table holds, under the controls. */
  help: string;
}

const SORT_CHOICES: ReadonlyArray<{ sortBy: PivotSortBy; sortDirection: PivotSortDirection }> = [
  { sortBy: PivotSortBy.LABEL, sortDirection: 'ASC' },
  { sortBy: PivotSortBy.LABEL, sortDirection: 'DESC' },
  { sortBy: PivotSortBy.TOTAL, sortDirection: 'DESC' },
  { sortBy: PivotSortBy.TOTAL, sortDirection: 'ASC' },
];

const sortValue = (axis: PivotAxisConfig<string>) =>
  `${axis.sortBy ?? PivotSortBy.LABEL}:${axis.sortDirection ?? 'ASC'}`;

/**
 * The pivot layout of a report form: a field for the rows and one for the
 * columns (with its tag key where the field needs one), how each axis is
 * ordered, the share to show, and a button that swaps the two axes
 * (docs/specs/custom-report-pivot.md section 6).
 */
export function PivotLayoutEditor<F extends string>({
  value,
  onChange,
  fields,
  fieldLabel,
  tagKeyField,
  tagKeys = [],
  allowPercent = true,
  children,
  help,
}: PivotLayoutEditorProps<F>) {
  const t = useTranslations('reports');
  const reconcileHelpId = useId();
  const fieldOptions = fields.map((field) => ({ value: field, label: fieldLabel(field) }));
  const sortOptions = SORT_CHOICES.map((choice) => ({
    value: `${choice.sortBy}:${choice.sortDirection}`,
    label: t(`pivot.sort.${choice.sortBy}_${choice.sortDirection}`),
  }));
  // A saved key no tag spells that way any more stays offered, so the
  // select shows the key the report holds rather than the first one listed.
  const tagKeyOptions = (axisKey: string | undefined) => {
    const keys =
      axisKey && !tagKeys.some((key) => key.trim().toLowerCase() === axisKey.trim().toLowerCase())
        ? [axisKey, ...tagKeys]
        : tagKeys;
    return keys.map((key) => ({ value: key, label: key }));
  };

  // The server refuses a reconciliation without its Tag key axis, so a field
  // change that takes the checkbox away takes the setting with it.
  const setAxis = (which: 'rows' | 'columns', axis: PivotAxisConfig<F>) => {
    const { reconcileAccounts, ...layout } = { ...value, [which]: axis };
    onChange(reconcileAccounts && canReconcilePivot(layout, tagKeyField) ? { ...layout, reconcileAccounts } : layout);
  };
  const setField = (which: 'rows' | 'columns', field: F) => {
    const { tagKey: _dropped, ...rest } = value[which];
    void _dropped;
    setAxis(which, field === tagKeyField ? { ...rest, field, tagKey: tagKeys[0] ?? '' } : { ...rest, field });
  };
  const setSort = (which: 'rows' | 'columns', choice: string) => {
    const [sortBy, sortDirection] = choice.split(':') as [PivotSortBy, PivotSortDirection];
    setAxis(which, { ...value[which], sortBy, sortDirection });
  };

  const sameAxes = isSamePivotAxis(value.rows, value.columns);

  const axisControls = (which: 'rows' | 'columns') => {
    const axis = value[which];
    const needsKey = axis.field === tagKeyField;
    return (
      <div className="space-y-3">
        <Select
          label={t(which === 'rows' ? 'pivot.form.rows' : 'pivot.form.columns')}
          options={fieldOptions}
          value={axis.field}
          onChange={(event) => setField(which, event.target.value as F)}
          error={sameAxes && which === 'columns' ? t('pivot.form.sameAxes') : undefined}
        />
        {needsKey &&
          (tagKeyOptions(axis.tagKey).length > 0 ? (
            <Select
              label={t('pivot.form.tagKey')}
              options={tagKeyOptions(axis.tagKey)}
              value={
                tagKeys.find((key) => key.trim().toLowerCase() === (axis.tagKey ?? '').trim().toLowerCase()) ??
                axis.tagKey ??
                ''
              }
              onChange={(event) => setAxis(which, { ...axis, tagKey: event.target.value })}
            />
          ) : (
            <p className="text-sm text-amber-700 dark:text-amber-400" role="note">
              {t('pivot.form.noTagKeys')}
            </p>
          ))}
        <Select
          label={t(which === 'rows' ? 'pivot.form.sortRows' : 'pivot.form.sortColumns')}
          options={sortOptions}
          value={sortValue(axis)}
          onChange={(event) => setSort(which, event.target.value)}
        />
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {axisControls('rows')}
        {axisControls('columns')}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          onClick={() => onChange(swapPivotLayout(value))}
        >
          {t('pivot.swap')}
        </Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {children}
        {allowPercent && (
          <Select
            label={t('pivot.form.percentOf')}
            options={Object.values(PivotPercentOf).map((percentOf) => ({
              value: percentOf,
              label: t(`pivot.percentOf.${percentOf}`),
            }))}
            value={value.percentOf ?? PivotPercentOf.NONE}
            onChange={(event) => onChange({ ...value, percentOf: event.target.value as PivotPercentOf })}
          />
        )}
      </div>
      {canReconcilePivot(value, tagKeyField) && (
        <div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={value.reconcileAccounts ?? false}
              onChange={(event) => onChange({ ...value, reconcileAccounts: event.target.checked })}
              aria-describedby={reconcileHelpId}
              className="rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500"
            />
            <span className="text-sm text-gray-700 dark:text-gray-300">{t('pivot.form.reconcile')}</span>
          </label>
          <p id={reconcileHelpId} className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t('pivot.form.reconcileHelp')}
          </p>
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">{help}</p>
    </div>
  );
}

/**
 * The layout with rows and columns swapped. A share of the row becomes a
 * share of the column, so every figure keeps the share it had, as the
 * viewer's swap does (`transposePivot`).
 */
export function swapPivotLayout<V extends PivotLayoutValue<string>>(value: V): V {
  const percentOf =
    value.percentOf === PivotPercentOf.ROW
      ? PivotPercentOf.COLUMN
      : value.percentOf === PivotPercentOf.COLUMN
        ? PivotPercentOf.ROW
        : value.percentOf;
  return { ...value, rows: value.columns, columns: value.rows, ...(percentOf ? { percentOf } : {}) };
}

/**
 * Whether a layout has the one tag key a reconciliation reads: with two Tag key
 * axes neither is the obvious one. The server's `reconcileTagKeyOf`.
 */
export function canReconcilePivot<F extends string>(
  { rows, columns }: Pick<PivotLayoutValue<F>, 'rows' | 'columns'>,
  tagKeyField?: F,
): boolean {
  return tagKeyField !== undefined && (rows.field === tagKeyField) !== (columns.field === tagKeyField);
}

/** Whether a layout can be saved: two different axes, and a key where one is needed. */
export function isPivotLayoutComplete<F extends string>(value: PivotLayoutValue<F>, tagKeyField?: F): boolean {
  const keyed = (axis: PivotAxisConfig<F>) => axis.field !== tagKeyField || !!axis.tagKey?.trim();
  return keyed(value.rows) && keyed(value.columns) && !isSamePivotAxis(value.rows, value.columns);
}
