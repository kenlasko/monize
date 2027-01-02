'use client';

import { useForm, useWatch, Resolver, Controller } from 'react-hook-form';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useState, useEffect, useMemo, useCallback, MutableRefObject, type ChangeEvent } from 'react';
import { ButtonLink } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Combobox } from '@/components/ui/Combobox';
import { Modal } from '@/components/ui/Modal';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { Select } from '@/components/ui/Select';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { IconPicker } from '@/components/ui/IconPicker';
import { InstitutionForm } from '@/components/institutions/InstitutionForm';
import { institutionsApi } from '@/lib/institutions';
import { Institution } from '@/types/institution';
import { useAuthStore } from '@/store/authStore';
import toast from 'react-hot-toast';
import {
  Account,
  InterestBookingMode,
  MORTGAGE_PAYMENT_FREQUENCIES,
  MORTGAGE_TYPES,
  MortgageType,
  PAYMENT_FREQUENCIES,
  PaymentFrequency,
  PaymentMatching,
} from '@/types/account';
import {
  PREPAYMENT_MODES,
  isAcceleratedFrequency,
  mortgageTypeOf,
  prepaymentModeOf,
  storesConstantPayment,
  type PrepaymentMode,
} from '@/lib/mortgage-type';
import { Category } from '@/types/category';
import { accountsApi } from '@/lib/accounts';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { categoriesApi } from '@/lib/categories';
import { createCategoryFromInput } from '@/lib/category-create';
import { exchangeRatesApi, CurrencyInfo } from '@/lib/exchange-rates';
import { entryDecimalPlaces, getCurrencySymbol, INTEREST_RATE_DECIMALS, loadedEntryAmount } from '@/lib/format';
import { HelpLink } from '@/components/help/HelpLink';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { createLogger } from '@/lib/logger';
import { getErrorMessage } from '@/lib/errors';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { LoanFields } from './LoanFields';
import { MortgageFields } from './MortgageFields';
import {
  LoanFeeDraft,
  LoanFeeDraftErrors,
  loanFeeDraftErrors,
  loanFeeDraftsToInputs,
} from '@/lib/loan-fees';
import type { LoanFeeInput } from '@/types/loan-fee';
import { AssetFields } from './AssetFields';
import { AccountExportModal } from './AccountExportModal';
import { AccountFormDocuments } from './AccountFormDocuments';
import type { StagedAttachment } from '@/types/attachment';
import { LoanPaymentSetupDialog } from './LoanPaymentSetupDialog';

import { useFormSubmitRef } from '@/hooks/useFormSubmitRef';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { accountTypeTakesTaxAdvantaged } from '@/lib/account-tax-advantaged';
import { FormActions } from '@/components/ui/FormActions';
import { ArrowDownTrayIcon, ChevronDownIcon } from '@heroicons/react/24/outline';

const logger = createLogger('AccountForm');

// Helper to handle optional numeric fields that may be NaN from empty inputs
const optionalNumber = z.preprocess(
  (val: unknown) => (val === '' || val === undefined || (typeof val === 'number' && isNaN(val)) ? undefined : val),
  z.number().optional()
);

const optionalNumberWithRange = (min: number, max: number) =>
  z.preprocess(
    (val: unknown) => (val === '' || val === undefined || (typeof val === 'number' && isNaN(val)) ? undefined : val),
    z.number().min(min).max(max).optional()
  );

// Mirrors the backend's MAX_PAYMENT_MATCHING_PATTERN_LENGTH
// (backend/src/accounts/dto/payment-matching.dto.ts).
const MAX_PAYMENT_MATCHING_PATTERN_LENGTH = 200;

// From @/types/account, not a local copy: `optionalEnum` below maps an unlisted
// value to `undefined`, so a list missing a frequency the backend can store
// would silently erase it on the first edit of such an account.
const paymentFrequencies = PAYMENT_FREQUENCIES;
const mortgagePaymentFrequencies = MORTGAGE_PAYMENT_FREQUENCIES;

// An optional enum that maps any value outside its allowed set to undefined
// rather than failing validation. This also absorbs the empty-string
// placeholder from an unselected <Select> (issue #785); required-ness is
// enforced per account type in the superRefine below with localized messages.
// It further matters on the edit form: a mortgage
// stores its (often accelerated/semi-monthly) cadence in the same
// paymentFrequency column, which is not a member of the loan-only enum. The
// frequency field is not rendered while editing, so a stored value like
// ACCELERATED_BIWEEKLY loaded as the paymentFrequency default would otherwise
// make the base schema reject the form, silently blocking submit with no
// visible error. Coercing it to undefined lets the form save; the cleanup in
// AccountFormModal drops the undefined field from the payload, so the stored
// frequency round-trips untouched.
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (val: unknown) =>
      typeof val === 'string' && (values as readonly string[]).includes(val)
        ? val
        : undefined,
    z.enum(values).optional(),
  );

const buildAccountSchema = (
  t: (key: string) => string,
  isEditing: boolean,
  // The cadence the edited account is stored with. The edit form neither shows
  // nor sends a mortgage's cadence, so a type its stored cadence rules out is
  // refused here, inline, rather than by the server after submit.
  storedPaymentFrequency: string | null = null,
) => z.object({
  name: z.string().min(1, t('validation.nameRequired')).max(255),
  accountType: z.enum([
    'CHEQUING',
    'SAVINGS',
    'CREDIT_CARD',
    'LOAN',
    'MORTGAGE',
    'INVESTMENT',
    'CASH',
    'LINE_OF_CREDIT',
    'ASSET',
    'CRYPTO',
    'OTHER',
  ]),
  // Empty only after a type switch cleared a currency of the other kind.
  currencyCode: z
    .string()
    .min(1, t('validation.currencyRequired'))
    .length(3, t('validation.currencyCodeLength')),
  openingBalance: optionalNumber,
  creditLimit: optionalNumber,
  lowBalanceThreshold: optionalNumber.nullable(),
  highBalanceThreshold: optionalNumber.nullable(),
  interestRate: optionalNumberWithRange(0, 100),
  description: z.string().optional(),
  accountNumber: z.string().optional(),
  institutionId: z.string().nullable().optional(),
  // A Lucide icon name; empty means none, so the institution's logo shows.
  icon: z.string().max(50).optional(),
  isFavourite: z.boolean().optional(),
  excludeFromNetWorth: z.boolean().optional(),
  isTaxAdvantaged: z.boolean().optional(),
  createInvestmentPair: z.boolean().optional(),
  // The cash half of a linked investment pair. The pair is one account to the
  // user, so its two ledgers are edited on one form: the fields above describe
  // the account, these describe the ledger that holds its money.
  cashAccountId: z.string().optional(),
  cashOpeningBalance: optionalNumber,
  cashDescription: z.string().optional(),
  cashAccountNumber: z.string().optional(),
  // Credit card statement fields
  statementDueDay: optionalNumberWithRange(1, 31),
  statementSettlementDay: optionalNumberWithRange(1, 31),
  // Loan-specific fields
  paymentAmount: optionalNumber,
  paymentFrequency: optionalEnum(paymentFrequencies),
  paymentStartDate: z.string().optional(),
  sourceAccountId: z.string().optional(),
  interestCategoryId: z.string().optional(),
  interestBookingMode: z.enum(['AUTO', 'SPLIT', 'SEPARATE']).optional(),
  overpaymentCategoryId: z.string().optional(),
  overpaymentMemo: z.string().max(255).optional(),
  overpaymentPayeeId: z.string().optional(),
  // Foreign-transaction fee (percentage)
  fxFeePercent: optionalNumberWithRange(0, 100),
  // Asset-specific fields
  assetCategoryId: z.string().optional(),
  dateAcquired: z.string().optional(),
  // Mortgage-specific fields. The two legacy flags are derived from the type
  // on submit; the prepayment mode is a LINEAR mortgage's alone.
  mortgageType: optionalEnum(MORTGAGE_TYPES),
  prepaymentMode: optionalEnum(PREPAYMENT_MODES),
  termMonths: optionalNumber,
  amortizationMonths: optionalNumber,
  mortgagePaymentFrequency: optionalEnum(mortgagePaymentFrequencies),
  // The amount originally borrowed, apart from the opening balance; shown on
  // both create and edit (`MortgageFields`).
  originalPrincipal: optionalNumber.nullable(),
  // Payment matching (create only): the rule that settles the bank's own
  // debit against each installment. `excess`/`shortfall` are never collected
  // here -- the server defaults them and they are editable in Tools > Rules.
  paymentMatchingEnabled: z.boolean().optional(),
  paymentMatchingPayeePattern: z.string().max(MAX_PAYMENT_MATCHING_PATTERN_LENGTH).optional(),
  paymentMatchingDescriptionPattern: z.string().max(MAX_PAYMENT_MATCHING_PATTERN_LENGTH).optional(),
}).superRefine((data, ctx) => {
  // Loan and mortgage payment setup is only collected when creating the account
  // (the payment fields are hidden while editing), so only enforce these on
  // create. The backend rejects the same gaps, but validating here gives clean,
  // localized, inline errors instead of a generic API toast -- and stops the
  // silent fall-through that would otherwise create a payment-less account.
  if (isEditing) {
    // A mortgage paid on an accelerated cadence cannot become LINEAR or
    // INTEREST_ONLY: acceleration is a fraction of an annuity's installment
    // (docs/specs/mortgage-types.md, section 5.1).
    if (
      data.accountType === 'MORTGAGE' &&
      data.mortgageType &&
      !storesConstantPayment(data.mortgageType) &&
      isAcceleratedFrequency(storedPaymentFrequency)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mortgageType'],
        message: t('validation.acceleratedNeedsAnnuity'),
      });
    }
    return;
  }

  const requireField = (
    condition: boolean,
    path: keyof typeof data,
    messageKey: string,
  ) => {
    if (condition) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [path],
        message: t(messageKey),
      });
    }
  };

  if (data.accountType === 'MORTGAGE') {
    requireField(!data.institutionId, 'institutionId', 'validation.institutionRequired');
    requireField(data.interestRate === undefined, 'interestRate', 'validation.interestRateRequired');
    requireField(!data.mortgagePaymentFrequency, 'mortgagePaymentFrequency', 'validation.paymentFrequencyRequired');
    requireField(!data.paymentStartDate, 'paymentStartDate', 'validation.paymentStartDateRequired');
    requireField(!data.sourceAccountId, 'sourceAccountId', 'validation.paymentAccountRequired');
    requireField(!data.amortizationMonths, 'amortizationMonths', 'validation.amortizationRequired');
    requireField(!data.interestCategoryId, 'interestCategoryId', 'validation.interestCategoryRequired');
  } else if (data.accountType === 'LOAN') {
    requireField(!data.institutionId, 'institutionId', 'validation.institutionRequired');
    requireField(data.interestRate === undefined, 'interestRate', 'validation.interestRateRequired');
    requireField(!data.paymentAmount, 'paymentAmount', 'validation.paymentAmountRequired');
    requireField(!data.paymentFrequency, 'paymentFrequency', 'validation.paymentFrequencyRequired');
    requireField(!data.paymentStartDate, 'paymentStartDate', 'validation.paymentStartDateRequired');
    requireField(!data.sourceAccountId, 'sourceAccountId', 'validation.paymentAccountRequired');
    requireField(!data.interestCategoryId, 'interestCategoryId', 'validation.interestCategoryRequired');
  }

  if (data.accountType === 'MORTGAGE' && data.paymentMatchingEnabled) {
    const payeePattern = data.paymentMatchingPayeePattern?.trim();
    if (!payeePattern) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentMatchingPayeePattern'],
        message: t('validation.paymentMatchingPayeePatternRequired'),
      });
    } else if (!payeePattern.includes('*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentMatchingPayeePattern'],
        message: t('validation.paymentMatchingPayeePatternWildcard'),
      });
    }
    const descriptionPattern = data.paymentMatchingDescriptionPattern?.trim();
    if (descriptionPattern && !descriptionPattern.includes('*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentMatchingDescriptionPattern'],
        message: t('validation.paymentMatchingDescriptionPatternWildcard'),
      });
    }
  }
});

type AccountFormData = z.infer<ReturnType<typeof buildAccountSchema>>;

/**
 * What a surface that creates an account on someone's behalf (a bank account
 * being linked) can start the create form with. Read once, when the form opens,
 * and only when creating: an edit always starts from the account itself.
 */
export interface AccountFormInitialValues {
  name?: string;
  accountType?: AccountFormData['accountType'];
  currencyCode?: string;
  accountNumber?: string;
  /**
   * A number starts the field there; `null` leaves it empty for the person to
   * enter; absent keeps the form's usual 0.
   */
  openingBalance?: number | null;
}

/**
 * What the form submits: its fields, with a LINEAR mortgage's prepayment mode
 * or the null every other type stores, and the payment-matching rule a new
 * mortgage asks for.
 */
type AccountSubmitData = Omit<
  AccountFormData,
  'prepaymentMode' | 'paymentMatchingEnabled' | 'paymentMatchingPayeePattern' | 'paymentMatchingDescriptionPattern' | 'icon'
> & {
  /** Null clears a stored icon on an edit. */
  icon?: string | null;
  prepaymentMode?: PrepaymentMode | null;
  paymentMatching?: PaymentMatching;
  loanFees?: LoanFeeInput[];
};

/** The cash ledger's own fields as the form loads them from the stored row. */
function cashFieldsFromRow(cash: Account) {
  return {
    cashOpeningBalance:
      cash.openingBalance !== undefined
        ? Math.round(Number(cash.openingBalance) * 100) / 100
        : undefined,
    cashDescription: cash.description || undefined,
    cashAccountNumber: cash.accountNumber || undefined,
  };
}

/**
 * Whether the submitted cash ledger fields differ from the stored row. A value
 * difference, not react-hook-form's `dirtyFields`: that diffs against the
 * form's mount-time defaults, and the pair loader fills these fields in after
 * mount, so any later edit marks them all dirty.
 */
function cashLedgerChanged(data: AccountFormData, cash: Account | null): boolean {
  if (!cash) return false;
  const loaded = cashFieldsFromRow(cash);
  return (
    data.cashOpeningBalance !== loaded.cashOpeningBalance ||
    (data.cashDescription || undefined) !== loaded.cashDescription ||
    (data.cashAccountNumber || undefined) !== loaded.cashAccountNumber
  );
}

/**
 * Whether a currency belongs on an account of this type: a crypto wallet holds
 * a `CRYPTO` currency, every other type a fiat one (INV-CRYPTO-001,
 * `docs/specs/crypto-accounts.md` decision 8). A row without a `kind` (an
 * older API) is fiat.
 */
function currencyFitsAccountType(
  currency: Pick<CurrencyInfo, 'kind'> | undefined,
  isCryptoAccount: boolean,
): boolean {
  return (currency?.kind === 'CRYPTO') === isCryptoAccount;
}

interface AccountFormProps {
  account?: Account;
  /** Prefill for a new account; ignored when `account` is given. */
  initialValues?: AccountFormInitialValues;
  onSubmit: (data: AccountSubmitData) => Promise<void>;
  onCancel: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
  /**
   * A mortgage type the person confirmed elsewhere (Loan Details' type
   * detector), set on the select as an unsaved change: the form opens dirty
   * and nothing is written until it is saved.
   */
  preselectedMortgageType?: MortgageType;
  /**
   * A new account's documents, held by the modal that creates it and
   * uploaded once the account exists. An edit manages saved documents instead.
   */
  stagedDocuments?: StagedAttachment[];
  onStagedDocumentsChange?: (files: StagedAttachment[]) => void;
}

export function AccountForm({
  account,
  initialValues,
  onSubmit,
  onCancel,
  onDirtyChange,
  submitRef,
  preselectedMortgageType,
  stagedDocuments,
  onStagedDocumentsChange,
}: AccountFormProps) {
  const t = useTranslations('accounts');
  const ts = useTranslations('sharedExpenses');
  const stripAccountName = useMainAccountName();
  const router = useRouter();

  const accountTypeOptions = [
    { value: 'CHEQUING', label: t('form.accountTypeOptions.chequing') },
    { value: 'SAVINGS', label: t('form.accountTypeOptions.savings') },
    { value: 'CREDIT_CARD', label: t('form.accountTypeOptions.creditCard') },
    { value: 'INVESTMENT', label: t('form.accountTypeOptions.investment') },
    { value: 'LOAN', label: t('form.accountTypeOptions.loan') },
    { value: 'LINE_OF_CREDIT', label: t('form.accountTypeOptions.lineOfCredit') },
    { value: 'MORTGAGE', label: t('form.accountTypeOptions.mortgage') },
    { value: 'ASSET', label: t('form.accountTypeOptions.asset') },
    { value: 'CASH', label: t('form.accountTypeOptions.cash') },
    { value: 'CRYPTO', label: t('form.accountTypeOptions.crypto') },
    { value: 'OTHER', label: t('form.accountTypeOptions.other') },
  ];
  const { formatCurrency } = useNumberFormat();
  const { defaultCurrency } = useExchangeRates();
  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  // Whether the currency list has answered: a failed load is not "no
  // cryptocurrency exists", so the hint below waits for a real answer.
  const [currenciesLoaded, setCurrenciesLoaded] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedAssetCategoryId, setSelectedAssetCategoryId] = useState<string>(account?.assetCategoryId || '');
  const [assetCategoryName, setAssetCategoryName] = useState<string>('');
  const [selectedInterestCategoryId, setSelectedInterestCategoryId] = useState<string>(account?.interestCategoryId || '');
  // A new mortgage's fees (docs/specs/mortgage-fees.md); the errors appear
  // once a save was attempted.
  const [loanFees, setLoanFees] = useState<LoanFeeDraft[]>([]);
  const [loanFeeErrors, setLoanFeeErrors] = useState<LoanFeeDraftErrors[] | undefined>(undefined);
  const [interestBookingMode, setInterestBookingMode] = useState<InterestBookingMode>(account?.interestBookingMode || 'AUTO');
  const [selectedOverpaymentCategoryId, setSelectedOverpaymentCategoryId] = useState<string>(account?.overpaymentCategoryId || '');
  const [selectedOverpaymentPayeeId, setSelectedOverpaymentPayeeId] = useState<string>(account?.overpaymentPayeeId || '');
  const [showLoanSetupDialog, setShowLoanSetupDialog] = useState(false);
  const [hasScheduledPayment, setHasScheduledPayment] = useState(!!account?.scheduledTransactionId);
  // Currency becomes locked once the account has any transactions so existing
  // balances are not silently re-denominated. Stays unlocked while loading.
  const [isCurrencyLocked, setIsCurrencyLocked] = useState(false);
  // The account whose lock state `canDelete` has answered. Until it answers
  // (or when it failed) an existing account's lock is unknown, and the type
  // picker keeps the account to its saved kind rather than clearing a
  // currency that may be locked.
  const [lockKnownFor, setLockKnownFor] = useState<string | null>(null);
  // Financial institution selection + inline create.
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [selectedInstitutionId, setSelectedInstitutionId] = useState<string>(account?.institutionId || '');
  const [showInstitutionModal, setShowInstitutionModal] = useState(false);
  const [pendingInstitutionName, setPendingInstitutionName] = useState('');
  // The cash half, when this account is one of a linked pair. Resolved after
  // mount, so the name field starts on the stored name and is re-based to the
  // shared one once we know there is a partner to share it with.
  const [cashHalf, setCashHalf] = useState<Account | null>(null);
  const [showCashSection, setShowCashSection] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
  } = useForm<AccountFormData>({
    resolver: zodResolver(buildAccountSchema(t, !!account, account?.paymentFrequency ?? null)) as Resolver<AccountFormData>,
    defaultValues: account
      ? {
          name: account.name,
          accountType: account.accountType,
          currencyCode: account.currencyCode,
          openingBalance: account.openingBalance !== undefined
            ? (account.accountType === 'LOAN' || account.accountType === 'MORTGAGE'
              ? Math.round(Math.abs(Number(account.openingBalance)) * 100) / 100
              : loadedEntryAmount(Number(account.openingBalance), account.currencyCode))
            : undefined,
          creditLimit: account.creditLimit
            ? Math.round(Number(account.creditLimit) * 100) / 100
            : undefined,
          lowBalanceThreshold:
            account.lowBalanceThreshold != null
              ? Number(account.lowBalanceThreshold)
              : undefined,
          highBalanceThreshold:
            account.highBalanceThreshold != null
              ? Number(account.highBalanceThreshold)
              : undefined,
          interestRate: account.interestRate != null ? Number(account.interestRate) : undefined,
          description: account.description || undefined,
          accountNumber: account.accountNumber || undefined,
          institutionId: account.institutionId || undefined,
          icon: account.icon ?? '',
          isFavourite: account.isFavourite || false,
          excludeFromNetWorth: account.excludeFromNetWorth || false,
          isTaxAdvantaged: account.isTaxAdvantaged === true,
          statementDueDay: account.statementDueDay || undefined,
          statementSettlementDay: account.statementSettlementDay || undefined,
          paymentAmount: account.paymentAmount
            ? Math.round(Number(account.paymentAmount) * 100) / 100
            : undefined,
          paymentFrequency: account.paymentFrequency as PaymentFrequency || undefined,
          paymentStartDate: account.paymentStartDate?.split('T')[0] || undefined,
          sourceAccountId: account.sourceAccountId || undefined,
          interestCategoryId: account.interestCategoryId || undefined,
          interestBookingMode: account.interestBookingMode || 'AUTO',
          overpaymentCategoryId: account.overpaymentCategoryId || undefined,
          overpaymentMemo: account.overpaymentMemo || undefined,
          overpaymentPayeeId: account.overpaymentPayeeId || undefined,
          fxFeePercent: account.fxFeePercent ?? undefined,
          assetCategoryId: account.assetCategoryId || undefined,
          dateAcquired: account.dateAcquired?.split('T')[0] || undefined,
          mortgageType: mortgageTypeOf(account),
          prepaymentMode: prepaymentModeOf(account),
          termMonths: account.termMonths || undefined,
          amortizationMonths: account.amortizationMonths || undefined,
          mortgagePaymentFrequency: (account as any).mortgagePaymentFrequency || undefined,
          originalPrincipal: account.originalPrincipal != null
            ? Math.round(Number(account.originalPrincipal) * 100) / 100
            : undefined,
        }
      : {
          currencyCode: initialValues?.currencyCode ?? defaultCurrency,
          ...(initialValues?.name ? { name: initialValues.name } : {}),
          // The type select shows its first option, Chequing, before anything
          // is picked; the default says so, so a field that depends on the
          // type (the tax-advantaged setting) reads the type the reader sees.
          accountType: initialValues?.accountType ?? 'CHEQUING',
          ...(initialValues?.accountNumber ? { accountNumber: initialValues.accountNumber } : {}),
          openingBalance:
            initialValues?.openingBalance === null
              ? undefined
              : (initialValues?.openingBalance ?? 0),
          isFavourite: false,
          excludeFromNetWorth: false,
          isTaxAdvantaged: false,
          paymentFrequency: 'MONTHLY' as PaymentFrequency,
          createInvestmentPair: true,
          mortgageType: 'ANNUITY',
          prepaymentMode: 'SHORTEN_TERM',
          paymentMatchingEnabled: false,
        },
  });

  // A staged document is an unsaved change: closing the window drops it.
  useFormDirtyNotify(
    isDirty || (stagedDocuments !== undefined && stagedDocuments.length > 0),
    onDirtyChange,
  );

  // Applied as an edit rather than as a default, so the field is dirty: the
  // unsaved-changes prompt guards it and the save sends it like a choice
  // made in the select.
  useEffect(() => {
    if (preselectedMortgageType) {
      setValue('mortgageType', preselectedMortgageType, { shouldDirty: true, shouldValidate: true });
    }
  }, [preselectedMortgageType, setValue]);

  // Retain the account's stored institution unless the user actually changed
  // the Institution field. The institution combobox marks the field dirty only
  // on real interaction (selecting, clearing, or creating an institution), so
  // an untouched edit of any other property omits institutionId entirely and
  // the backend keeps the stored value -- the form can never clobber it. Only
  // an explicit change or removal (which dirties the field, null on a clear) is
  // sent through (issue #806). Omitting rather than resending the loaded value
  // also avoids overwriting the stored institution with a stale form value.
  // Same reasoning as institutionId, applied to the cash ledger's own fields:
  // an untouched section must not be resent, or an edit of the account's name
  // would rewrite the cash half's balance and description with whatever the
  // form happened to load.
  const handleValidatedSubmit = useCallback(
    (data: AccountFormData) => {
      if (account?.managedPurpose === 'SHARED_SETTLEMENT') {
        return onSubmit({ name: data.name, description: data.description, accountType: account.accountType,
          currencyCode: account.currencyCode, excludeFromNetWorth: data.excludeFromNetWorth, isFavourite: data.isFavourite });
      }
      // A mortgage sends its type; any other account type sends none. The
      // prepayment mode belongs to a LINEAR mortgage alone: every other type
      // sends null, which is what the server stores for it whatever it is
      // sent.
      const {
        mortgageType,
        prepaymentMode,
        paymentMatchingEnabled,
        paymentMatchingPayeePattern,
        paymentMatchingDescriptionPattern,
        ...withoutMortgageType
      } = data;
      // An emptied icon is "none": null clears a stored one on an edit, and a
      // new account simply omits it. The tax-advantaged setting is offered
      // only on a type that holds money; a type changed away from one sends it
      // cleared, so a loan never keeps a flag its form no longer shows.
      const withIcon = {
        ...withoutMortgageType,
        icon: withoutMortgageType.icon || (account ? null : undefined),
        isTaxAdvantaged:
          accountTypeTakesTaxAdvantaged(data.accountType) && data.isTaxAdvantaged === true,
      };
      let payload: AccountSubmitData =
        data.accountType === 'MORTGAGE' && mortgageType
          ? {
              ...withIcon,
              mortgageType,
              prepaymentMode:
                mortgageType === 'LINEAR' ? (prepaymentMode ?? 'SHORTEN_TERM') : null,
            }
          : withIcon;
      // Payment matching is create-only, and the UI collects it only for a
      // mortgage: the trimmed pattern is what the rule is built from, so a
      // blank or whitespace-only pattern never reaches the server as one.
      if (
        !account &&
        data.accountType === 'MORTGAGE' &&
        paymentMatchingEnabled &&
        paymentMatchingPayeePattern?.trim()
      ) {
        payload.paymentMatching = {
          payeePattern: paymentMatchingPayeePattern.trim(),
          descriptionPattern: paymentMatchingDescriptionPattern?.trim() || undefined,
        };
      }
      // A new mortgage's fees, checked here as the server checks them.
      // Payment matching settles them as lines of each bank debit
      // (docs/specs/mortgage-fees.md section 8), so the two combine.
      if (!account && data.accountType === 'MORTGAGE' && loanFees.length > 0) {
        const feeErrors = loanFeeDraftErrors(loanFees, selectedInterestCategoryId);
        setLoanFeeErrors(feeErrors);
        if (feeErrors.some((e) => Object.keys(e).length > 0)) {
          return;
        }
        payload.loanFees = loanFeeDraftsToInputs(loanFees);
      }
      // Editing: an emptied threshold means "clear it", so send null rather than
      // omitting the field (which would leave the stored value untouched). Only
      // on edit -- CreateAccountDto does not carry these fields.
      if (account) {
        payload = {
          ...payload,
          lowBalanceThreshold: payload.lowBalanceThreshold ?? null,
          highBalanceThreshold: payload.highBalanceThreshold ?? null,
        };
        // Original Principal is shown for a mortgage edit; an emptied field
        // means "fall back to the opening balance", sent as an explicit null
        // (the update DTO's own meaning for it) rather than omitted, which
        // would leave a previously-saved value stuck on the account forever.
        if (data.accountType === 'MORTGAGE') {
          payload.originalPrincipal = payload.originalPrincipal ?? null;
        }
      }
      if (!cashLedgerChanged(data, cashHalf)) {
        const {
          cashAccountId: _id,
          cashOpeningBalance: _balance,
          cashDescription: _description,
          cashAccountNumber: _number,
          ...withoutCash
        } = payload;
        payload = withoutCash;
      }
      if (account && !dirtyFields.institutionId) {
        const { institutionId: _untouched, ...rest } = payload;
        return onSubmit(rest);
      }
      return onSubmit(payload);
    },
    [account, cashHalf, dirtyFields.institutionId, onSubmit, loanFees, selectedInterestCategoryId],
  );

  useFormSubmitRef(submitRef, handleSubmit, handleValidatedSubmit);

  const watchedCurrency = useWatch({ control, name: 'currencyCode' });
  const watchedIsFavourite = useWatch({ control, name: 'isFavourite' });
  // Account edits are owner-only. A delegate sets favourites from the
  // account list (their own overlay), so the in-form toggle is hidden for
  // them to avoid an owner-only save error.
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  const watchedAccountType = useWatch({ control, name: 'accountType' });
  const watchedIcon = useWatch({ control, name: 'icon' });
  const watchedName = useWatch({ control, name: 'name' });
  const watchedOpeningBalance = useWatch({ control, name: 'openingBalance' });
  const watchedCashOpeningBalance = useWatch({ control, name: 'cashOpeningBalance' });
  const watchedCreditLimit = useWatch({ control, name: 'creditLimit' });
  const watchedLowThreshold = useWatch({ control, name: 'lowBalanceThreshold' });
  const watchedHighThreshold = useWatch({
    control,
    name: 'highBalanceThreshold',
  });
  const watchedInterestRate = useWatch({ control, name: 'interestRate' });
  const watchedPaymentAmount = useWatch({ control, name: 'paymentAmount' });
  const watchedPaymentFrequency = useWatch({ control, name: 'paymentFrequency' });
  const watchedPaymentStartDate = useWatch({ control, name: 'paymentStartDate' });
  const currencySymbol = getCurrencySymbol(watchedCurrency || defaultCurrency);

  // Show investment pair checkbox only when creating a new INVESTMENT account
  const showInvestmentPairOption = !account && watchedAccountType === 'INVESTMENT';

  // Show credit card fields for CREDIT_CARD account type
  const isCreditCardAccount = watchedAccountType === 'CREDIT_CARD';

  // Show loan fields only for LOAN account type
  const isLoanAccount = watchedAccountType === 'LOAN';

  // Show asset fields only for ASSET account type
  const isAssetAccount = watchedAccountType === 'ASSET';

  // A crypto wallet: a coin's currency, no credit limit and no interest rate.
  const isCryptoAccount = watchedAccountType === 'CRYPTO';
  const watchedDateAcquired = useWatch({ control, name: 'dateAcquired' });

  // Show mortgage fields only for MORTGAGE account type
  const isMortgageAccount = watchedAccountType === 'MORTGAGE';
  const watchedMortgageType = useWatch({ control, name: 'mortgageType' });
  const watchedTermMonths = useWatch({ control, name: 'termMonths' });
  const watchedAmortizationMonths = useWatch({ control, name: 'amortizationMonths' });
  const watchedMortgagePaymentFrequency = useWatch({ control, name: 'mortgagePaymentFrequency' });
  const watchedSourceAccountId = useWatch({ control, name: 'sourceAccountId' });
  const watchedOriginalPrincipal = useWatch({ control, name: 'originalPrincipal' });
  const watchedPaymentMatchingEnabled = useWatch({ control, name: 'paymentMatchingEnabled' });
  const watchedPaymentMatchingPayeePattern = useWatch({ control, name: 'paymentMatchingPayeePattern' });
  const watchedPaymentMatchingDescriptionPattern = useWatch({ control, name: 'paymentMatchingDescriptionPattern' });

  // Resolve the linked pair when editing an investment account. A standalone
  // or orphaned account 400s here and simply keeps the single-account form.
  const editingAccountId = account?.id;
  const isInvestmentEdit = account?.accountType === 'INVESTMENT';
  useEffect(() => {
    if (!editingAccountId || !isInvestmentEdit) return;
    let cancelled = false;
    accountsApi
      .getInvestmentPair(editingAccountId)
      .then((pair) => {
        if (cancelled) return;
        setCashHalf(pair.cashAccount);
        // Both halves are stored under the same base name with different
        // suffixes, so the field edits the base. The server re-suffixes both.
        setValue('name', stripAccountName(pair.brokerageAccount.name, pair.brokerageAccount.accountSubType));
        setValue('cashAccountId', pair.cashAccount.id);
        const loaded = cashFieldsFromRow(pair.cashAccount);
        setValue('cashOpeningBalance', loaded.cashOpeningBalance);
        setValue('cashDescription', loaded.cashDescription);
        setValue('cashAccountNumber', loaded.cashAccountNumber);
      })
      .catch(() => {
        // Not part of a pair.
      });
    return () => {
      cancelled = true;
    };
  }, [editingAccountId, isInvestmentEdit, setValue, stripAccountName]);

  // Load supported currencies
  const loadCurrencies = useCallback(() => {
    exchangeRatesApi
      .getCurrencies()
      .then((list) => {
        setCurrencies(list);
        setCurrenciesLoaded(true);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadCurrencies();
  }, [loadCurrencies]);

  // Load financial institutions for the selector
  useEffect(() => {
    institutionsApi.getAll().then(setInstitutions).catch(() => {});
  }, []);

  const institutionOptions = useMemo(
    () => institutions.map((i) => ({ value: i.id, label: i.name, subtitle: i.website })),
    [institutions],
  );

  const accountInstitutionId = account?.institutionId;
  const initialInstitutionName = useMemo(() => {
    if (!accountInstitutionId) return '';
    return institutions.find((i) => i.id === accountInstitutionId)?.name || '';
  }, [accountInstitutionId, institutions]);

  // The currently selected institution's name, to prefill the payment-matching
  // payee pattern (`*<institution>*`) once the switch is turned on.
  const selectedInstitutionName = useMemo(
    () => institutions.find((i) => i.id === selectedInstitutionId)?.name ?? '',
    [institutions, selectedInstitutionId],
  );

  const handleInstitutionChange = (value: string) => {
    setSelectedInstitutionId(value);
    // The combobox only reports changes from real user interaction, so an
    // empty value here means the user explicitly cleared the field. When
    // editing, encode that as null -- the explicit "clear the stored
    // institution" signal -- so the submit layer never has to infer a clear
    // from a merely absent value (issue #806). On create there is nothing to
    // clear, so an empty selection stays undefined and is stripped on submit.
    setValue('institutionId', value || (account ? null : undefined), {
      shouldDirty: true,
    });
  };

  const handleInstitutionCreate = (name: string) => {
    setPendingInstitutionName(name);
    setShowInstitutionModal(true);
  };

  const handleInstitutionCreated = async (data: {
    name: string;
    website: string;
    country?: string;
  }) => {
    try {
      const created = await institutionsApi.create(data);
      setInstitutions((prev) => [created, ...prev]);
      setSelectedInstitutionId(created.id);
      setValue('institutionId', created.id, { shouldDirty: true });
      setShowInstitutionModal(false);
      toast.success(t('toasts.institutionCreated', { name: created.name }));
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.institutionCreateFailed')));
      throw error;
    }
  };

  // For existing accounts, check whether any transactions exist. The backend
  // rejects currency changes once transactions are present; mirror that in the
  // UI by locking the field with an explanatory tooltip.
  useEffect(() => {
    if (!account?.id) return;
    accountsApi
      .canDelete(account.id)
      .then(({ transactionCount, investmentTransactionCount }) => {
        setIsCurrencyLocked(
          transactionCount > 0 || investmentTransactionCount > 0,
        );
        setLockKnownFor(account.id);
      })
      .catch((error) => {
        logger.error('Failed to load account transaction count:', error);
      });
  }, [account?.id]);

  // Re-sync the currency select value after options load.
  // react-hook-form's register sets the select value on mount, but if options
  // haven't loaded yet, the browser ignores it. When options arrive, the select
  // defaults to the first option instead of the form's actual value.
  useEffect(() => {
    if (currencies.length > 0) {
      const current = getValues('currencyCode');
      if (current) {
        setValue('currencyCode', current, { shouldDirty: false });
      }
    }
  }, [currencies, setValue, getValues]);

  // Build currency options: only the currencies of the kind this account type
  // holds, default currency first, then alphabetical. A currency cleared by a
  // type switch shows the placeholder rather than a first option the form does
  // not hold.
  const currencyOptions = useMemo(() => {
    const sorted = currencies
      .filter((c) => currencyFitsAccountType(c, isCryptoAccount))
      .sort((a, b) => {
        if (a.code === defaultCurrency) return -1;
        if (b.code === defaultCurrency) return 1;
        return a.code.localeCompare(b.code);
      });
    const options = sorted.map((c) => ({
      value: c.code,
      label: `${c.code} - ${c.name} (${c.symbol})`,
    }));
    return watchedCurrency
      ? options
      : [{ value: '', label: t('form.currencyPlaceholder') }, ...options];
  }, [currencies, defaultCurrency, isCryptoAccount, watchedCurrency, t]);

  const showNoCryptoCurrencyHint =
    isCryptoAccount &&
    currenciesLoaded &&
    !currencies.some((c) => currencyFitsAccountType(c, true));

  // The hint sends the reader to the Currencies page in another tab; the list
  // is read again when they come back, so the coin they added can be chosen
  // without reopening the form.
  useEffect(() => {
    if (!showNoCryptoCurrencyHint) return;
    window.addEventListener('focus', loadCurrencies);
    return () => window.removeEventListener('focus', loadCurrencies);
  }, [showNoCryptoCurrencyHint, loadCurrencies]);

  // Whether an existing account's lock is still unknown: `canDelete` has not
  // answered for it, or failed. Treated as locked to the saved kind, so a type
  // switch made before the answer cannot clear a locked BTC to ''.
  const lockUnknown = !!account?.id && lockKnownFor !== account.id;
  const holdsSavedKind = isCurrencyLocked || lockUnknown;

  // Switching between a crypto wallet and any other type clears a currency of
  // the other kind; a currency that still fits is kept. A currency locked by
  // the account's transactions (or whose lock is not known yet) is never
  // cleared: the type picker offers only the types of its kind
  // (`accountTypeSelectOptions`).
  const accountTypeField = register('accountType');
  const handleAccountTypeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    void accountTypeField.onChange(event);
    if (holdsSavedKind) return;
    const current = getValues('currencyCode');
    if (!current) return;
    const info = currencies.find((c) => c.code === current);
    if (!currencyFitsAccountType(info, event.target.value === 'CRYPTO')) {
      setValue('currencyCode', '', { shouldDirty: true });
    }
  };

  // A locked currency holds the account to its kind (INV-CRYPTO-001): a wallet
  // cannot become a fiat type, nor a fiat account a wallet, because either
  // needs a currency of the other kind. The saved type gives the kind, since
  // the locked currency is the saved one. While the lock is unknown the same
  // options are disabled, without the tooltip that says why.
  const lockedToCrypto = holdsSavedKind && account ? account.accountType === 'CRYPTO' : null;
  const accountTypeSelectOptions =
    lockedToCrypto === null
      ? accountTypeOptions
      : accountTypeOptions.map((option) => ({
          ...option,
          disabled: (option.value === 'CRYPTO') !== lockedToCrypto,
        }));

  // Every type's opening balance and balance alert thresholds are entered at
  // the currency's entry places (`entryDecimalPlaces`): a registered coin's
  // own, four for a coin the registry has not loaded, two for any other code.
  // A late registry load redraws the input at the coin's places, so the form
  // subscribes to it.
  useCurrencyDecimalsVersion();
  const amountDecimalPlaces = entryDecimalPlaces(watchedCurrency);

  // Load accounts and categories when LOAN, MORTGAGE, LINE_OF_CREDIT, or ASSET
  // type is selected (for the source-account and value-change/interest category
  // pickers). Other account types don't need them.
  const isLineOfCreditAccount = watchedAccountType === 'LINE_OF_CREDIT';
  useEffect(() => {
    const needData =
      isLoanAccount || isMortgageAccount || isLineOfCreditAccount || isAssetAccount;
    if (!needData) return;

    const loadData = async () => {
      try {
        const [categoriesData, accountsData] = await Promise.all([
          categoriesApi.getAll(),
          accountsApi.getAll(false),
        ]);
        setCategories(categoriesData);
        if (accountsData) {
          // Filter out loan and mortgage accounts from source account options
          setAccounts(accountsData.filter(
              (a) =>
                !a.managedPurpose && a.accountType !== 'LOAN' && a.accountType !== 'MORTGAGE',),);
        }
        // No default interest category: a name lookup cannot find the user's
        // own (translated or mortgage-specific) category, so the form requires
        // a choice instead (INV-LOAN-010).
      } catch (error) {
        logger.error('Failed to load accounts/categories:', error);
      }
    };
    loadData();
  }, [isLoanAccount, isMortgageAccount, isLineOfCreditAccount, isAssetAccount]);

  // The payment-source select is uncontrolled and mounts before its options
  // load, so the browser drops the saved account and shows the placeholder.
  // Re-apply the form value once the options have rendered.
  useEffect(() => {
    const sourceAccountId = getValues('sourceAccountId');
    if (accounts.length > 0 && sourceAccountId) {
      setValue('sourceAccountId', sourceAccountId);
    }
  }, [accounts, getValues, setValue]);

  const toggleFavourite = () => {
    setValue('isFavourite', !watchedIsFavourite, { shouldDirty: true });
  };

  const handleImportQif = () => {
    if (account) {
      const accountId = account.id;
      // Close the modal first so its history entry is cleaned up
      // before navigating. Without this, the Modal's unmount cleanup
      // calls history.back() which navigates away from the import page.
      onCancel();
      setTimeout(() => {
        router.push(`/import?accountId=${accountId}`);
      }, 100);
    }
  };

  const handleViewLoanDetails = () => {
    if (account) {
      const accountId = account.id;
      // Close the modal first so its history entry is cleaned up before
      // navigating. Without this, the Modal's unmount cleanup calls
      // history.back() which navigates away from the account detail page.
      onCancel();
      setTimeout(() => {
        router.push(`/accounts/${accountId}#rate-history`);
      }, 100);
    }
  };

  const [showExportModal, setShowExportModal] = useState(false);

  // Handle interest category selection (for loan/mortgage)
  const handleInterestCategoryChange = (categoryId: string) => {
    setSelectedInterestCategoryId(categoryId);
    setValue('interestCategoryId', categoryId || '', { shouldDirty: true, shouldValidate: true });
  };

  const handleInterestBookingModeChange = (mode: InterestBookingMode) => {
    setInterestBookingMode(mode);
    setValue('interestBookingMode', mode, { shouldDirty: true, shouldValidate: true });
  };

  // Overpayment recognition: category and payee that mark a payment as a
  // standalone overpayment (100% principal). Saved with the account on submit.
  const handleOverpaymentCategoryChange = (categoryId: string) => {
    setSelectedOverpaymentCategoryId(categoryId);
    setValue('overpaymentCategoryId', categoryId || '', { shouldDirty: true, shouldValidate: true });
  };

  const handleOverpaymentPayeeChange = (payeeId: string) => {
    setSelectedOverpaymentPayeeId(payeeId);
    setValue('overpaymentPayeeId', payeeId || '', { shouldDirty: true, shouldValidate: true });
  };

  // Handle asset category selection
  const handleAssetCategoryChange = (categoryId: string, name: string) => {
    setAssetCategoryName(name);
    if (categoryId) {
      setSelectedAssetCategoryId(categoryId);
      setValue('assetCategoryId', categoryId, { shouldDirty: true, shouldValidate: true });
    }
  };

  // A category typed into a mortgage fee's picker, through the one helper
  // every picker creates with ("Parent: Child" included). Answers the new
  // category for the fee editor to select; null when nothing was created.
  const handleLoanFeeCategoryCreate = async (name: string): Promise<Category | null> => {
    try {
      const result = await createCategoryFromInput(name, categories, { type: 'expense' });
      if (!result) return null;
      setCategories(prev => [...prev, ...result.created]);
      toast.success(
        result.parentName
          ? t('toasts.categoryCreatedNested', { parent: result.parentName, name: result.category.name })
          : t('toasts.categoryCreated', { name: result.category.name }),
      );
      return result.category;
    } catch (error) {
      logger.error('Failed to create category:', error);
      toast.error(getErrorMessage(error, t('toasts.categoryCreateFailed')));
      return null;
    }
  };

  // Handle asset category creation - supports "Parent: Child" format
  const handleAssetCategoryCreate = async (name: string) => {
    try {
      const result = await createCategoryFromInput(name, categories, {
        type: 'expense', // Asset value changes are typically not income
      });
      if (!result) return;
      setCategories(prev => [...prev, ...result.created]);
      setSelectedAssetCategoryId(result.category.id);
      setAssetCategoryName(result.displayName);
      setValue('assetCategoryId', result.category.id, { shouldDirty: true, shouldValidate: true });

      if (result.parentName) {
        toast.success(
          t('toasts.categoryCreatedNested', {
            parent: result.parentName,
            name: result.category.name,
          }),
        );
      } else {
        toast.success(t('toasts.categoryCreated', { name: result.category.name }));
      }
    } catch (error) {
      logger.error('Failed to create category:', error);
      toast.error(getErrorMessage(error, t('toasts.categoryCreateFailed')));
    }
  };

  if (account?.managedPurpose === "SHARED_SETTLEMENT") {
    return (
      <form
        onSubmit={handleSubmit(handleValidatedSubmit)}
        className="space-y-4"
      >
        <p className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-3 text-sm">
          {ts("managedHelp")}
        </p>
        <Input
          label={t("form.accountName")}
          error={errors.name?.message}
          {...register("name")}
        />
        <Input label={t("form.description")} {...register("description")} />
        <Controller
          name="excludeFromNetWorth"
          control={control}
          render={({ field }) => (
            <label className="flex items-center gap-3">
              <ToggleSwitch
                checked={!!field.value}
                onChange={field.onChange}
                label={t("form.excludeFromNetWorth")}
              />
              <span className="text-sm font-medium">
                {t("form.excludeFromNetWorth")}
              </span>
            </label>
          )}
        />
        {account.sharedExpenseGroupId && (
          <div>
            <ButtonLink
              variant="outline"
              href={`/shared-expenses/private-finances/${account.sharedExpenseGroupId}`}
            >
              {ts("myFinances")}
            </ButtonLink>
          </div>
        )}
        <FormActions
          onCancel={onCancel}
          submitLabel={ts("saveChanges")}
          isSubmitting={isSubmitting}
        />
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit(handleValidatedSubmit)} className="space-y-4">
      <Input
        label={t('form.accountName')}
        error={errors.name?.message}
        {...register('name')}
      />

      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="flex items-center mb-1">
            <label
              htmlFor="select-account-type"
              className="block text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              {t('form.accountType')}
            </label>
            {isCurrencyLocked && lockedToCrypto !== null && (
              <InfoTooltip text={t('form.accountTypeKindLocked')} />
            )}
          </div>
          <Select
            id="select-account-type"
            options={accountTypeSelectOptions}
            error={errors.accountType?.message}
            {...accountTypeField}
            onChange={handleAccountTypeChange}
          />
        </div>

        {/* The account's own icon, picked as a category's is; when set it
            stands in for the institution's logo everywhere the account is
            drawn (AccountLogo). */}
        <div>
          <input type="hidden" {...register('icon')} />
          <IconPicker
            label={t('form.icon')}
            value={watchedIcon || null}
            onChange={(icon) => setValue('icon', icon, { shouldDirty: true })}
            onClear={() => setValue('icon', '', { shouldDirty: true })}
            clearLabel={t('form.iconNone')}
            suggestFor={watchedName}
          />
        </div>
      </div>

      {/* Investment account pair option */}
      {showInvestmentPairOption && (
        <div className="flex items-start gap-3 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
          <input
            type="checkbox"
            id="createInvestmentPair"
            className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            {...register('createInvestmentPair')}
          />
          <label htmlFor="createInvestmentPair" className="flex-1">
            <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('form.investmentPairTitle')}
            </span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('form.investmentPairDescription')}
            </span>
          </label>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="flex items-center mb-1">
            <label
              htmlFor="select-currency"
              className="block text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              {t('form.currency')}
            </label>
            {isCurrencyLocked && (
              <InfoTooltip text={t('form.currencyLocked')} />
            )}
          </div>
          <Select
            id="select-currency"
            options={currencyOptions}
            error={errors.currencyCode?.message}
            disabled={isCurrencyLocked}
            className={isCurrencyLocked ? 'opacity-60' : undefined}
            {...register('currencyCode')}
          />
        </div>

        <CurrencyInput
          label={isLoanAccount ? t('form.loanAmount') : isMortgageAccount ? t('form.mortgageAmount') : t('form.openingBalance')}
          prefix={currencySymbol}
          value={watchedOpeningBalance}
          onChange={(value) => setValue('openingBalance', value, { shouldValidate: true })}
          error={errors.openingBalance?.message}
          allowNegative={!isLoanAccount && !isMortgageAccount}
          decimalPlaces={amountDecimalPlaces}
        />
      </div>

      {showNoCryptoCurrencyHint && (
        <div
          role="note"
          className="rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-3"
        >
          <p className="text-sm text-blue-700 dark:text-blue-300">
            {t.rich('form.noCryptoCurrencies', {
              currencies: (chunks) => (
                <Link
                  href="/currencies"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline hover:text-blue-900 dark:hover:text-blue-100"
                >
                  {chunks}
                </Link>
              ),
              guide: (chunks) => (
                <HelpLink
                  link="cryptoCurrencies"
                  className="font-medium underline hover:text-blue-900 dark:hover:text-blue-100"
                >
                  {chunks}
                </HelpLink>
              ),
            })}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <Input
          label={t('form.accountNumber')}
          error={errors.accountNumber?.message}
          {...register('accountNumber')}
        />

        <Combobox
          label={(isLoanAccount || isMortgageAccount) ? t('form.institutionRequired') : t('form.institution')}
          placeholder={t('form.institutionPlaceholder')}
          options={institutionOptions}
          value={selectedInstitutionId}
          initialDisplayValue={initialInstitutionName}
          onChange={handleInstitutionChange}
          onCreateNew={handleInstitutionCreate}
          allowCustomValue
          valueIsId
          usePortal
          alwaysShowSubtitle
          error={errors.institutionId?.message}
        />
      </div>

      {/* Balance-threshold alerts (edit only; docs/specs/balance-threshold-notifications.md) */}
      <div className="grid grid-cols-2 gap-4">
        {!isAssetAccount && !isLoanAccount && !isMortgageAccount && !isCryptoAccount && (
          <CurrencyInput
            label={t('form.creditLimit')}
            prefix={currencySymbol}
            value={watchedCreditLimit}
            onChange={(value) => setValue('creditLimit', value, { shouldValidate: true })}
            error={errors.creditLimit?.message}
            allowNegative={false}
          />
        )}

        {!isAssetAccount && !isCryptoAccount && (
          <Controller
            name="interestRate"
            control={control}
            render={({ field }) => (
              <NumericInput
                label={(isLoanAccount || isMortgageAccount) ? t('form.interestRateRequired') : t('form.interestRateOptional')}
                decimalPlaces={INTEREST_RATE_DECIMALS}
                trimZeros
                min={0}
                max={100}
                suffix="%"
                error={errors.interestRate?.message}
                value={field.value}
                onChange={field.onChange}
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
              />
            )}
          />
        )}

        <div {...tourAnchor(TOUR_ANCHORS.accountFxFeePercent)}>
          <Controller
            name="fxFeePercent"
            control={control}
            render={({ field }) => (
              <NumericInput
                label={t('form.fxFeeTitle')}
                decimalPlaces={2}
                min={0}
                max={100}
                suffix="%"
                error={errors.fxFeePercent?.message}
                value={field.value}
                onChange={field.onChange}
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
              />
            )}
          />
        </div>
      </div>

      {/* Credit card statement date fields */}
      {account && (
        <div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('form.balanceAlertsHeading')}
          </p>
          <div className="grid grid-cols-2 gap-4">
            <CurrencyInput
              label={t('form.lowBalanceThreshold')}
              prefix={currencySymbol}
              decimalPlaces={amountDecimalPlaces}
              value={watchedLowThreshold ?? undefined}
              onChange={(value) =>
                setValue('lowBalanceThreshold', value ?? null, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              error={errors.lowBalanceThreshold?.message}
            />
            <CurrencyInput
              label={t('form.highBalanceThreshold')}
              prefix={currencySymbol}
              decimalPlaces={amountDecimalPlaces}
              value={watchedHighThreshold ?? undefined}
              onChange={(value) =>
                setValue('highBalanceThreshold', value ?? null, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              error={errors.highBalanceThreshold?.message}
            />
          </div>
        </div>
      )}

      {/* Credit card statement date fields */}
      {isCreditCardAccount && (
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('form.statementDates')}
          </h4>
          <div className="grid grid-cols-2 gap-4">
            <Controller
              name="statementDueDay"
              control={control}
              render={({ field }) => (
                <NumericInput
                  label={t('form.statementDueDay')}
                  decimalPlaces={0}
                  min={1}
                  max={31}
                  placeholder={t('form.statementDueDayPlaceholder')}
                  error={errors.statementDueDay?.message}
                  value={field.value}
                  onChange={field.onChange}
                  name={field.name}
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />

            <div>
              <div className="flex items-center mb-1">
                <label
                  htmlFor="account-statement-settlement-day"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  {t('form.statementSettlementDay')}
                </label>
                <InfoTooltip text={t('form.statementSettlementDayTooltip')} align="right" />
              </div>
              <Controller
                name="statementSettlementDay"
                control={control}
                render={({ field }) => (
                  <NumericInput
                    id="account-statement-settlement-day"
                    decimalPlaces={0}
                    min={1}
                    max={31}
                    placeholder={t('form.statementSettlementDayPlaceholder')}
                    error={errors.statementSettlementDay?.message}
                    value={field.value}
                    onChange={field.onChange}
                    name={field.name}
                    onBlur={field.onBlur}
                    ref={field.ref}
                  />
                )}
              />
            </div>
          </div>
        </div>
      )}

      {isLoanAccount && !account && (
        <LoanFields
          currencySymbol={currencySymbol}
          watchedCurrency={watchedCurrency}
          paymentAmount={watchedPaymentAmount}
          interestRate={watchedInterestRate}
          paymentFrequency={watchedPaymentFrequency}
          paymentStartDate={watchedPaymentStartDate}
          openingBalance={watchedOpeningBalance}
          sourceAccountId={watchedSourceAccountId}
          setValue={setValue}
          register={register}
          errors={errors}
          accounts={accounts}
          categories={categories}
          formatCurrency={formatCurrency}
          selectedInterestCategoryId={selectedInterestCategoryId}
          handleInterestCategoryChange={handleInterestCategoryChange}
          interestBookingMode={interestBookingMode}
          handleInterestBookingModeChange={handleInterestBookingModeChange}
          selectedOverpaymentCategoryId={selectedOverpaymentCategoryId}
          handleOverpaymentCategoryChange={handleOverpaymentCategoryChange}
          selectedOverpaymentPayeeId={selectedOverpaymentPayeeId}
          handleOverpaymentPayeeChange={handleOverpaymentPayeeChange}
        />
      )}

      {isMortgageAccount && (
        <MortgageFields
          watchedCurrency={watchedCurrency}
          openingBalance={watchedOpeningBalance}
          interestRate={watchedInterestRate}
          paymentStartDate={watchedPaymentStartDate}
          mortgageType={watchedMortgageType}
          onViewLoanDetails={account ? handleViewLoanDetails : undefined}
          termMonths={watchedTermMonths}
          amortizationMonths={watchedAmortizationMonths}
          mortgagePaymentFrequency={watchedMortgagePaymentFrequency}
          setValue={setValue}
          register={register}
          errors={errors}
          accounts={accounts}
          categories={categories}
          formatCurrency={formatCurrency}
          isEditing={!!account}
          sourceAccountId={watchedSourceAccountId}
          originalPrincipal={watchedOriginalPrincipal ?? undefined}
          paymentMatchingEnabled={watchedPaymentMatchingEnabled}
          paymentMatchingPayeePattern={watchedPaymentMatchingPayeePattern}
          paymentMatchingDescriptionPattern={watchedPaymentMatchingDescriptionPattern}
          institutionName={selectedInstitutionName}
          selectedInterestCategoryId={selectedInterestCategoryId}
          handleInterestCategoryChange={handleInterestCategoryChange}
          interestBookingMode={interestBookingMode}
          handleInterestBookingModeChange={handleInterestBookingModeChange}
          selectedOverpaymentCategoryId={selectedOverpaymentCategoryId}
          handleOverpaymentCategoryChange={handleOverpaymentCategoryChange}
          selectedOverpaymentPayeeId={selectedOverpaymentPayeeId}
          handleOverpaymentPayeeChange={handleOverpaymentPayeeChange}
          loanFees={account ? undefined : loanFees}
          onLoanFeesChange={account ? undefined : setLoanFees}
          loanFeeErrors={loanFeeErrors}
          onCreateLoanFeeCategory={handleLoanFeeCategoryCreate}
        />
      )}

      {/* The cash ledger of a linked pair. Its own fields live here because
          the pair is one account: without this there is no route to the cash
          half's opening balance at all once the list shows a single row. */}
      {account && !hasScheduledPayment &&
        (isLoanAccount || isMortgageAccount) && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4">
          <p className="text-sm text-amber-800 dark:text-amber-300 mb-2">
            {t('form.noScheduledPayments')}
          </p>
          <button
            type="button"
            onClick={() => setShowLoanSetupDialog(true)}
            className="inline-flex items-center px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
          >
            {t('form.setUpRecurringPayments')}
          </button>
        </div>
      )}

      {showLoanSetupDialog && account && (
        <LoanPaymentSetupDialog
          isOpen={showLoanSetupDialog}
          onClose={() => setShowLoanSetupDialog(false)}
          loanAccount={{
            accountId: account.id,
            accountName: account.name,
            accountType: account.accountType,
            currencyCode: account.currencyCode,
            // The type travels: the dialog submits its own select, so
            // starting it at ANNUITY on a Canadian fixed-rate mortgage turned
            // the convention off on save and offered cadences the server
            // refuses.
            mortgageType: mortgageTypeOf(account),
            prepaymentMode: account.prepaymentMode ?? null,
          }}
          accounts={accounts}
          onSetupComplete={() => {
            setShowLoanSetupDialog(false);
            setHasScheduledPayment(true);
            router.refresh();
          }}
        />
      )}

      {isAssetAccount && (
        <AssetFields
          categories={categories}
          selectedAssetCategoryId={selectedAssetCategoryId}
          assetCategoryName={assetCategoryName}
          accountAssetCategoryId={account?.assetCategoryId}
          handleAssetCategoryChange={handleAssetCategoryChange}
          handleAssetCategoryCreate={handleAssetCategoryCreate}
          register={register}
          setValue={setValue}
          errors={errors}
          watchedDateAcquired={watchedDateAcquired}
        />
      )}

      <Input
        label={t('form.description')}
        error={errors.description?.message}
        {...register('description')}
      />

      {/* Favourite star toggle */}
      {cashHalf && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700">
          <button
            type="button"
            onClick={() => setShowCashSection((open) => !open)}
            aria-expanded={showCashSection}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('form.cashSection.title')}
            </span>
            <ChevronDownIcon className={`h-4 w-4 text-gray-500 transition-transform ${showCashSection ? '' : '-rotate-90'}`} aria-hidden="true" />
          </button>
          {showCashSection && (
            <div className="space-y-4 border-t border-gray-200 px-4 py-4 dark:border-gray-700">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('form.cashSection.description')}
              </p>
              <CurrencyInput
                id="cashOpeningBalance"
                label={t('form.cashSection.openingBalance')}
                value={watchedCashOpeningBalance}
                onChange={(value) =>
                  setValue('cashOpeningBalance', value, {
                    shouldValidate: true,
                    shouldDirty: true,
                  })
                }
                error={errors.cashOpeningBalance?.message}
                prefix={currencySymbol}
              />
              <Input
                label={t('form.cashSection.accountNumber')}
                error={errors.cashAccountNumber?.message}
                {...register('cashAccountNumber')}
              />
              <Input
                label={t('form.cashSection.descriptionField')}
                error={errors.cashDescription?.message}
                {...register('cashDescription')}
              />
            </div>
          )}
        </div>
      )}

      {accountTypeTakesTaxAdvantaged(watchedAccountType) && (
        <div
          className="flex items-start gap-3 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600"
          {...tourAnchor(TOUR_ANCHORS.accountTaxAdvantaged)}
        >
          <Controller
            name="isTaxAdvantaged"
            control={control}
            render={({ field }) => (
              <ToggleSwitch
                checked={!!field.value}
                onChange={field.onChange}
                label={t('form.taxAdvantaged')}
              />
            )}
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {t('form.taxAdvantaged')}
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {t('form.taxAdvantagedHint')}
            </span>
          </span>
        </div>
      )}

      {/* Hidden input for form registration */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!isDelegateView && (
        <button
          type="button"
          onClick={toggleFavourite}
          className="flex items-center gap-2 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
          title={watchedIsFavourite ? t('form.removeFromFavourites') : t('form.addToFavourites')}
        >
          <svg
            className={`w-5 h-5 transition-colors ${
              watchedIsFavourite
                ? 'text-yellow-500 fill-current'
                : 'text-gray-400 dark:text-gray-500'
            }`}
            fill={watchedIsFavourite ? 'currentColor' : 'none'}
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
            />
          </svg>
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {watchedIsFavourite ? t('form.favourite') : t('form.addToFavourites')}
          </span>
        </button>
        )}
        {/* Import/Export buttons - only shown when editing */}
        <input type="hidden" {...register('isFavourite')} />

        <div className="flex items-center gap-3 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600">
          <Controller
            name="excludeFromNetWorth"
            control={control}
            render={({ field }) => (
              <ToggleSwitch
                checked={!!field.value}
                onChange={field.onChange}
                label={t('form.excludeFromNetWorth')}
              />
            )}
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {t('form.excludeFromNetWorth')}
          </span>
        </div>

        {/* Joint sharing summary - only when editing an account already shared */}
        {account && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleImportQif}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              title={t('form.importTitle')}
            >
              <svg
                className="w-5 h-5 text-gray-500 dark:text-gray-400"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                />
              </svg>
              <span className="hidden sm:inline text-sm text-gray-700 dark:text-gray-300">
                {t('form.importLabel')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowExportModal(true)}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              title={t('form.exportTitle')}
            >
              <ArrowDownTrayIcon className="w-5 h-5 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <span className="hidden sm:inline text-sm text-gray-700 dark:text-gray-300">{t('form.exportLabel')}</span>
            </button>
          </div>
        )}
      </div>

      <AccountFormDocuments
        account={account}
        stagedFiles={stagedDocuments}
        onStagedFilesChange={onStagedDocumentsChange}
      />

      {/* Inline create-institution modal (stacked on top of the account form) */}
      {account && account.jointGranteeCount !== undefined && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-3 py-2">
          <span className="text-sm text-amber-800 dark:text-amber-200">
            {t('form.jointSharedWith', { count: account.jointGranteeCount })}
          </span>
          <a
            href="/settings/shared-access"
            className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap"
          >
            {t('form.jointManage')}
          </a>
        </div>
      )}

      {/* Inline create-institution modal (stacked on top of the account form) */}
      <FormActions
        anchorProps={tourAnchor(TOUR_ANCHORS.accountFormActions)}
        onCancel={onCancel}
        submitLabel={account ? t('form.updateAccount') : t('form.createAccount')}
        isSubmitting={isSubmitting}
      />

      {account && (
        <AccountExportModal
          isOpen={showExportModal}
          onClose={() => setShowExportModal(false)}
          accountId={account.id}
          accountName={account.name}
        />
      )}

      {/* Inline create-institution modal (stacked on top of the account form) */}
      <Modal
        isOpen={showInstitutionModal}
        onClose={() => setShowInstitutionModal(false)}
        maxWidth="lg"
        className="p-6"
        pushHistory
        title={t('form.newInstitutionTitle')}
      >
        <InstitutionForm
          initialName={pendingInstitutionName}
          onSubmit={handleInstitutionCreated}
          onCancel={() => setShowInstitutionModal(false)}
        />
      </Modal>
    </form>
  );
}
