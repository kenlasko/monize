import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { TaxSummaryReport } from './TaxSummaryReport';
import type { TaxSummaryPlan, TaxSummaryResponse } from '@/types/built-in-reports';

const mockExportToCsv = vi.fn();
vi.mock('@/lib/csv-export', () => ({ exportToCsv: (...args: unknown[]) => mockExportToCsv(...args) }));

const mockExportToPdf = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/pdf-export', () => ({ exportToPdf: (...args: unknown[]) => mockExportToPdf(...args) }));

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatPercentTrimmed: (n: number) => `${n}%`,
      defaultCurrency: 'CAD',
    }),
  };
});

const mockGetTaxSummary = vi.fn();
vi.mock('@/lib/built-in-reports', () => ({
  builtInReportsApi: { getTaxSummary: (...args: unknown[]) => mockGetTaxSummary(...args) },
}));

const mockListPlans = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: { list: (...args: unknown[]) => mockListPlans(...args) },
}));

const mockGetAccounts = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: (...args: unknown[]) => mockGetAccounts(...args) },
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (ymd: string) => `<${ymd}>` }),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const PLAN_NAME = "Ken's RRSP: Contribution";

function planNode(overrides: Partial<TaxSummaryPlan> = {}): TaxSummaryPlan {
  return {
    planId: 'plan-1',
    kindId: 'kind-1',
    name: PLAN_NAME,
    startDate: '2026-03-03',
    endDate: '2027-03-01',
    aligned: false,
    total: 5000,
    knownTotal: 5000,
    claimable: 5000,
    knownClaimable: 5000,
    transactionCount: 4,
    withAttachmentCount: 1,
    missingCurrencies: [],
    ...overrides,
  };
}

const figures = { total: 5000, knownTotal: 5000, claimable: 5000, knownClaimable: 5000 };

/** One deductible line holding only `plans`, so the line is the plan's alone. */
function response(plans: TaxSummaryPlan[], overrides: Partial<TaxSummaryResponse> = {}): TaxSummaryResponse {
  return {
    taxYear: { year: 2026, label: '2026', startDate: '2026-01-01', endDate: '2026-12-31' },
    sections: [
      {
        treatment: 'DEDUCTIBLE',
        ...figures,
        forms: [
          {
            formId: 'form-t1',
            formName: 'T1',
            copy: null,
            ...figures,
            lines: [
              {
                lineId: 'line-208',
                lineNumber: '20800',
                lineName: 'RRSP deduction',
                ...figures,
                transactionCount: 4,
                withAttachmentCount: 1,
                categories: [],
                plans,
              },
            ],
          },
        ],
      },
    ],
    totals: {
      taxableIncome: { headline: 0, known: 0 },
      nonTaxableIncome: { headline: 0, known: 0 },
      deductible: { headline: 5000, known: 5000 },
      deductibleClaimable: { headline: 5000, known: 5000 },
      credit: { headline: 0, known: 0 },
      creditClaimable: { headline: 0, known: 0 },
      taxPaid: { headline: 0, known: 0 },
    },
    untrackedCategoryCount: 0,
    uncountedTransferCount: 0,
    untaggedRowCount: 0,
    currency: 'CAD',
    missingCurrencies: [],
    excludedCount: 0,
    ...overrides,
  };
}

const retirementPlan = {
  id: 'plan-1',
  accounts: [
    { id: 'row-1', accountId: 'acct-rrsp', validFrom: null, validTo: null },
    { id: 'row-2', accountId: 'acct-brokerage', validFrom: null, validTo: null },
  ],
  kinds: [{ id: 'kind-1', categoryId: 'cat-rrsp', payeeId: null, matchTransfersIn: false }],
};

const accounts = [
  { id: 'acct-rrsp', accountSubType: null },
  { id: 'acct-brokerage', accountSubType: 'INVESTMENT_BROKERAGE' },
];

async function renderReport() {
  await act(async () => {
    render(<TaxSummaryReport />);
  });
}

const planRow = () => screen.getByText(/Ken's RRSP: Contribution/).closest('tr') as HTMLElement;

describe('TaxSummaryReport: retirement plan rows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The report shows only a response for the current tax year, so the clock
    // stays inside the year of the fixtures.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    usePreferencesStore.setState({ preferences: null });
    mockListPlans.mockResolvedValue([retirementPlan]);
    mockGetAccounts.mockResolvedValue(accounts);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an aligned plan with its name and badge but no window and no note', async () => {
    mockGetTaxSummary.mockResolvedValue(
      response([planNode({ aligned: true, startDate: '2026-01-01', endDate: '2026-12-31' })]),
    );
    await renderReport();
    const row = planRow();
    expect(within(row).getByText(PLAN_NAME)).toBeInTheDocument();
    expect(within(row).getByText('Retirement plan')).toBeInTheDocument();
    expect(row).not.toHaveTextContent('<2026-01-01>');
    expect(screen.queryByTestId('tax-summary-plan-window-note')).not.toBeInTheDocument();
  });

  it('names the window of an unaligned plan and explains it once, linking to the plans page', async () => {
    mockGetTaxSummary.mockResolvedValue(response([planNode(), planNode({ planId: 'plan-2', name: 'Other: Kind' })]));
    await renderReport();
    expect(planRow()).toHaveTextContent(`${PLAN_NAME} (<2026-03-03> to <2027-03-01>)`);
    const notes = screen.getAllByTestId('tax-summary-plan-window-note');
    expect(notes).toHaveLength(1);
    expect(within(notes[0]).getByRole('link')).toHaveAttribute('href', '/taxes/retirement-accounts');
  });

  it("says how many of a category's transactions a plan reports instead", async () => {
    const answer = response([planNode()]);
    const line = answer.sections[0].forms[0].lines[0];
    const category = (name: string, planTransactionCount?: number) => ({
      categoryId: name,
      name,
      percentage: null,
      ...figures,
      transactionCount: 2,
      withAttachmentCount: 0,
      missingCurrencies: [],
      requiredTagIds: [],
      requiredTagNames: [],
      planTransactionCount,
    });
    line.categories = [category('Shared', 8), category('Alone', 0), category('Older server')];
    mockGetTaxSummary.mockResolvedValue(answer);
    await renderReport();
    const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;
    expect(rowOf('Shared')).toHaveTextContent('8 more counted in retirement plans');
    expect(rowOf('Alone')).not.toHaveTextContent('more counted');
    expect(rowOf('Older server')).not.toHaveTextContent('more counted');
  });

  it('opens the register over the plan window once the plans are in', async () => {
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    fireEvent.click(planRow());
    const href = mockPush.mock.calls[0][0] as string;
    const params = new URLSearchParams(href.split('?')[1]);
    expect(href.startsWith('/transactions?')).toBe(true);
    expect(params.get('accountIds')).toBe('acct-rrsp');
    expect(params.get('categoryId')).toBe('cat-rrsp');
    expect(params.get('startDate')).toBe('2026-03-03');
    expect(params.get('endDate')).toBe('2027-03-01');
  });

  it('asks for the plans only when the report has a plan node', async () => {
    mockGetTaxSummary.mockResolvedValue(response([]));
    await renderReport();
    expect(mockListPlans).not.toHaveBeenCalled();
    expect(mockGetAccounts).not.toHaveBeenCalled();
  });

  it('leaves the row a plain row while the plans load, and never errors the report if they fail', async () => {
    mockListPlans.mockReturnValue(new Promise(() => {}));
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    fireEvent.click(planRow());
    expect(mockPush).not.toHaveBeenCalled();

    mockListPlans.mockRejectedValue(new Error('down'));
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    expect(screen.getAllByText(/Ken's RRSP: Contribution/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
  });

  it('leaves the row a plain row when the plan or its kind is gone', async () => {
    mockListPlans.mockResolvedValue([{ ...retirementPlan, kinds: [] }]);
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    fireEvent.click(planRow());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('makes a line with a plan, and the pill of the plan, no links', async () => {
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    fireEvent.click(screen.getByText('20800 RRSP deduction').closest('tr') as HTMLElement);
    expect(mockPush).not.toHaveBeenCalled();
    const pill = within(planRow()).getByText('1 of 4 with receipts');
    expect(pill.closest('a')).toBeNull();
    expect(within(screen.getByText('20800 RRSP deduction').closest('tr') as HTMLElement).queryByRole('link')).toBeNull();
  });

  it('names the missing currency of a plan on the line, the form and the section', async () => {
    const partial = planNode({ total: null, claimable: null, knownTotal: 0, knownClaimable: 0, missingCurrencies: ['USD'] });
    const base = response([partial]);
    const nulls = { total: null, claimable: null, knownTotal: 0, knownClaimable: 0 };
    const section = base.sections[0];
    const form = section.forms[0];
    mockGetTaxSummary.mockResolvedValue(
      response([partial], {
        sections: [
          {
            ...section,
            ...nulls,
            forms: [{ ...form, ...nulls, lines: [{ ...form.lines[0], ...nulls }] }],
          },
        ],
      }),
    );
    await renderReport();
    expect(screen.getByRole('note')).toHaveTextContent('USD');
    // Line, form and plan rows each carry the partial figure's tooltip trigger naming USD.
    expect(screen.getAllByLabelText(/USD/).length).toBeGreaterThanOrEqual(3);
  });

  it('exports plan rows to CSV with the window dates, and to PDF with the window in the name', async () => {
    mockGetTaxSummary.mockResolvedValue(response([planNode()]));
    await renderReport();
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByText(/CSV/i));
    const [, headers, rows] = mockExportToCsv.mock.calls[0];
    expect(headers.slice(-2)).toEqual(['Plan window start', 'Plan window end']);
    expect(rows).toEqual([
      ['T1', null, '20800', 'RRSP deduction', PLAN_NAME, '', '', 'Deductible expenses', null, 5000, 5000, 4, 1, '', '2026-03-03', '2027-03-01'],
    ]);

    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    await act(async () => {
      fireEvent.click(screen.getByText(/PDF/i));
    });
    const pdf = mockExportToPdf.mock.calls[0][0];
    expect(pdf.tableData.rows[0][3]).toBe(`${PLAN_NAME} (<2026-03-03> to <2027-03-01>)`);
  });
});
