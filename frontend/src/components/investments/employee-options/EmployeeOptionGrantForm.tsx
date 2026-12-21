'use client';

import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Combobox } from '@/components/ui/Combobox';
import { DateInput } from '@/components/ui/DateInput';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { FormActions } from '@/components/ui/FormActions';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useForeignCurrencyLabel } from '@/hooks/useMainAccountName';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { accountSelectOption } from '@/lib/account-utils';
import { getErrorMessage } from '@/lib/errors';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import { getCurrencySymbol } from '@/lib/format';
import {
  buildVestingSchedule,
  presetOfVesting,
  presetVesting,
  type VestingPresetId,
} from '@/lib/employee-option-schedule';
import { isOptionSecurityType } from '@/components/securities/securityFormModel';
import type { Security } from '@/types/investment';
import type {
  CreateEmployeeOptionGrantData,
  EmployeeOptionTaxKind,
  EmployeeOptionVesting,
} from '@/types/employee-options';
import { useEmployeeOptionAccounts } from './useEmployeeOptionAccounts';

const logger = createLogger('EmployeeOptionGrantForm');

interface EmployeeOptionGrantFormProps {
  /** The account to preselect (the page's chosen account). */
  defaultAccountId?: string;
  onSuccess: () => void;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
}

interface GrantErrors {
  account?: string;
  name?: string;
  underlying?: string;
  grantDate?: string;
  quantity?: string;
  strike?: string;
  expiration?: string;
  vesting?: string;
}

/** The grant a person enters, as the server takes it, or what is wrong with it. */
export function validateGrant(
  input: {
    accountId: string;
    name: string;
    underlyingSecurityId: string;
    grantDate: string;
    quantity: number | undefined;
    strikePrice: number | undefined;
    expirationDate: string;
  },
  t: (key: string) => string,
): GrantErrors {
  const errors: GrantErrors = {};
  if (!input.accountId) errors.account = t('grantForm.errors.account');
  if (!input.name.trim()) errors.name = t('grantForm.errors.name');
  if (!input.underlyingSecurityId) errors.underlying = t('grantForm.errors.underlying');
  if (!input.grantDate) errors.grantDate = t('grantForm.errors.grantDate');
  if (!input.quantity || input.quantity <= 0 || !Number.isInteger(input.quantity)) {
    errors.quantity = t('grantForm.errors.quantity');
  }
  if (!input.strikePrice || input.strikePrice <= 0) errors.strike = t('grantForm.errors.strike');
  if (!input.expirationDate) {
    errors.expiration = t('grantForm.errors.expiration');
  } else if (input.grantDate && input.expirationDate <= input.grantDate) {
    errors.expiration = t('grantForm.errors.expirationAfterGrant');
  }
  return errors;
}

/**
 * A new employee option grant (docs/specs/stock-options.md, 8 and 11): the
 * security, its grant row and the whole vesting schedule, written together. The
 * preview lists the tranches the server will write, worked by the same rule
 * (`buildVestingSchedule`), and a tranche after the expiry is refused here as
 * the server refuses it.
 */
export function EmployeeOptionGrantForm({
  defaultAccountId,
  onSuccess,
  onCancel,
  onDirtyChange,
  submitRef,
}: EmployeeOptionGrantFormProps) {
  const t = useTranslations('investments.employeeOptions');
  const { formatShareQuantity } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const foreignCurrencyLabel = useForeignCurrencyLabel();
  const { brokerageAccounts } = useEmployeeOptionAccounts();
  const [securities, setSecurities] = useState<Security[]>([]);

  const [accountId, setAccountId] = useState(defaultAccountId ?? '');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [underlyingId, setUnderlyingId] = useState('');
  const [grantDate, setGrantDate] = useState('');
  const [quantity, setQuantity] = useState<number | undefined>(undefined);
  const [strike, setStrike] = useState<number | undefined>(undefined);
  const [expirationDate, setExpirationDate] = useState('');
  const [taxKind, setTaxKind] = useState<EmployeeOptionTaxKind>('NSO');
  const [vesting, setVesting] = useState<EmployeeOptionVesting>(presetVesting('yearly')!);
  const [preset, setPreset] = useState<VestingPresetId>('yearly');
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    investmentsApi
      .getSecurities()
      .then((data) => {
        if (!cancelled) setSecurities(data);
      })
      .catch((error) => logger.error('Failed to load securities:', error));
    return () => {
      cancelled = true;
    };
  }, []);

  const underlying = securities.find((s) => s.id === underlyingId);
  const underlyingOptions = useMemo(
    () =>
      securities
        .filter((s) => !isOptionSecurityType(s.securityType))
        .map((s) => ({
          value: s.id,
          label: foreignCurrencyLabel(`${s.symbol} - ${s.name}`, s.currencyCode),
        })),
    [securities, foreignCurrencyLabel],
  );

  const dirty =
    !!name || !!symbol || !!underlyingId || !!grantDate || quantity !== undefined ||
    strike !== undefined || !!expirationDate;
  useFormDirtyNotify(dirty, onDirtyChange);

  const schedule = useMemo(
    () =>
      grantDate && expirationDate && quantity
        ? buildVestingSchedule({ grantDate, expirationDate, quantity, vesting })
        : null,
    [grantDate, expirationDate, quantity, vesting],
  );

  const errors = validateGrant(
    { accountId, name, underlyingSecurityId: underlyingId, grantDate, quantity, strikePrice: strike, expirationDate },
    t,
  );
  const scheduleError =
    schedule?.issue === 'vestAfterExpiry' && schedule.lateTranche
      ? t('grantForm.errors.vestAfterExpiry', {
          date: formatDate(schedule.lateTranche.date),
          expiration: formatDate(expirationDate),
        })
      : schedule?.issue === 'tooManyTranches'
        ? t('grantForm.errors.tooManyTranches')
        : schedule?.issue === 'invalidInput'
          ? t('grantForm.errors.vestingInvalid')
          : undefined;
  const valid = Object.keys(errors).length === 0 && schedule !== null && schedule.issue === null;

  const submit = useCallback(async () => {
    setAttempted(true);
    setServerError(null);
    if (!valid || saving || strike === undefined || quantity === undefined) return;
    const payload: CreateEmployeeOptionGrantData = {
      accountId,
      name: name.trim(),
      underlyingSecurityId: underlyingId,
      grantDate,
      quantity,
      strikePrice: strike,
      expirationDate,
      taxKind,
      vesting,
    };
    if (symbol.trim()) payload.symbol = symbol.trim();
    setSaving(true);
    try {
      await investmentsApi.createEmployeeOptionGrant(payload);
      toast.success(t('grantForm.toastSaved'));
      onSuccess();
    } catch (error) {
      setServerError(getErrorMessage(error, t('grantForm.toastFailed')));
    } finally {
      setSaving(false);
    }
  }, [
    valid, saving, strike, quantity, accountId, name, underlyingId, grantDate, expirationDate,
    taxKind, vesting, symbol, onSuccess, t,
  ]);

  useEffect(() => {
    if (submitRef) submitRef.current = () => void submit();
    return () => {
      if (submitRef) submitRef.current = null;
    };
  }, [submitRef, submit]);

  const show = (message: string | undefined) => (attempted ? message : undefined);
  const setVestingField = (patch: Partial<EmployeeOptionVesting>) => {
    const next = { ...vesting, ...patch };
    setVesting(next);
    setPreset(presetOfVesting(next));
  };
  const choosePreset = (id: VestingPresetId) => {
    setPreset(id);
    const next = presetVesting(id);
    if (next) setVesting(next);
  };
  const currencyCode = underlying?.currencyCode;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="space-y-4"
      noValidate
    >
      <AccountSelect
        label={t('grantForm.account')}
        error={show(errors.account)}
        value={accountId}
        onChange={(e) => setAccountId(e.target.value)}
        options={[
          { value: '', label: t('grantForm.selectAccount') },
          ...brokerageAccounts.map((a) =>
            accountSelectOption(a, foreignCurrencyLabel(a.name, a.currencyCode)),
          ),
        ]}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label={t('grantForm.name')}
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
          error={show(errors.name)}
        />
        <div>
          <Input
            label={t('grantForm.symbol')}
            value={symbol}
            maxLength={40}
            onChange={(e) => setSymbol(e.target.value)}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('grantForm.symbolHint')}</p>
        </div>
      </div>

      <Combobox
        label={t('grantForm.underlying')}
        aria-label={t('grantForm.underlying')}
        placeholder={t('grantForm.underlyingPlaceholder')}
        options={underlyingOptions}
        value={underlyingId}
        onChange={(value) => setUnderlyingId(value)}
        error={show(errors.underlying)}
        valueIsId
        usePortal
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DateInput
          label={t('grantForm.grantDate')}
          value={grantDate}
          onDateChange={setGrantDate}
          error={show(errors.grantDate)}
        />
        <DateInput
          label={t('grantForm.expiration')}
          value={expirationDate}
          onDateChange={setExpirationDate}
          error={show(errors.expiration)}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <NumericInput
          label={t('grantForm.quantity')}
          decimalPlaces={0}
          min={0}
          value={quantity}
          onChange={setQuantity}
          error={show(errors.quantity)}
        />
        <CurrencyInput
          label={t('grantForm.strike')}
          prefix={currencyCode ? getCurrencySymbol(currencyCode) : undefined}
          decimalPlaces={4}
          allowNegative={false}
          value={strike}
          onChange={setStrike}
          error={show(errors.strike)}
        />
        <Select
          label={t('grantForm.taxKind')}
          options={[
            { value: 'NSO', label: t('grantForm.nso') },
            { value: 'ISO', label: t('grantForm.iso') },
          ]}
          value={taxKind}
          onChange={(e) => setTaxKind(e.target.value as EmployeeOptionTaxKind)}
        />
      </div>
      <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t('grantForm.taxKindHint')}</p>

      <fieldset className="space-y-3 rounded-md border border-gray-200 p-4 dark:border-gray-700">
        <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">
          {t('grantForm.vesting.legend')}
        </legend>
        <Select
          label={t('grantForm.vesting.preset')}
          options={[
            { value: 'yearly', label: t('grantForm.vesting.yearly') },
            { value: 'monthly', label: t('grantForm.vesting.monthly') },
            { value: 'quarterly', label: t('grantForm.vesting.quarterly') },
            { value: 'custom', label: t('grantForm.vesting.custom') },
          ]}
          value={preset}
          onChange={(e) => choosePreset(e.target.value as VestingPresetId)}
        />
        {preset === 'custom' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <NumericInput
              label={t('grantForm.vesting.firstMonths')}
              decimalPlaces={0}
              min={0}
              max={120}
              value={vesting.firstVestMonths}
              onChange={(value) => setVestingField({ firstVestMonths: value ?? 0 })}
            />
            <NumericInput
              label={t('grantForm.vesting.firstPercent')}
              decimalPlaces={4}
              min={0}
              max={100}
              value={vesting.firstVestPercent}
              onChange={(value) => setVestingField({ firstVestPercent: value ?? 0 })}
            />
            <NumericInput
              label={t('grantForm.vesting.nextPercent')}
              decimalPlaces={4}
              min={0}
              max={100}
              value={vesting.nextVestPercent}
              onChange={(value) => setVestingField({ nextVestPercent: value ?? 0 })}
            />
            <NumericInput
              label={t('grantForm.vesting.everyMonths')}
              decimalPlaces={0}
              min={1}
              max={120}
              value={vesting.nextVestPeriodMonths}
              onChange={(value) => setVestingField({ nextVestPeriodMonths: value ?? 1 })}
            />
          </div>
        )}

        {schedule && schedule.tranches.length > 0 && (
          <div data-testid="vesting-preview">
            <p className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('grantForm.vesting.previewTitle', { count: schedule.tranches.length })}
            </p>
            <div className="max-h-56 overflow-y-auto rounded border border-gray-200 dark:border-gray-700">
              <table className={TABLE_CLASS}>
                <thead>
                  <tr>
                    <Th>{t('grantForm.vesting.dateColumn')}</Th>
                    <Th align="right">{t('grantForm.vesting.quantityColumn')}</Th>
                  </tr>
                </thead>
                <tbody className={TABLE_BODY_CLASS}>
                  {schedule.tranches.map((tranche, index) => (
                    <tr key={`${tranche.date}-${index}`}>
                      <Td>{formatDate(tranche.date)}</Td>
                      <Td align="right">{formatShareQuantity(tranche.quantity)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {scheduleError && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {scheduleError}
          </p>
        )}
      </fieldset>

      {serverError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {serverError}
        </p>
      )}

      <FormActions
        onCancel={onCancel}
        submitLabel={t('grantForm.submit')}
        isSubmitting={saving}
      />
    </form>
  );
}
