import '@/lib/zodConfig';
import { z } from 'zod';
import type { StoredBudgetDraft } from '@/lib/budget-wizard-draft';
import type { ApplyBudgetCategoryData, GenerateBudgetResponse } from '@/types/budget';
import type { WizardFloat } from '../BudgetWizardFloat';
import type { WizardState } from '../BudgetWizard';
import type { BudgetBucketEditorRow } from './budget-bucket-presets';
import { WIZARD_STEPS } from './wizard-steps';

/**
 * The shape a draft is stored in. A change to it (a renamed or removed field, a
 * new meaning) is a new version, with a step in `MIGRATIONS` from the one
 * before; a new optional field needs neither.
 */
export const WIZARD_DRAFT_FORMAT_VERSION = 1;

/**
 * Turns a payload of the version it is keyed by into the next one's. Empty
 * until there is a version 2.
 */
const MIGRATIONS: Readonly<Record<number, (payload: unknown) => unknown>> = {};

type Lines = [string, ApplyBudgetCategoryData][];

/**
 * `WizardState` as JSON holds it. Lists of lines are pairs, not objects: JSONB
 * does not keep the order of an object's keys, and the rows are in one.
 */
type StoredState = Omit<
  WizardState,
  | 'isSubmitting'
  | 'selectedCategories'
  | 'selectedTransfers'
  | 'selectedIncomeTransfers'
  | 'foldedCategoryIds'
> & {
  selectedCategories: Lines;
  selectedTransfers: Lines;
  selectedIncomeTransfers: Lines;
  foldedCategoryIds: string[];
};

export interface WizardDraftContent {
  step: number;
  state: WizardState;
}

export interface WizardDraftPayload {
  step: number;
  state: StoredState;
}

export function encodeWizardDraft({ step, state }: WizardDraftContent): WizardDraftPayload {
  const { isSubmitting: _isSubmitting, ...kept } = state;
  return {
    step,
    state: {
      ...kept,
      selectedCategories: [...state.selectedCategories],
      selectedTransfers: [...state.selectedTransfers],
      selectedIncomeTransfers: [...state.selectedIncomeTransfers],
      foldedCategoryIds: [...(state.foldedCategoryIds ?? [])],
    },
  };
}

// Every shape below names each field of its type (`satisfies`), so a field
// added to the wizard without a place in the draft does not compile, and is
// strict, so a field this version does not know is a draft it cannot open
// rather than a choice it drops.
type Shape<T> = Record<keyof T, z.ZodType>;

const rollover = z.enum(['NONE', 'MONTHLY', 'QUARTERLY', 'ANNUAL']);
const amount = z.number();

const line = z.strictObject({
  categoryId: z.string().optional(),
  transferAccountId: z.string().optional(),
  isTransfer: z.boolean().optional(),
  amount,
  isIncome: z.boolean().optional(),
  categoryGroup: z.enum(['NEED', 'WANT', 'SAVING']).optional(),
  rolloverType: rollover.optional(),
  rolloverCap: amount.optional(),
  flexGroup: z.string().optional(),
  alertWarnPercent: z.number().optional(),
  alertCriticalPercent: z.number().optional(),
  notes: z.string().optional(),
  sortOrder: z.number().optional(),
  bucketKey: z.string().optional(),
  includeSubcategories: z.boolean().optional(),
} satisfies Shape<ApplyBudgetCategoryData>);
const lines = z.array(z.tuple([z.string(), line]));

const bucket = z.strictObject({
  key: z.string(),
  name: z.string(),
  targetType: z.enum(['PERCENT', 'AMOUNT']),
  targetValue: z.number(),
  carryOver: z.boolean(),
  carryCap: z.number().nullable(),
} satisfies Shape<BudgetBucketEditorRow>);

/**
 * The server's own answer, kept whole: it may grow a field without the draft's
 * version changing, so only what the wizard cannot do without is checked.
 */
const statistics = {
  suggested: amount,
  average: amount,
  median: amount,
  p25: amount,
  p75: amount,
  monthlyAmounts: z.array(z.number()),
};
const analysedCategory = z.looseObject({
  ...statistics,
  categoryId: z.string(),
  categoryName: z.string(),
  isIncome: z.boolean(),
});
const analysedAccount = z.looseObject({
  ...statistics,
  accountId: z.string(),
  accountName: z.string(),
});
const analysis = z.looseObject({
  categories: z.array(analysedCategory),
  rollups: z
    .array(z.looseObject({ ...analysedCategory.shape, subcategoryIds: z.array(z.string()) }))
    .optional(),
  transfers: z.array(analysedAccount),
  incomeTransfers: z.array(analysedAccount),
  estimatedMonthlyIncome: amount,
  analysisWindow: z.looseObject({ startDate: z.string(), endDate: z.string() }),
});

const storedState = z.strictObject({
  analysisMonths: z.literal([3, 6, 12]),
  profile: z.enum(['COMFORTABLE', 'ON_TRACK', 'AGGRESSIVE']),
  strategy: z
    .enum(['FIXED', 'ROLLOVER', 'ZERO_BASED', 'FIFTY_THIRTY_TWENTY', 'BUCKET'])
    .nullable(),
  analysisResult: analysis.nullable(),
  analysisSkipped: z.boolean(),
  analyzedOn: z.string().nullish(),
  selectedCategories: lines,
  selectedTransfers: lines,
  selectedIncomeTransfers: lines,
  foldedCategoryIds: z.array(z.string()),
  buckets: z.array(bucket),
  bucketsPresetApplied: z.boolean(),
  budgetName: z.string(),
  budgetType: z.enum(['MONTHLY', 'ANNUAL', 'PAY_PERIOD']),
  periodStart: z.string(),
  currencyCode: z.string(),
  baseIncome: amount.nullable(),
  incomeLinked: z.boolean(),
  defaultRolloverType: rollover,
  alertWarnPercent: z.number(),
  alertCriticalPercent: z.number(),
  excludedAccountIds: z.array(z.string()),
  transfersInAsIncome: z.boolean(),
  float: z
    .strictObject({ amount, rolloverType: rollover } satisfies Shape<WizardFloat>)
    .nullish(),
} satisfies Shape<StoredState>);

const storedPayload = z.strictObject({
  step: z.number().int().min(0).max(WIZARD_STEPS.length - 1),
  state: storedState,
});

/** Every step after the first reads the analysis. */
function stepFits({ step, state }: z.infer<typeof storedPayload>): boolean {
  return step === 0 || state.analysisResult !== null;
}

/**
 * The wizard as it was saved, or `null` when this version cannot open it: a
 * newer format, or content that is not what its version says. Such a draft is
 * reported and kept, never opened with parts of it missing.
 */
export function decodeWizardDraft(
  draft: Pick<StoredBudgetDraft, 'formatVersion' | 'payload'>,
): WizardDraftContent | null {
  if (draft.formatVersion > WIZARD_DRAFT_FORMAT_VERSION) return null;
  let payload = draft.payload;
  for (let version = draft.formatVersion; version < WIZARD_DRAFT_FORMAT_VERSION; version += 1) {
    const migrate = MIGRATIONS[version];
    if (!migrate) return null;
    payload = migrate(payload);
  }
  const parsed = storedPayload.safeParse(payload);
  if (!parsed.success || !stepFits(parsed.data)) return null;
  const { step, state } = parsed.data;
  return {
    step,
    state: {
      ...state,
      analysisResult: state.analysisResult as GenerateBudgetResponse | null,
      selectedCategories: new Map(state.selectedCategories),
      selectedTransfers: new Map(state.selectedTransfers),
      selectedIncomeTransfers: new Map(state.selectedIncomeTransfers),
      foldedCategoryIds: new Set(state.foldedCategoryIds),
      isSubmitting: false,
    },
  };
}
