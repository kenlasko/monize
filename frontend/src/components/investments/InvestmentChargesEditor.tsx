'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Combobox } from '@/components/ui/Combobox';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { TABLE_BODY_CLASS, Th } from '@/components/ui/Table';
import {
  AddLineFooterButton,
  AddRemainingToLineButton,
  RemoveSplitLineButton,
} from '@/components/transactions/SplitLineButtons';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { Category } from '@/types/category';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  CHARGE_MEMO_MAX_LENGTH,
  MAX_CHARGE_LINES,
  chargeTotals,
  foldRemainderInto,
  newChargeLine,
  type ChargeKind,
  type ChargeLineDraft,
} from '@/lib/investment-charges';

interface InvestmentChargesEditorProps {
  lines: ChargeLineDraft[];
  onChange: (lines: ChargeLineDraft[]) => void;
  /** Every category the reader has; the picker offers the Expense ones. */
  categories: Category[];
  /**
   * Create an Expense category from text typed into a line's picker. Absent,
   * the picker offers no "+ Create".
   */
  onCreateCategory?: (name: string) => Promise<Category | null>;
  /** The security's currency, the unit every line is in. */
  currencyCode: string;
  disabled?: boolean;
  /**
   * A card per line at every width, for a host too narrow for the table: the
   * investment line of a split (`InvestmentSplitFields`).
   */
  stacked?: boolean;
  /**
   * Whether the host writes a remainder line (spec 5.2), so each line offers
   * to take it. A split line has no typed total and writes none.
   */
  offersRemainder?: boolean;
}

/**
 * The Fees and Taxes of an investment transaction
 * (`docs/specs/investment-charges.md` section 13): one line per fee or tax,
 * each with a kind, an optional Expense category, an amount and a memo. Drawn
 * the way `SplitEditor` draws split lines, a table from the `md` breakpoint and
 * a card per line below it, from the same building blocks.
 *
 * Zero lines is a valid answer. A line the form wrote itself to hold the
 * remainder of a typed total (`ChargeLineDraft.auto`) is marked as such, and
 * the plus button on any other line moves that remainder onto it.
 */
export function InvestmentChargesEditor({
  lines,
  onChange,
  categories,
  onCreateCategory,
  currencyCode,
  disabled,
  stacked = false,
  offersRemainder = true,
}: InvestmentChargesEditorProps) {
  const t = useTranslations('investments');
  const { formatCurrency } = useNumberFormat();
  const symbol = getCurrencySymbol(currencyCode);
  const decimals = entryDecimalPlaces(currencyCode);

  const categoryOptions = useMemo(
    () =>
      buildCategoryPickerOptions(categories, 'investmentCharge', (category, label) => ({
        value: category.id,
        label,
        icon: categoryPickerIcon(category),
      })),
    [categories],
  );
  // The listed category's name, else the name the stored line came with (the
  // list may not have answered, or failed), as the income picker does.
  const categoryName = (line: ChargeLineDraft) =>
    line.categoryId
      ? (categories.find((c) => c.id === line.categoryId)?.name ?? line.categoryName ?? '')
      : '';

  const totals = chargeTotals(lines);
  const hasRemainder = lines.some((l) => l.auto);
  const atLimit = lines.length >= MAX_CHARGE_LINES;

  // An edit makes a line the person's own, the form's remainder line included.
  const update = (index: number, patch: Partial<ChargeLineDraft>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch, auto: false } : line)));
  const remove = (index: number) => onChange(lines.filter((_, i) => i !== index));
  const add = () => {
    if (atLimit) return;
    onChange([...lines, newChargeLine('FEE')]);
  };
  const addRemaining = (index: number) => onChange(foldRemainderInto(lines, index));

  // The lines as last rendered, for a create that answers after they moved.
  const linesRef = useRef(lines);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    linesRef.current = lines;
    onChangeRef.current = onChange;
  });

  // Addressed by id, against the lines as they are when the request answers:
  // the person may have edited, added or removed lines meanwhile. A line
  // removed while the request was in flight has nowhere to land.
  const createFor = (lineId: string) =>
    onCreateCategory
      ? async (name: string) => {
          const category = await onCreateCategory(name);
          if (!category) return;
          const current = linesRef.current;
          if (!current.some((l) => l.id === lineId)) return;
          onChangeRef.current(
            current.map((l) =>
              l.id === lineId
                ? { ...l, categoryId: category.id, categoryName: category.name, auto: false }
                : l,
            ),
          );
        }
      : undefined;

  const kindOptions = [
    { value: 'FEE', label: t('charges.kindFee') },
    { value: 'TAX', label: t('charges.kindTax') },
  ];

  const renderKind = (line: ChargeLineDraft, index: number) => (
    <Select
      aria-label={t('charges.kindForLine', { number: index + 1 })}
      options={kindOptions}
      value={line.kind}
      onChange={(e) => update(index, { kind: e.target.value as ChargeKind })}
      disabled={disabled}
      className="w-full"
    />
  );

  const renderCategory = (line: ChargeLineDraft, index: number) => (
    <Combobox
      aria-label={t('charges.categoryForLine', { number: index + 1 })}
      placeholder={t('charges.categoryPlaceholder')}
      options={categoryOptions}
      value={line.categoryId ?? ''}
      initialDisplayValue={categoryName(line)}
      onChange={(categoryId) => update(index, { categoryId: categoryId || null, categoryName: null })}
      onCreateNew={createFor(line.id)}
      allowCustomValue={!!onCreateCategory}
      valueIsId
      usePortal
      disabled={disabled}
    />
  );

  const renderAmount = (line: ChargeLineDraft, index: number) => (
    <div>
      <CurrencyInput
        aria-label={t('charges.amountForLine', { number: index + 1 })}
        prefix={symbol}
        value={line.amount}
        onChange={(value) => update(index, { amount: value })}
        decimalPlaces={decimals}
        allowNegative={false}
        disabled={disabled}
      />
      {line.auto && (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('charges.remainderLine')}</p>
      )}
    </div>
  );

  const renderMemo = (line: ChargeLineDraft, index: number, placeholder: string) => (
    <Input
      type="text"
      aria-label={t('charges.memoForLine', { number: index + 1 })}
      value={line.memo}
      onChange={(e) => update(index, { memo: e.target.value })}
      placeholder={placeholder}
      maxLength={CHARGE_MEMO_MAX_LENGTH}
      disabled={disabled}
      className="w-full"
    />
  );

  // In the table the buttons sit in a cell as tall as the inputs (not the row,
  // which a remainder hint under the amount can stretch), so they centre on them.
  const renderButtons = (line: ChargeLineDraft, index: number, centredOnInputs = false) => (
    <div className={`flex space-x-1 justify-end${centredOnInputs ? ' h-[2.375rem] items-center' : ''}`}>
      {offersRemainder && (
        <AddRemainingToLineButton
          onClick={() => addRemaining(index)}
          disabled={disabled || !hasRemainder || line.auto}
          title={
            hasRemainder && !line.auto ? t('charges.addRemaining') : t('charges.noRemainder')
          }
        />
      )}
      <RemoveSplitLineButton
        onClick={() => remove(index)}
        disabled={disabled}
        title={t('charges.removeLine')}
        ariaLabel={t('charges.removeLineNumbered', { number: index + 1 })}
      />
    </div>
  );

  const totalsRow = lines.length > 0 && (
    <div
      data-testid="charges-totals"
      className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm text-gray-700 dark:text-gray-300"
    >
      <span>{t('charges.totalFees', { amount: formatCurrency(totals.fees, currencyCode) })}</span>
      <span>{t('charges.totalTaxes', { amount: formatCurrency(totals.taxes, currencyCode) })}</span>
      <span className="font-medium text-gray-900 dark:text-gray-100">
        {t('charges.totalCharges', { amount: formatCurrency(totals.total, currencyCode) })}
      </span>
    </div>
  );

  return (
    <div className="space-y-1">
      <div className="text-sm font-medium text-gray-700 dark:text-gray-300">
        {t('charges.heading')}
      </div>

      {/* Phone, or a narrow host at any width: a card per line */}
      <div
        data-testid="charges-cards"
        className={`${stacked ? '' : 'md:hidden '}border dark:border-gray-700 rounded-lg overflow-visible`}
      >
        {lines.length > 0 && (
          <div className={TABLE_BODY_CLASS}>
            {lines.map((line, index) => (
              <div key={line.id} className="p-3 space-y-2 bg-white dark:bg-gray-900">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                    {t('charges.lineLabel', { number: index + 1 })}
                  </span>
                  {renderButtons(line, index)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {renderKind(line, index)}
                  {renderAmount(line, index)}
                </div>
                {renderCategory(line, index)}
                {renderMemo(line, index, t('charges.memoPlaceholder'))}
              </div>
            ))}
          </div>
        )}
        <div className="bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 first:border-t-0">
          <AddLineFooterButton onClick={add} disabled={disabled || atLimit} label={t('charges.addLine')} />
          {totalsRow && (
            <div className="px-3 py-2 border-t border-gray-200 dark:border-gray-700">{totalsRow}</div>
          )}
        </div>
      </div>

      {/* From md: a table */}
      {!stacked && (
        <div data-testid="charges-table" className="hidden md:block border dark:border-gray-700 rounded-lg overflow-visible">
          <table className={`w-full table-fixed ${TABLE_BODY_CLASS}`}>
            {lines.length > 0 && (
              <>
                <thead className="bg-gray-50 dark:bg-gray-800 rounded-t-lg">
                  <tr>
                    <Th className="px-1 py-2" style={{ width: '15%' }}>
                      {t('charges.columns.type')}
                    </Th>
                    <Th className="px-1 py-2" style={{ width: '30%' }}>
                      {t('charges.columns.category')}
                    </Th>
                    <Th className="px-1 py-2" style={{ width: '19%' }}>
                      {t('charges.columns.amount')}
                    </Th>
                    <Th className="px-1 py-2" style={{ width: '28%' }}>
                      {t('charges.columns.memo')}
                    </Th>
                    <Th className="px-1 py-2" style={{ width: '8%' }} />
                  </tr>
                </thead>
                <tbody className={`bg-white dark:bg-gray-900 ${TABLE_BODY_CLASS}`}>
                  {lines.map((line, index) => (
                    <tr key={line.id}>
                      <td className="px-1 py-2 align-top">{renderKind(line, index)}</td>
                      <td className="px-1 py-2 align-top">{renderCategory(line, index)}</td>
                      <td className="px-1 py-2 align-top">{renderAmount(line, index)}</td>
                      <td className="px-1 py-2 align-top">
                        {renderMemo(line, index, t('charges.memoPlaceholder'))}
                      </td>
                      <td className="px-1 py-2 align-top">{renderButtons(line, index, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}
            <tfoot className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <td colSpan={5} className="p-0">
                  <AddLineFooterButton onClick={add} disabled={disabled || atLimit} label={t('charges.addLine')} />
                </td>
              </tr>
              {totalsRow && (
                <tr className="border-t border-gray-200 dark:border-gray-700">
                  <td colSpan={5} className="px-3 py-2">
                    {totalsRow}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
