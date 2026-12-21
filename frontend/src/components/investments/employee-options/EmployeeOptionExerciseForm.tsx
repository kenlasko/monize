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
import { getCurrencySymbol, roundFxRate, roundToDecimals, FX_RATE_DISPLAY_DECIMALS } from '@/lib/format';
import { investmentsApi } from '@/lib/investments';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { createLogger } from '@/lib/logger';
import { isCalendarDate } from '@/lib/calendar-month';
import type { EmployeeOptionExerciseForm, EmployeeOptionGrantSummary } from '@/types/employee-options';
import { useEmployeeOptionAccounts } from './useEmployeeOptionAccounts';

const logger = createLogger('EmployeeOptionExercise');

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
 * left empty and required. The quantity is capped at the options vested and
 * outstanding on the chosen date, read again for a date other than the
 * summary's. When the cash account holds another currency than the stock, the
 * rate between them is prefilled from the market on the date and sent. An answer
 * the server refuses is shown as it says it.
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
  const { brokerageAccounts, fundingAccounts, allAccounts } = useEmployeeOptionAccounts();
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
  // `null` is a rate the person has not typed, which follows the market's.
  const [rateInput, setRateInput] = useState<number | undefined | null>(null);
  const [marketRate, setMarketRate] = useState<{ key: string; rate: number | null } | null>(null);
  // The options vested and outstanding on a date other than the summary's,
  // kept with the date it was read for; `vested` null when it could not be.
  const [datedVested, setDatedVested] = useState<{ date: string; vested: number | null } | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // The grant's currency is its company stock's: the server refuses an
  // exercise where they differ.
  const currency = grant.currencyCode;
  // Unknown without one: nothing is worked out and nothing can be saved.
  const strike = grant.strikePrice;
  const closeOnTheDay =
    grant.underlyingPrice !== null && grant.underlyingPriceDate === date ? grant.underlyingPrice : undefined;
  const marketPrice = marketInput === null ? closeOnTheDay : marketInput;
  const salePrice = saleInput === null ? marketPrice : saleInput;
  const qty = quantity ?? 0;
  const fee = commission ?? 0;
  const withheld = form === 'SELL_TO_COVER' ? (withholding ?? 0) : 0;
  const coverDefault =
    strike === null
      ? null
      : defaultSharesSold({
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

  // The cash side: the chosen account, or else the settlement account's linked
  // cash, as the server resolves it.
  const cashAccount = useMemo(() => {
    if (fundingAccountId) return allAccounts.find((a) => a.id === fundingAccountId) ?? null;
    const brokerage = allAccounts.find((a) => a.id === settlementAccountId);
    if (brokerage?.linkedAccountId) {
      return allAccounts.find((a) => a.id === brokerage.linkedAccountId) ?? null;
    }
    return brokerage ?? null;
  }, [allAccounts, fundingAccountId, settlementAccountId]);
  const cashCurrency = cashAccount?.currencyCode ?? null;
  const needsConversion = cashCurrency !== null && cashCurrency !== currency;
  const rateKey =
    needsConversion && isCalendarDate(date) ? `${currency}->${cashCurrency}@${date}` : null;
  useEffect(() => {
    if (!rateKey || !cashCurrency) return;
    let cancelled = false;
    exchangeRatesApi
      .getRateForDate(currency, cashCurrency, date)
      .then((rate) => {
        if (!cancelled) setMarketRate({ key: rateKey, rate: rate && rate > 0 ? roundFxRate(rate) : null });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error('Failed to load the exchange rate for the exercise date:', error);
        setMarketRate({ key: rateKey, rate: null });
      });
    return () => {
      cancelled = true;
    };
  }, [rateKey, currency, cashCurrency, date]);
  const prefilledRate = marketRate !== null && marketRate.key === rateKey ? marketRate.rate : null;
  const exchangeRate = !needsConversion
    ? undefined
    : rateInput === null
      ? (prefilledRate ?? undefined)
      : rateInput;

  // The server checks the count vested on the exercise date, so a date other
  // than the summary's reads it again for that date.
  const wantsDatedVested = isCalendarDate(date) && date !== asOf;
  useEffect(() => {
    if (!wantsDatedVested) return;
    let cancelled = false;
    investmentsApi
      .getEmployeeOptions(date)
      .then((response) => {
        if (cancelled) return;
        const dated = response.grants.find(
          (g) => g.securityId === grant.securityId && g.accountId === grant.accountId,
        );
        setDatedVested({ date, vested: dated ? dated.vestedOutstanding : null });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error('Failed to load the vested options for the exercise date:', error);
        setDatedVested({ date, vested: null });
      });
    return () => {
      cancelled = true;
    };
  }, [wantsDatedVested, date, grant.securityId, grant.accountId]);
  const datedRead = datedVested !== null && datedVested.date === date ? datedVested : null;
  // `null` while the dated count is loading or could not be read: the server's
  // own check then decides.
  const max: number | null = !wantsDatedVested ? grant.vestedOutstanding : (datedRead?.vested ?? null);
  const maxHint =
    max !== null
      ? t('exerciseForm.quantityMax', { max: formatShareQuantity(max) })
      : datedRead === null
        ? t('exerciseForm.quantityMaxLoading', { date: formatDate(date) })
        : t('exerciseForm.quantityMaxUnknown', { date: formatDate(date) });

  const errors: Record<string, string | undefined> = {};
  if (!date) errors.date = t('exerciseForm.errors.date');
  else if (grant.expirationDate && date > grant.expirationDate) {
    errors.date = t('exerciseForm.errors.afterExpiry', { date: formatDate(grant.expirationDate) });
  }
  if (!quantity || quantity <= 0) errors.quantity = t('exerciseForm.errors.quantity');
  else if (max !== null && quantity > max) {
    errors.quantity = t('exerciseForm.errors.quantityAbove', { max: formatShareQuantity(max) });
  }
  if (!marketPrice || marketPrice <= 0) errors.market = t('exerciseForm.errors.market');
  if (form !== 'HOLD' && (!salePrice || salePrice <= 0)) errors.sale = t('exerciseForm.errors.sale');
  if (form === 'SELL_TO_COVER') {
    if (!sharesSold || sharesSold <= 0) errors.sold = t('exerciseForm.errors.sold');
    else if (sharesSold > qty) errors.sold = t('exerciseForm.errors.soldAbove');
    if (withheld > 0 && !categoryId) errors.category = t('exerciseForm.errors.category');
  }
  if (needsConversion && !(exchangeRate !== undefined && exchangeRate > 0)) {
    errors.rate = t('exerciseForm.errors.rate', { from: currency, to: cashCurrency });
  }
  const valid = Object.keys(errors).length === 0 && strike !== null && strike > 0;

  const figures =
    strike !== null && qty > 0 && marketPrice && marketPrice > 0 && (form === 'HOLD' || (salePrice && salePrice > 0))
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
      exchangeRate: needsConversion ? exchangeRate : undefined,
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
    settlementAccountId, fundingAccountId, needsConversion, exchangeRate, commission, salePrice,
    sharesSold, withholding, categoryId, onSuccess, t,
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
          ? ['spread', t('exerciseForm.summary.spread'), t('exerciseForm.summary.spreadNoBasisAdjustment', { amount: money(figures.spread) })]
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
          vested: formatShareQuantity(grant.vestedOutstanding),
        })}
      </p>
      {strike === null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('panel.exerciseBlocked.noTerms')}
        </p>
      )}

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
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{maxHint}</p>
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

      {needsConversion && cashCurrency !== null && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-900/20">
          <NumericInput
            label={t('exerciseForm.exchangeRate', { from: currency, to: cashCurrency })}
            suffix={cashCurrency}
            decimalPlaces={FX_RATE_DISPLAY_DECIMALS}
            min={0}
            value={exchangeRate}
            onChange={(value) => {
              // The field shows six places of a rate kept at ten: a blur's
              // re-report of the shown rounding is not an edit.
              if (
                value !== undefined &&
                exchangeRate !== undefined &&
                roundToDecimals(value, FX_RATE_DISPLAY_DECIMALS) ===
                  roundToDecimals(exchangeRate, FX_RATE_DISPLAY_DECIMALS)
              ) {
                return;
              }
              setRateInput(value);
            }}
            error={show(errors.rate)}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {rateInput === null && prefilledRate !== null
              ? t('exerciseForm.exchangeRateFromMarket', { date: formatDate(date) })
              : t('exerciseForm.exchangeRateHint', { from: currency, to: cashCurrency })}
          </p>
        </div>
      )}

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
