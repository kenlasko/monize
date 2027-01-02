import { z } from 'zod';
import type { AllocationRow } from './AllocationEditor';
import type { CreateSecurityData, Security, TermDepositTerms } from '@/types/investment';
import { isValidIsin, normalizeIsin } from '@/lib/isin';
import {
  TERM_DEPOSIT_COMPOUNDINGS,
  TERM_DEPOSIT_DAY_COUNTS,
  TERM_DEPOSIT_PAYMENT_DAYS,
  TERM_DEPOSIT_PAYMENT_FREQUENCIES,
  isGicSecurityType,
} from '@/lib/term-deposit';

// Map stored weightings (decimal 0-1) to editor rows (percentage strings).
export const toAllocationRows = (
  weightings: { name: string; weight: number }[] | null | undefined,
): AllocationRow[] =>
  (weightings ?? [])
    // An "Other" bucket isn't a real slice: don't surface it as a row --
    // it's folded into the editor's computed (100 - total) "Other" remainder.
    .filter((w) => (w.name ?? '').trim().toLowerCase() !== 'other')
    .map((w) => ({
      name: w.name,
      weight: String(Math.round(w.weight * 1000000) / 10000),
    }));

// Editor rows -> API slices: trim names, drop blank/zero rows. Weights stay in
// percentage units here; the caller converts to the stored decimal 0-1 form.
export const toAllocationSlices = (rows: AllocationRow[]) =>
  rows
    .map((row) => ({ name: row.name.trim(), weight: parseFloat(row.weight) }))
    .filter(
      (row) => row.name !== '' && Number.isFinite(row.weight) && row.weight > 0,
    );

// The terms of a GIC as the form holds them; '' and undefined are "not stated".
const termDepositFormSchema = z.object({
  contractNumber: z.string().optional(),
  annualRate: z.number().optional(),
  issueDate: z.string().optional(),
  maturityDate: z.string().optional(),
  paymentFrequency: z.enum(['', ...TERM_DEPOSIT_PAYMENT_FREQUENCIES]).optional(),
  paymentDay: z.enum(['', ...TERM_DEPOSIT_PAYMENT_DAYS]).optional(),
  compounding: z.enum(['', ...TERM_DEPOSIT_COMPOUNDINGS]).optional(),
  dayCount: z.enum(['', ...TERM_DEPOSIT_DAY_COUNTS]).optional(),
});

export type TermDepositFormValues = z.infer<typeof termDepositFormSchema>;

export const buildSecuritySchema = (t: (key: string) => string) => z.object({
  symbol: z.string().min(1, t('validation.symbolRequired')).max(20, t('validation.symbolMax')),
  name: z.string().min(1, t('validation.nameRequired')).max(255, t('validation.nameMax')),
  isin: z.string().optional().refine((v) => !normalizeIsin(v) || isValidIsin(normalizeIsin(v)), t('validation.isinInvalid')),
  securityType: z.string().optional(),
  exchange: z.string().optional(),
  currencyCode: z.string().min(1, t('validation.currencyRequired')),
  description: z.string().max(5000, t('validation.descriptionMax')).optional(),
  website: z.string().max(2048).optional(),
  irWebsite: z.string().max(2048).optional(),
  quoteProvider: z.enum(['', 'yahoo', 'msn', 'lse', 'deutsche_boerse', 'html_table']).optional(),
  quoteUrl: z.string().max(2048).optional(),
  msnInstrumentId: z.string().max(50).optional(),
  // A bond catalog program id, or '' for "not linked".
  bondProgramId: z.string().optional(),
  // Fetch every new series of the linked program automatically.
  bondAutoFetch: z.boolean().optional(),
  priceChartEnabled: z.boolean().optional(),
  skipPriceUpdates: z.boolean().optional(),
  priceAlertPercent: z.string().optional().refine((v) => !v?.trim() || (Number.isFinite(Number(v)) && Number(v) >= 0.1 && Number(v) <= 1000), t('priceAlert.range')),
  isFavourite: z.boolean().optional(),
  // Option details; '' and undefined are "not set". Shown for OPTION and
  // EMPLOYEE_OPTION only, and sent as null for every other type.
  underlyingSecurityId: z.string().optional(),
  optionRight: z.enum(['', 'CALL', 'PUT']).optional(),
  strikePrice: z.number().optional(),
  expirationDate: z.string().optional(),
  contractSize: z.number().optional(),
  grantDate: z.string().optional(),
  optionTaxKind: z.enum(['NSO', 'ISO']).optional(),
  // Shown for a GIC only.
  termDeposit: termDepositFormSchema.optional(),
}).superRefine((data, ctx) => {
  const { issueDate, maturityDate } = data.termDeposit ?? {};
  if (isGicSecurityType(data.securityType) && issueDate && maturityDate && maturityDate <= issueDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['termDeposit', 'maturityDate'],
      message: t('validation.maturityAfterIssue'),
    });
  }
  // The page is what this provider reads: without one it has nothing to price from.
  if (data.quoteProvider !== 'html_table') return;
  const url = data.quoteUrl?.trim() ?? '';
  if (!url) {
    ctx.addIssue({ code: 'custom', path: ['quoteUrl'], message: t('validation.quoteUrlRequired') });
  } else if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) {
    ctx.addIssue({ code: 'custom', path: ['quoteUrl'], message: t('validation.quoteUrlInvalid') });
  }
});

export type SecurityFormData = z.infer<ReturnType<typeof buildSecuritySchema>>;

/**
 * The values to validate, given whether the quote provider control is shown.
 * A listed bond and a GIC hide it (no provider prices them), so a web-page provider
 * chosen before the type changed is not validated: its page address field is
 * hidden too, and a rule on a field nobody can see blocks the save with no
 * reason on screen.
 */
export function valuesToValidate(
  values: SecurityFormData,
  providerShown: boolean,
): SecurityFormData {
  return !providerShown && values.quoteProvider === 'html_table'
    ? { ...values, quoteProvider: '' }
    : values;
}


/**
 * The ISIN a save sends: only when it changed, `null` to clear it. A save that
 * leaves it alone is accepted by a server that predates the field (rolling
 * deploy, `forbidNonWhitelisted`).
 */
export function isinPayload(
  typed: string | undefined,
  stored: string | null | undefined,
): Pick<CreateSecurityData, 'isin'> {
  const isin = normalizeIsin(typed);
  return isin === normalizeIsin(stored) ? {} : { isin: isin || null };
}

/** The security types that carry option details. */
export const OPTION_SECURITY_TYPES = ['OPTION', 'EMPLOYEE_OPTION'] as const;

export function isOptionSecurityType(type: string | null | undefined): boolean {
  return type === 'OPTION' || type === 'EMPLOYEE_OPTION';
}

/** Units per contract when none is entered: 100 for a traded option, 1 for a grant. */
export function defaultContractSize(type: string | null | undefined): number | undefined {
  if (type === 'OPTION') return 100;
  if (type === 'EMPLOYEE_OPTION') return 1;
  return undefined;
}

/**
 * The option fields a save sends: the seven values for an option type; null for
 * all seven when a security that held option details changes to another type,
 * so they are cleared; and none at all otherwise. A save of an ordinary
 * security never names them, so a server from before the fields (rolling
 * deploy, `forbidNonWhitelisted`) still accepts it. The grant date and tax
 * kind belong to an employee option alone.
 */
export function optionFieldsPayload(
  data: Pick<
    SecurityFormData,
    | 'securityType'
    | 'underlyingSecurityId'
    | 'optionRight'
    | 'strikePrice'
    | 'expirationDate'
    | 'contractSize'
    | 'grantDate'
    | 'optionTaxKind'
  >,
  stored?: Pick<
    Security,
    | 'underlyingSecurityId'
    | 'optionRight'
    | 'strikePrice'
    | 'expirationDate'
    | 'contractSize'
    | 'grantDate'
    | 'optionTaxKind'
  > | null,
): Partial<Pick<
  CreateSecurityData,
  | 'underlyingSecurityId'
  | 'optionRight'
  | 'strikePrice'
  | 'expirationDate'
  | 'contractSize'
  | 'grantDate'
  | 'optionTaxKind'
>> {
  if (!isOptionSecurityType(data.securityType)) {
    const heldOptionDetails =
      !!stored &&
      [
        stored.underlyingSecurityId,
        stored.optionRight,
        stored.strikePrice,
        stored.expirationDate,
        stored.contractSize,
        stored.grantDate,
        stored.optionTaxKind,
      ].some((value) => value !== null && value !== undefined);
    if (!heldOptionDetails) return {};
    return {
      underlyingSecurityId: null,
      optionRight: null,
      strikePrice: null,
      expirationDate: null,
      contractSize: null,
      grantDate: null,
      optionTaxKind: null,
    };
  }
  const employee = data.securityType === 'EMPLOYEE_OPTION';
  return {
    underlyingSecurityId: data.underlyingSecurityId || null,
    optionRight: data.optionRight === 'CALL' || data.optionRight === 'PUT' ? data.optionRight : null,
    strikePrice: data.strikePrice ?? null,
    expirationDate: data.expirationDate || null,
    contractSize: data.contractSize ?? null,
    grantDate: employee ? data.grantDate || null : null,
    optionTaxKind: employee ? data.optionTaxKind ?? 'NSO' : null,
  };
}

/** The form's values for the terms a GIC holds; blank for none. */
export function termDepositFormValues(
  stored: Partial<TermDepositTerms> | null | undefined,
): TermDepositFormValues {
  return {
    contractNumber: stored?.contractNumber ?? '',
    annualRate: stored?.annualRate == null ? undefined : Number(stored.annualRate),
    issueDate: stored?.issueDate ?? '',
    maturityDate: stored?.maturityDate ?? '',
    paymentFrequency: stored?.paymentFrequency ?? '',
    paymentDay: stored?.paymentDay ?? '',
    compounding: stored?.compounding ?? '',
    dayCount: stored?.dayCount ?? '',
  };
}

/** One spelling per value, blank as null; a payment day never stands beside interest paid at maturity. */
function termsOf(values: TermDepositFormValues | undefined): TermDepositTerms {
  const paymentFrequency = values?.paymentFrequency || null;
  return {
    contractNumber: values?.contractNumber?.trim() || null,
    annualRate: values?.annualRate ?? null,
    issueDate: values?.issueDate || null,
    maturityDate: values?.maturityDate || null,
    paymentFrequency,
    paymentDay: paymentFrequency === 'AT_MATURITY' ? null : values?.paymentDay || null,
    compounding: values?.compounding || null,
    dayCount: values?.dayCount || null,
  };
}

/**
 * The GIC terms a save sends: only the ones that changed, and nothing at all
 * when none did, so a server from before the field (rolling deploy,
 * `forbidNonWhitelisted`) still accepts the save. Emptying every term removes
 * them, unless a renewal links them to another term: the link is not shown
 * here, so the terms are cleared one by one and it stays. Another type sends
 * nothing: the server drops the terms with the type.
 */
export function termDepositPayload(
  data: Pick<SecurityFormData, 'securityType' | 'termDeposit'>,
  stored: Security['termDeposit'],
): Pick<CreateSecurityData, 'termDeposit'> {
  if (!isGicSecurityType(data.securityType)) return {};
  const next = termsOf(data.termDeposit);
  const before = termsOf(termDepositFormValues(stored));
  const keys = Object.keys(next) as (keyof TermDepositTerms)[];
  const changed = keys.filter((key) => next[key] !== before[key]);
  if (changed.length === 0) return {};
  const linked = !!stored?.previousId || (stored?.nextIds?.length ?? 0) > 0;
  if (!linked && keys.every((key) => next[key] === null)) return { termDeposit: null };
  return { termDeposit: Object.fromEntries(changed.map((key) => [key, next[key]])) };
}
