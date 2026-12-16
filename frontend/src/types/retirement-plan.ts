import type { FrequencyType } from '@/types/scheduled-transaction';

/**
 * Retirement plans, mirrored from `backend/src/retirement-plans/`
 * (docs/specs/retirement-accounts.md sections 6.7 and 6.8). Every amount is in
 * the plan's own currency, and every figure is the server's: nothing here is
 * summed again on the client.
 */

/**
 * How a limit reads its yearly figures (decision 6): all the room the year
 * has, or the year's new room with unused room carried forward.
 */
export const RETIREMENT_PLAN_ROOM_MODES = ['TOTAL', 'CUMULATIVE'] as const;
export type RetirementPlanRoomMode = (typeof RETIREMENT_PLAN_ROOM_MODES)[number];

/** The treatments a contribution kind may take (decision 10). */
export const RETIREMENT_PLAN_TAX_TREATMENTS = ['DEDUCTIBLE', 'CREDIT', 'INFORMATIONAL'] as const;
export type RetirementPlanTaxTreatment = (typeof RETIREMENT_PLAN_TAX_TREATMENTS)[number];

/** The server's bounds (`backend/src/retirement-plans/retirement-plan-limits.ts`). */
export const RETIREMENT_PLAN_NAME_MAX = 255;
export const RETIREMENT_PLAN_TAX_FORM_COPY_MAX = 50;
export const MAX_RETIREMENT_PLAN_ACCOUNTS = 50;
export const MAX_RETIREMENT_PLAN_LIMITS = 10;
export const MAX_RETIREMENT_PLAN_KINDS = 30;
export const RETIREMENT_PLAN_MIN_TAX_YEAR = 1900;
export const RETIREMENT_PLAN_MAX_TAX_YEAR = 2100;
export const RETIREMENT_PLAN_AMOUNT_MAX = 1_000_000_000_000;

/**
 * One stored account row. Both halves of an investment pair are stored, with
 * the same dates, whichever half was named.
 */
export interface RetirementPlanAccount {
  id: string;
  accountId: string;
  validFrom: string | null;
  validTo: string | null;
}

export interface RetirementPlanLimit {
  id: string;
  name: string;
  position: number;
  roomMode: RetirementPlanRoomMode;
  /** The figures entered, by tax year; a year with none is absent, never 0. */
  years: { taxYear: number; amount: number }[];
}

export interface RetirementPlanKind {
  id: string;
  name: string;
  /** Kinds are tried in this order and a row counts in the first it matches. */
  position: number;
  limitId: string | null;
  categoryId: string | null;
  payeeId: string | null;
  matchTransfersIn: boolean;
  taxTreatment: RetirementPlanTaxTreatment | null;
  taxFormId: string | null;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
}

/** One plan as `GET /retirement-plans` answers it. */
export interface RetirementPlan {
  id: string;
  name: string;
  holderName: string | null;
  currencyCode: string;
  deadlineMonth: number;
  deadlineDay: number;
  /** 0: year N's deadline falls in calendar year N; 1: in year N + 1. */
  deadlineYearOffset: 0 | 1;
  accounts: RetirementPlanAccount[];
  limits: RetirementPlanLimit[];
  kinds: RetirementPlanKind[];
  /** The years written; `deadline` is null where the plan's default applies. */
  years: { taxYear: number; deadline: string | null }[];
  createdAt: string;
  updatedAt: string;
}

export interface RetirementPlanAccountInput {
  accountId: string;
  validFrom?: string | null;
  validTo?: string | null;
}

export interface RetirementPlanLimitInput {
  /** A limit of this plan, updated in place with its figures kept. */
  id?: string;
  name: string;
  roomMode: RetirementPlanRoomMode;
}

export interface RetirementPlanKindInput {
  /** A kind of this plan, updated in place. */
  id?: string;
  name: string;
  /** The limit this kind uses, by its index in the request's `limits`; null uses none. */
  limitIndex: number | null;
  categoryId?: string | null;
  payeeId?: string | null;
  matchTransfersIn: boolean;
  taxTreatment?: RetirementPlanTaxTreatment | null;
  taxFormId?: string | null;
  taxFormLineId?: string | null;
  taxFormCopy?: string | null;
}

/** `POST /retirement-plans`: one plan with its lists, written in one request. */
export interface CreateRetirementPlanData {
  name: string;
  holderName?: string | null;
  currencyCode: string;
  deadlineMonth?: number;
  deadlineDay?: number;
  deadlineYearOffset?: 0 | 1;
  accounts?: RetirementPlanAccountInput[];
  limits?: RetirementPlanLimitInput[];
  kinds?: RetirementPlanKindInput[];
}

/** `PATCH /retirement-plans/:id`: a list that is sent replaces the stored one. */
export type UpdateRetirementPlanData = Partial<CreateRetirementPlanData>;

/** `PUT /retirement-plans/:id/years/:taxYear`. */
export interface PutRetirementPlanYearData {
  /** This year's own deadline; null uses the plan's default. One not sent is left as it is. */
  deadline?: string | null;
  /** A null amount deletes the year's figure. A limit not named is left as it is. */
  limits: { limitId: string; amount: number | null }[];
}

/** One kind's contributions for the plan year. */
export interface RetirementPlanKindSummary {
  kindId: string;
  name: string;
  limitId: string | null;
  /** False when the kind has nothing to match on: its zero is not "no contributions". */
  tracked: boolean;
  /** Null when a row had no rate into the plan's currency. */
  total: number | null;
  knownTotal: number;
  transactionCount: number;
  missingCurrencies: string[];
}

export interface RetirementPlanLimitSummary {
  limitId: string;
  name: string;
  roomMode: RetirementPlanRoomMode;
  /** This year's entered figure, or null when none was entered. */
  amount: number | null;
  /** Null when unknown: no figure, or a gap in a CUMULATIVE span. */
  room: number | null;
  /** Over the years `room` covers, so `remaining` is always `room - used`. */
  used: number | null;
  knownUsed: number;
  /** Negative once over the limit. */
  remaining: number | null;
  /** The years of a CUMULATIVE span with no figure. */
  missingYears: number[];
  missingCurrencies: string[];
}

/** One year of one plan. */
export interface RetirementPlanSummary {
  planId: string;
  name: string;
  holderName: string | null;
  currencyCode: string;
  taxYear: number;
  window: {
    startDate: string;
    endDate: string;
    deadline: string;
    deadlineIsDefault: boolean;
    /** The window is the owner's tax year. */
    aligned: boolean;
  };
  kinds: RetirementPlanKindSummary[];
  limits: RetirementPlanLimitSummary[];
  /** Transfers into the plan that no kind matched: reported, never counted. */
  unmatchedTransfersIn: {
    count: number;
    total: number | null;
    knownTotal: number;
    missingCurrencies: string[];
  };
  /**
   * The plan year today falls in: what its schedules still due in the window
   * would add (docs/specs/retirement-accounts.md section 16). Null for every
   * other year.
   */
  projection: RetirementPlanProjection | null;
}

export interface RetirementPlanKindProjection {
  kindId: string;
  /** Null when an occurrence's amount or rate is unknown. */
  projected: number | null;
  knownProjected: number;
  missingCurrencies: string[];
}

export interface RetirementPlanLimitProjection {
  limitId: string;
  projected: number | null;
  knownProjected: number;
  /** What is used plus what is projected; null when either is unknown. */
  projectedUsed: number | null;
  /** What of `projectedUsed` converted, used and scheduled together. */
  knownProjectedUsed: number;
  /** The currencies with no rate behind `projectedUsed`, used rows' and scheduled ones' alike. */
  projectedUsedMissingCurrencies: string[];
  /** The room less `projectedUsed`; negative when it would go over. */
  projectedRemaining: number | null;
  missingCurrencies: string[];
}

export const RETIREMENT_PLAN_SUGGESTION_REASONS = [
  'NOT_COUNTED',
  'NOT_EDITABLE',
  'TAKES_OUT',
  'NO_LIMIT',
  'ROOM_UNKNOWN',
  'PROJECTION_UNKNOWN',
  'ALL_OVERRIDDEN',
  'NO_ROOM',
] as const;
export type RetirementPlanSuggestionReason = (typeof RETIREMENT_PLAN_SUGGESTION_REASONS)[number];

/** One schedule's occurrences in the window, for one kind (or for none). */
export interface RetirementPlanScheduleProjection {
  scheduledTransactionId: string;
  name: string;
  payeeName: string | null;
  accountId: string;
  transferAccountId: string | null;
  frequency: FrequencyType;
  /** The plan account the occurrences land in. */
  planAccountId: string;
  /** Which way the next occurrence moves money for the plan account; null when unknown. */
  direction: 'IN' | 'OUT' | null;
  /** Null for a transfer in no kind counts: it adds to nothing. */
  kindId: string | null;
  limitId: string | null;
  occurrenceCount: number;
  nextDueDate: string;
  /** What the next occurrence puts in the plan, in `nextCurrencyCode`; null when unknown. */
  nextAmount: number | null;
  nextCurrencyCode: string;
  /** In the plan's currency. */
  total: number | null;
  knownTotal: number;
  missingCurrencies: string[];
  /** What each occurrence following the schedule's own amount carries now. */
  currentPerOccurrence: number | null;
  /** The amount that would use the rest of the limit's room; `scheduleAmount` is signed as the schedule stores it. */
  suggestion: { perOccurrence: number; scheduleAmount: number; occurrences: number } | null;
  suggestionReason: RetirementPlanSuggestionReason | null;
}

export interface RetirementPlanProjection {
  /** The window the occurrences fall in. */
  from: string;
  through: string;
  kinds: RetirementPlanKindProjection[];
  limits: RetirementPlanLimitProjection[];
  schedules: RetirementPlanScheduleProjection[];
}

/** One plan's years as `GET /retirement-plans/years` answers them. */
export interface RetirementPlanYears {
  planId: string;
  /** The plan year today falls in; always one of `years`. */
  currentYear: number;
  /** From the first year with a counted contribution, newest first. */
  years: RetirementPlanSummary[];
}
