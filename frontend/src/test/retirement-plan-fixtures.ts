import type {
  RetirementPlan,
  RetirementPlanLimitSummary,
  RetirementPlanSummary,
  RetirementPlanYears,
} from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

/** Ken's RRSP of docs/specs/retirement-accounts.md section 10: 9,900 of 18,400, one transfer in of 2,000 not counted. */
export function planFixture(overrides: Partial<RetirementPlan> = {}): RetirementPlan {
  return {
    id: 'plan-1',
    name: "Ken's RRSP",
    holderName: 'Ken',
    currencyCode: 'CAD',
    deadlineMonth: 3,
    deadlineDay: 1,
    deadlineYearOffset: 1,
    accounts: [{ id: 'pa-1', accountId: 'acc-rrsp', validFrom: null, validTo: null }],
    limits: [
      { id: 'lim-1', name: 'RRSP deduction limit', position: 0, roomMode: 'TOTAL', years: [{ taxYear: 2026, amount: 18400 }] },
    ],
    kinds: [
      {
        id: 'kind-1',
        name: 'RRSP contribution',
        position: 0,
        limitId: 'lim-1',
        categoryId: 'cat-rrsp',
        payeeId: null,
        matchTransfersIn: false,
        taxTreatment: 'DEDUCTIBLE',
        taxFormId: 'form-t1',
        taxFormLineId: 'line-20800',
        taxFormCopy: null,
      },
    ],
    years: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function limitSummaryFixture(overrides: Partial<RetirementPlanLimitSummary> = {}): RetirementPlanLimitSummary {
  return {
    limitId: 'lim-1',
    name: 'RRSP deduction limit',
    roomMode: 'TOTAL',
    amount: 18400,
    room: 18400,
    used: 9900,
    knownUsed: 9900,
    remaining: 8500,
    missingYears: [],
    missingCurrencies: [],
    ...overrides,
  };
}

export function summaryFixture(overrides: Partial<RetirementPlanSummary> = {}): RetirementPlanSummary {
  return {
    planId: 'plan-1',
    name: "Ken's RRSP",
    holderName: 'Ken',
    currencyCode: 'CAD',
    taxYear: 2026,
    window: {
      startDate: '2026-03-03',
      endDate: '2027-03-01',
      deadline: '2027-03-01',
      deadlineIsDefault: true,
      aligned: false,
    },
    kinds: [
      {
        kindId: 'kind-1',
        name: 'RRSP contribution',
        limitId: 'lim-1',
        tracked: true,
        total: 9900,
        knownTotal: 9900,
        transactionCount: 10,
        missingCurrencies: [],
      },
    ],
    limits: [limitSummaryFixture()],
    unmatchedTransfersIn: { count: 1, total: 2000, knownTotal: 2000, missingCurrencies: [] },
    ...overrides,
  };
}

/** `planFixture` with the current plan year 2026 and, when given, earlier or later years. */
export function planYearsFixture(
  years: RetirementPlanSummary[] = [summaryFixture()],
  overrides: Partial<RetirementPlanYears> = {},
): RetirementPlanYears {
  return { planId: 'plan-1', currentYear: 2026, years, ...overrides };
}

export function taxFormsFixture(): TaxForm[] {
  return [
    {
      id: 'form-t1',
      name: 'T1',
      description: null,
      jurisdiction: 'CA',
      externalRef: null,
      createdAt: '2026-01-01T00:00:00Z',
      categoryCount: 1,
      lines: [
        {
          id: 'line-20800',
          taxFormId: 'form-t1',
          lineNumber: '20800',
          name: 'RRSP deduction',
          externalRef: null,
          createdAt: '2026-01-01T00:00:00Z',
          categoryCount: 1,
        },
      ],
    },
  ];
}
