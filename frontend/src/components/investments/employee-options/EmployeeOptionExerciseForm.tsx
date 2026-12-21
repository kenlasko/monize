'use client';

import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Select } from '@/components/ui/Select';
import { Combobox } from '@/components/ui/Combobox';
import { DateInput } from '@/components/ui/DateInput';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { FormActions } from '@/components/ui/FormActions';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { useInvestmentCategories } from '@/components/investments/useInvestmentCategories';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useForeignCurrencyLabel } from '@/hooks/useMainAccountName';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { accountSelectOption } from '@/lib/account-utils';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import {
  buildExercisePayload,
  defaultSharesSold,
  exerciseFigures,
} from '@/lib/employee-option-exercise';
import { getErrorMessage } from '@/lib/errors';
import { getCurrencySymbol } from '@/lib/format';
import { investmentsApi } from '@/lib/investments';
import type { EmployeeOptionExerciseForm, EmployeeOptionGrantSummary } from '@/types/employee-options';
import { useEmployeeOptionAccounts } from './useEmployeeOptionAccounts';

interface EmployeeOptionExerciseFormProps {
  grant: EmployeeOptionGrantSummary;
  /** The day the summary was worked out for; the date starts there. */
  asOf: string;
  onSuccess: () => void;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
}

/**
 * Exercising vested employee options (docs/specs/stock-options.md, 8 and 10):
 * date, how many, the form (hold, same-day sale, sell to cover), the market
 * price that day, where the stock and the cash go, and a read-only summary of
 * what the server will write. The market price is prefilled from the summary's
 * underlying price when that close is dated the chosen day, and is otherwise
 * left empty and required. An answer the server refuses is shown as it says it.
 */
export function EmployeeOptionExerciseForm({
  grant,
  asOf,
  onSuccess,
  onCancel,
  onDirtyChange,
  submitRef,
}: EmployeeOptionExerciseFormProps) {
  const t = useTranslations('investments.employeeOptions');
  const { formatCurrency, formatShareQuantity } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const foreignCurrencyLabel = useForeignCurrencyLabel();
  const { brokerageAccounts, fundingAccounts } = useEmployeeOptionAccounts();
  const { categories } = useInvestmentCategories();

  const [date, setDate] = useState(asOf);
  const [quantity, setQuantity] = useState<number | undefined>(undefined);
  const [form, setForm] = useState<EmployeeOptionExerciseForm>('HOLD');
  // `null` is a field the person has not touched, which follows its default.
  const [marketInput, setMarketInput] = useState<number | undefined | null>(null);
  const [settlementAccountId, setSettlementAccountId] = useState(grant.accountId);
  const [fundingAccountId, setFundingAccountId] = useState('');
  const [commission, setCommission] = useState<number | undefined>(undefined);
  const [saleInput, setSaleInput] = useState<number | undefined | null>(null);
  const [soldInput, setSoldInput] = useState<number | undefined | null>(null);
  const [withholding, setWithholding] = useState<number | undefined>(undefined);
  const [categoryId, setCategoryId] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const currency = grant.currencyCode;
  const strike = grant.strikePrice ?? 0;
  const closeOnTheDay =
    grant.underlyingPrice !== null && grant.underlyingPriceDate === date ? grant.underlyingPrice : undefined;
  const marketPrice = marketInput === null ? closeOnTheDay : marketInput;
  const salePrice = saleInput === null ? marketPrice : saleInput;
  const qty = quantity ?? 0;
  const fee = commission ?? 0;
  const withheld = form === 'SELL_TO_COVER' ? (withholding ?? 0) : 0;
  const coverDefault = defaultSharesSold({
    strike,
    quantity: qty,
    commission: fee,
    withholding: withheld,
    salePrice,
  });
  const sharesSold = soldInput === null ? (coverDefault ?? undefined) : soldInput;

  const dirty = quantity !== undefined || marketInput !== null || commission !== undefined || date !== asOf;
  useFormDirtyNotify(dirty, onDirtyChange);

  const categoryOptions = useMemo(
    () =>
      buildCategoryPickerOptions(categories ?? [], 'investmentCharge', (category, label) => ({
        value: category.id,
        label,
        icon: categoryPickerIcon(category),
      })),
    [categories],
  );

  const max = grant.vestedOutstanding;
  const errors: Record<string, string | undefined> = {};
  if (!date) errors.date = t('exerciseForm.errors.date');
  else if (grant.expirationDate && date > grant.expirationDate) {
    errors.date = t('exerciseForm.errors.afterExpiry', { date: formatDate(grant.expirationDate) });
  }
  if (!quantity || quantity <= 0) errors.quantity = t('exerciseForm.errors.quantity');
  else if (quantity > max) {
    errors.quantity = t('exerciseForm.errors.quantityAbove', { max: formatShareQuantity(max) });
  }
  if (!marketPrice || marketPrice <= 0) errors.market = t('exerciseForm.errors.market');
  if (form !== 'HOLD' && (!salePrice || salePrice <= 0)) errors.sale = t('exerciseForm.errors.sale');
  if (form === 'SELL_TO_COVER') {
    if (!sharesSold || sharesSold <= 0) errors.sold = t('exerciseForm.errors.sold');
    else if (sharesSold > qty) errors.sold = t('exerciseForm.errors.soldAbove');
    if (withheld > 0 && !categoryId) errors.category = t('exerciseForm.errors.category');
  }
  const valid = Object.keys(errors).length === 0 && strike > 0;

  const figures =
    qty > 0 && marketPrice && marketPrice > 0 && (form === 'HOLD' || (salePrice && salePrice > 0))
      ? exerciseFigures({
          form,
          taxKind: grant.taxKind,
          quantity: qty,
          strike,
          marketPrice,
          commission: fee,
          salePrice: salePrice ?? 0,
          sharesSold: form === 'SELL_TO_COVER' ? (sharesSold ?? 0) : form === 'SAME_DAY_SALE' ? qty : 0,
          withholding: withheld,
        })
      : null;

  const submit = useCallback(async () => {
    setAttempted(true);
    setServerError(null);
    if (!valid || saving || quantity === undefined || marketPrice === undefined) return;
    const payload = buildExercisePayload({
      accountId: grant.accountId,
      transactionDate: date,
      quantity,
      form,
      marketPrice,
      settlementAccountId,
      fundingAccountId,
      commission,
      salePrice,
      sharesSold: form === 'SELL_TO_COVER' ? sharesSold : undefined,
      withholdingAmount: withholding,
      withholdingCategoryId: categoryId,
    });
    setSaving(true);
    try {
      await investmentsApi.exerciseEmployeeOption(grant.securityId, payload);
      toast.success(t('exerciseForm.toastSaved'));
      onSuccess();
    } catch (error) {
      setServerError(getErrorMessage(error, t('exerciseForm.toastFailed')));
    } finally {
      setSaving(false);
    }
  }, [
    valid, saving, quantity, marketPrice, grant.accountId, grant.securityId, date, form,
    settlementAccountId, fundingAccountId, commission, salePrice, sharesSold, withholding,
    categoryId, onSuccess, t,
  ]);

  useEffect(() => {
    if (submitRef) submitRef.current = () => void submit();
    return () => {
      if (submitRef) submitRef.current = null;
    };
  }, [submitRef, submit]);

  const show = (message: string | undefined) => (attempted ? message : undefined);
  const symbol = getCurrencySymbol(currency);
  const unknown = t('exerciseForm.summary.unknown');
  const money = (amount: number) => formatCurrency(amount, currency);

  const summaryRows: Array<[string, string, string]> = figures
    ? [
        ['cost', t('exerciseForm.summary.cost'), money(figures.costAtStrike)],
        grant.taxKind === 'ISO'
          ? ['spread', t('exerciseForm.summary.spread'), `${money(figures.spread)} (${t('exerciseForm.summary.noBasisAdjustment')})`]
          : ['spread', t('exerciseForm.summary.taxableBenefit'), money(figures.spread)],
        ['out', t('exerciseForm.summary.cashOut'), money(figures.cashOut)],
        ['in', t('exerciseForm.summary.cashIn'), money(figures.cashIn)],
        ['net', t('exerciseForm.summary.netCash'), money(figures.netCash)],
        [
          'kept',
          t('exerciseForm.summary.sharesKept'),
          figures.keptBasis === null
            ? formatShareQuantity(figures.sharesKept)
            : t('exerciseForm.summary.keptWithBasis', {
                shares: formatShareQuantity(figures.sharesKept),
                basis: money(figures.keptBasis),
              }),
        ],
      ]
    : [];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="space-y-4"
      noValidate
    >
      <p className="text-sm text-gray-700 dark:text-gray-300">
        {t('exerciseForm.intro', {
          name: grant.name,
          vested: formatShareQuantity(max),
        })}
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DateInput
          label={t('exerciseForm.date')}
          value={date}
          onDateChange={setDate}
          error={show(errors.date)}
        />
        <div>
          <NumericInput
            label={t('exerciseForm.quantity')}
            decimalPlaces={0}
            min={0}
            value={quantity}
            onChange={setQuantity}
            error={show(errors.quantity)}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t('exerciseForm.quantityMax', { max: formatShareQuantity(max) })}
          </p>
        </div>
      </div>

      <Select
        label={t('exerciseForm.form')}
        options={[
          { value: 'HOLD', label: t('exerciseForm.forms.hold') },
          { value: 'SAME_DAY_SALE', label: t('exerciseForm.forms.sameDaySale') },
          { value: 'SELL_TO_COVER', label: t('exerciseForm.forms.sellToCover') },
        ]}
        value={form}
        onChange={(e) => setForm(e.target.value as EmployeeOptionExerciseForm)}
      />
      <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">
        {t(`exerciseForm.formHints.${form}`)}
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <CurrencyInput
            label={t('exerciseForm.marketPrice')}
            prefix={symbol}
            decimalPlaces={4}
            allowNegative={false}
            value={marketPrice}
            onChange={setMarketInput}
            error={show(errors.market)}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {closeOnTheDay !== undefined && marketInput === null
              ? t('exerciseForm.marketPriceFromClose', { date: formatDate(date) })
              : t('exerciseForm.marketPriceHint')}
          </p>
        </div>
        <CurrencyInput
          label={form === 'HOLD' ? t('exerciseForm.commissionBuy') : t('exerciseForm.commissionSale')}
          prefix={symbol}
          allowNegative={false}
          value={commission}
          onChange={setCommission}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <AccountSelect
          label={t('exerciseForm.settlementAccount')}
          value={settlementAccountId}
          onChange={(e) => setSettlementAccountId(e.target.value)}
          options={brokerageAccounts.map((a) =>
            accountSelectOption(a, foreignCurrencyLabel(a.name, a.currencyCode)),
          )}
        />
        <AccountSelect
          label={t('exerciseForm.cashAccount')}
          value={fundingAccountId}
          onChange={(e) => setFundingAccountId(e.target.value)}
          options={[
            { value: '', label: t('exerciseForm.cashAccountDefault') },
            ...fundingAccounts.map((a) => accountSelectOption(a, a.name)),
          ]}
        />
      </div>

      {form !== 'HOLD' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <CurrencyInput
            label={t('exerciseForm.salePrice')}
            prefix={symbol}
            decimalPlaces={4}
            allowNegative={false}
            value={salePrice}
            onChange={setSaleInput}
            error={show(errors.sale)}
          />
          {form === 'SELL_TO_COVER' && (
            <div>
              <NumericInput
                label={t('exerciseForm.sharesSold')}
                decimalPlaces={0}
                min={0}
                value={sharesSold}
                onChange={setSoldInput}
                error={show(errors.sold)}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t('exerciseForm.sharesSoldHint')}
              </p>
            </div>
          )}
        </div>
      )}

      {form === 'SELL_TO_COVER' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <CurrencyInput
            label={t('exerciseForm.withholding')}
            prefix={symbol}
            allowNegative={false}
            value={withholding}
            onChange={setWithholding}
          />
          <Combobox
            label={t('exerciseForm.withholdingCategory')}
            aria-label={t('exerciseForm.withholdingCategory')}
            placeholder={t('exerciseForm.withholdingCategoryPlaceholder')}
            options={categoryOptions}
            value={categoryId}
            onChange={(value) => setCategoryId(value)}
            error={show(errors.category)}
            valueIsId
            usePortal
          />
        </div>
      )}

      <div
        data-testid="employee-exercise-summary"
        className="space-y-1 rounded-lg bg-gray-100 px-4 py-2.5 text-sm text-gray-700 dark:bg-gray-700 dark:text-gray-300"
      >
        <div className="font-medium text-gray-900 dark:text-gray-100">{t('exerciseForm.summary.title')}</div>
        {figures ? (
          summaryRows.map(([key, label, value]) => (
            <div key={key} className="flex justify-between gap-4">
              <span>{label}</span>
              <span data-testid={`exercise-${key}`}>{value}</span>
            </div>
          ))
        ) : (
          <div>{unknown}</div>
        )}
        {figures && grant.taxKind !== 'ISO' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('exerciseForm.summary.nsoNote')}</p>
        )}
      </div>

      {serverError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {serverError}
        </p>
      )}

      <FormActions onCancel={onCancel} submitLabel={t('exerciseForm.submit')} isSubmitting={saving} />
    </form>
  );
}
