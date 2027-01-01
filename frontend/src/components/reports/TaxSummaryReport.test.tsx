import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, within } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { TaxSummaryReport } from './TaxSummaryReport';
import type { TaxSummaryCategory, TaxSummaryLine, TaxSummaryResponse, TaxTotalFigure } from '@/types/built-in-reports';

const mockExportToCsv = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportToCsv: (...args: unknown[]) => mockExportToCsv(...args),
}));

const mockExportToPdf = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: unknown[]) => mockExportToPdf(...args),
}));

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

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
  builtInReportsApi: {
    getTaxSummary: (...args: unknown[]) => mockGetTaxSummary(...args),
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

const figure = (headline: number | null, known = headline ?? 0): TaxTotalFigure => ({ headline, known });

function category(overrides: Partial<TaxSummaryCategory> & { categoryId: string; name: string }): TaxSummaryCategory {
  return {
    percentage: null,
    total: 100,
    knownTotal: 100,
    claimable: 100,
    knownClaimable: 100,
    transactionCount: 1,
    withAttachmentCount: 1,
    missingCurrencies: [],
    requiredTagIds: [],
    requiredTagNames: [],
    ...overrides,
  };
}

function line(overrides: Partial<TaxSummaryLine> & { categories: TaxSummaryCategory[] }): TaxSummaryLine {
  return {
    lineId: 'line-1',
    lineNumber: null,
    lineName: null,
    total: 100,
    knownTotal: 100,
    claimable: 100,
    knownClaimable: 100,
    transactionCount: 1,
    withAttachmentCount: 1,
    plans: [],
    ...overrides,
  };
}

const TAX_YEAR = {
  year: 2026,
  label: '2026',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
};

const salary = category({
  categoryId: 'cat-salary',
  name: 'Salary',
  total: 80000,
  knownTotal: 80000,
  claimable: 80000,
  knownClaimable: 80000,
  transactionCount: 24,
  withAttachmentCount: 24,
});
const meals = category({
  categoryId: 'cat-meals',
  name: 'Dining: Client meals',
  percentage: 50,
  total: 1200,
  knownTotal: 1200,
  claimable: 600,
  knownClaimable: 600,
  transactionCount: 15,
  withAttachmentCount: 12,
});
const donations = category({
  categoryId: 'cat-donations',
  name: 'Donations',
  total: 300,
  knownTotal: 300,
  claimable: 300,
  knownClaimable: 300,
  transactionCount: 3,
  withAttachmentCount: 3,
});

function response(overrides: Partial<TaxSummaryResponse> = {}): TaxSummaryResponse {
  return {
    taxYear: TAX_YEAR,
    sections: [
      {
        treatment: 'TAXABLE_INCOME',
        total: 80000,
        knownTotal: 80000,
        claimable: 80000,
        knownClaimable: 80000,
        forms: [
          {
            formId: 'form-t1',
            formName: 'T1',
            copy: null,
            total: 80000,
            knownTotal: 80000,
            claimable: 80000,
            knownClaimable: 80000,
            lines: [
              line({
                lineId: 'line-101',
                lineNumber: '10100',
                lineName: 'Employment income',
                total: 80000,
                knownTotal: 80000,
                claimable: 80000,
                knownClaimable: 80000,
                transactionCount: 24,
                withAttachmentCount: 24,
                categories: [salary],
              }),
            ],
          },
        ],
      },
      {
        treatment: 'DEDUCTIBLE',
        total: 1500,
        knownTotal: 1500,
        claimable: 900,
        knownClaimable: 900,
        forms: [
          {
            formId: 'form-t2125',
            formName: 'T2125',
            copy: '2',
            total: 1200,
            knownTotal: 1200,
            claimable: 600,
            knownClaimable: 600,
            lines: [
              line({
                lineId: 'line-8523',
                lineNumber: '8523',
                lineName: 'Meals and entertainment',
                total: 1200,
                knownTotal: 1200,
                claimable: 600,
                knownClaimable: 600,
                transactionCount: 15,
                withAttachmentCount: 12,
                categories: [meals],
              }),
            ],
          },
          {
            formId: null,
            formName: null,
            copy: null,
            total: 300,
            knownTotal: 300,
            claimable: 300,
            knownClaimable: 300,
            lines: [
              line({
                lineId: null,
                total: 300,
                knownTotal: 300,
                claimable: 300,
                knownClaimable: 300,
                transactionCount: 3,
                withAttachmentCount: 3,
                categories: [donations],
              }),
            ],
          },
        ],
      },
    ],
    totals: {
      taxableIncome: figure(80000),
      nonTaxableIncome: figure(0),
      deductible: figure(1500),
      deductibleClaimable: figure(900),
      credit: figure(0),
      creditClaimable: figure(0),
      taxPaid: figure(0),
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

async function renderReport() {
  await act(async () => {
    render(<TaxSummaryReport />);
  });
}

function rowNamed(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}

describe('TaxSummaryReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The report opens on the current tax year and shows only a response for
    // that year, so the clock stays inside the year of the fixtures.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    usePreferencesStore.setState({ preferences: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows loading state initially', () => {
    mockGetTaxSummary.mockReturnValue(new Promise(() => {}));
    render(<TaxSummaryReport />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders each section with its forms, lines and categories', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();

    const income = screen.getByRole('region', { name: 'Taxable income' });
    expect(within(income).getByText('T1')).toBeInTheDocument();
    expect(within(income).getByText('10100 Employment income')).toBeInTheDocument();
    expect(within(income).getByText('Salary')).toBeInTheDocument();
    expect(within(income).getByText('Total $80000.00')).toBeInTheDocument();
    // Claimable is the total for income, so the column is not drawn there.
    expect(within(income).queryByText('Claimable')).not.toBeInTheDocument();

    const deductible = screen.getByRole('region', {
      name: 'Deductible expenses',
    });
    expect(within(deductible).getByText('Total $1500.00')).toBeInTheDocument();
    expect(within(deductible).getByText('Claimable $900.00')).toBeInTheDocument();
    expect(within(deductible).getByText('T2125 (copy 2)')).toBeInTheDocument();
    expect(within(deductible).getByText('8523 Meals and entertainment')).toBeInTheDocument();
    expect(within(deductible).getByText('50%')).toBeInTheDocument();
    // The Unassigned form comes last, as the server orders it.
    const formNames = within(deductible)
      .getAllByRole('button', { name: /^Hide (T2125|Unassigned)/ })
      .map((b) => b.getAttribute('aria-label'));
    expect(formNames).toEqual(['Hide T2125 (copy 2)', 'Hide Unassigned']);
    expect(within(deductible).getByText('No line')).toBeInTheDocument();
  });

  it('takes the headline tiles from totals', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();
    const tile = screen.getByText('Deductions claimable').parentElement as HTMLElement;
    expect(within(tile).getByText('$900.00')).toBeInTheDocument();
    expect(within(tile).getByText('of $1500.00 recorded')).toBeInTheDocument();
  });

  it('collapses a section, a form and a line', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();
    const deductible = screen.getByRole('region', {
      name: 'Deductible expenses',
    });

    fireEvent.click(
      within(deductible).getByRole('button', {
        name: 'Hide 8523 Meals and entertainment',
      }),
    );
    expect(within(deductible).queryByText('Dining: Client meals')).not.toBeInTheDocument();

    fireEvent.click(within(deductible).getByRole('button', { name: 'Hide T2125 (copy 2)' }));
    expect(within(deductible).queryByText('8523 Meals and entertainment')).not.toBeInTheDocument();

    const header = within(deductible).getByRole('button', {
      name: /Deductible expenses/,
    });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(within(deductible).queryByText('Donations')).not.toBeInTheDocument();
  });

  it('shows a null total as its known subtotal and names the missing currency', async () => {
    const partialMeals = {
      ...meals,
      total: null,
      claimable: null,
      knownTotal: 1000,
      knownClaimable: 500,
      missingCurrencies: ['EUR'],
    };
    const base = response();
    const deductible = base.sections[1];
    mockGetTaxSummary.mockResolvedValue(
      response({
        missingCurrencies: ['EUR'],
        excludedCount: 2,
        totals: {
          ...base.totals,
          deductible: figure(null, 1300),
          deductibleClaimable: figure(null, 800),
        },
        sections: [
          base.sections[0],
          {
            ...deductible,
            total: null,
            knownTotal: 1300,
            claimable: null,
            knownClaimable: 800,
            forms: [
              {
                ...deductible.forms[0],
                total: null,
                knownTotal: 1000,
                claimable: null,
                knownClaimable: 500,
                lines: [
                  {
                    ...deductible.forms[0].lines[0],
                    total: null,
                    knownTotal: 1000,
                    claimable: null,
                    knownClaimable: 500,
                    categories: [partialMeals],
                  },
                ],
              },
              deductible.forms[1],
            ],
          },
        ],
      }),
    );
    await renderReport();

    const section = screen.getByRole('region', { name: 'Deductible expenses' });
    expect(within(section).getByText('Known subtotal $1300.00')).toBeInTheDocument();
    expect(within(section).getByText('Known claimable subtotal $800.00')).toBeInTheDocument();
    expect(within(section).queryByText(/^Total /)).not.toBeInTheDocument();
    expect(within(section).getByRole('note')).toHaveTextContent('EUR');
    expect(within(rowNamed('Dining: Client meals')).getAllByTestId('partial-total')).toHaveLength(2);
    expect(within(rowNamed('Dining: Client meals')).getByText('$1000.00')).toBeInTheDocument();
    // Never drawn as zero.
    expect(within(rowNamed('Dining: Client meals')).queryByText('$0.00')).not.toBeInTheDocument();

    const tile = screen.getByText('Deductions claimable (known subtotal)').parentElement as HTMLElement;
    expect(within(tile).getByText('$800.00')).toBeInTheDocument();
    expect(within(tile).getByText('of at least $1300.00 recorded')).toBeInTheDocument();
    expect(screen.getByTestId('partial-data-notice')).toHaveTextContent('EUR');
  });

  it('drills a line and a category to the register over the tax year', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();

    fireEvent.click(rowNamed('8523 Meals and entertainment'));
    expect(mockPush).toHaveBeenLastCalledWith(
      '/transactions?categoryIds=cat-meals&accountStatus=all&startDate=2026-01-01&endDate=2026-12-31',
    );

    fireEvent.click(rowNamed('Donations'));
    expect(mockPush).toHaveBeenLastCalledWith(
      '/transactions?categoryIds=cat-donations&accountStatus=all&startDate=2026-01-01&endDate=2026-12-31',
    );

    fireEvent.keyDown(rowNamed('Salary'), { key: 'Enter' });
    expect(mockPush).toHaveBeenLastCalledWith(
      '/transactions?categoryIds=cat-salary&accountStatus=all&startDate=2026-01-01&endDate=2026-12-31',
    );
  });

  describe('a line that requires tags (#3021)', () => {
    /** The summary with the meals line holding `categories` in place of meals alone. */
    const withMealsLine = (categories: TaxSummaryCategory[]) => {
      const base = response();
      const deductible = base.sections[1];
      const [t2125, ...rest] = deductible.forms;
      return {
        ...base,
        sections: [
          base.sections[0],
          {
            ...deductible,
            forms: [{ ...t2125, lines: [{ ...t2125.lines[0], categories }] }, ...rest],
          },
        ],
      };
    };

    it('drills the line and its category with the tags they require', async () => {
      mockGetTaxSummary.mockResolvedValue(
        withMealsLine([{ ...meals, requiredTagIds: ['tag-biz'], requiredTagNames: ['Business'] }]),
      );
      await renderReport();
      // The category says its figure here counts only tagged rows.
      expect(within(rowNamed('Dining: Client meals')).getByText('Only when tagged Business')).toBeInTheDocument();

      fireEvent.click(rowNamed('8523 Meals and entertainment'));
      expect(mockPush).toHaveBeenLastCalledWith(expect.stringContaining('tagIds=tag-biz'));
      fireEvent.click(rowNamed('Dining: Client meals'));
      expect(mockPush).toHaveBeenLastCalledWith(expect.stringContaining('tagIds=tag-biz'));
      const pill = within(rowNamed('8523 Meals and entertainment')).getByRole('link', { name: /12 of 15 with receipts/ });
      expect(pill.getAttribute('href')).toContain('tagIds=tag-biz');
    });

    it('names the payees a line counts and drills them as the register payee filter (#3044)', async () => {
      mockGetTaxSummary.mockResolvedValue(
        withMealsLine([
          { ...meals, payeeMode: 'except', payeeIds: ['payee-cafe'], payeeNames: ['Cafe'] },
        ]),
      );
      await renderReport();
      expect(within(rowNamed('Dining: Client meals')).getByText('All payees except Cafe')).toBeInTheDocument();
      fireEvent.click(rowNamed('8523 Meals and entertainment'));
      expect(mockPush).toHaveBeenLastCalledWith(expect.stringContaining('excludePayeeIds=payee-cafe'));
      fireEvent.click(rowNamed('Dining: Client meals'));
      expect(mockPush).toHaveBeenLastCalledWith(expect.stringContaining('excludePayeeIds=payee-cafe'));
    });

    it('names no rule and offers no drill for a category counted by more than one payee rule (#3044)', async () => {
      mockGetTaxSummary.mockResolvedValue(
        withMealsLine([{ ...meals, payeeMode: 'any', payeeIds: [], payeeNames: [], mixedRules: true }]),
      );
      await renderReport();
      const categoryRow = rowNamed('Dining: Client meals');
      expect(within(categoryRow).getByText('Counted by more than one payee rule')).toBeInTheDocument();
      fireEvent.click(rowNamed('8523 Meals and entertainment'));
      fireEvent.click(categoryRow);
      expect(mockPush).not.toHaveBeenCalled();
      expect(within(categoryRow).queryByRole('link')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /export/i }));
      fireEvent.click(screen.getByText(/CSV/i));
      const [, , rows] = mockExportToCsv.mock.calls[0];
      expect(rows.find((row: unknown[]) => row[4] === 'Dining: Client meals')[6]).toBe(
        'Counted by more than one payee rule',
      );
    });

    it('offers no line drill when its categories require different tags', async () => {
      const other = { ...meals, categoryId: 'cat-gifts', name: 'Client gifts', requiredTagIds: [] };
      mockGetTaxSummary.mockResolvedValue(withMealsLine([{ ...meals, requiredTagIds: ['tag-biz'] }, other]));
      await renderReport();

      const lineRow = rowNamed('8523 Meals and entertainment');
      fireEvent.click(lineRow);
      expect(mockPush).not.toHaveBeenCalled();
      expect(within(lineRow).queryByRole('link')).not.toBeInTheDocument();
      // Each category still drills on its own terms.
      fireEvent.click(rowNamed('Client gifts'));
      expect(mockPush).toHaveBeenLastCalledWith(expect.not.stringContaining('tagIds'));
    });

    it('does not advise including categories when every row was left out for want of a tag', async () => {
      mockGetTaxSummary.mockResolvedValue(response({ sections: [], untaggedRowCount: 2 }));
      await renderReport();
      expect(screen.getByText('No tax-included category has transactions in 2026')).toBeInTheDocument();
      expect(screen.queryByText('Include on tax reports')).not.toBeInTheDocument();
    });
  });

  it('links the missing receipts to the register with -has:attachment', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();

    const lineRow = rowNamed('8523 Meals and entertainment');
    const link = within(lineRow).getByRole('link', {
      name: /12 of 15 with receipts/,
    });
    expect(link).toHaveAttribute(
      'href',
      '/transactions?categoryIds=cat-meals&accountStatus=all&search=-has%3Aattachment&startDate=2026-01-01&endDate=2026-12-31',
    );
    // Following the pill is the pill's, not the row's. (jsdom cannot navigate,
    // so the link's own default is cancelled; the click still bubbles.)
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(mockPush).not.toHaveBeenCalled();

    // Full coverage is a plain pill.
    expect(within(rowNamed('Salary')).getByText('24 of 24 with receipts').tagName).toBe('SPAN');
  });

  it('exports one CSV row per category', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByText(/CSV/i));

    const [filename, headers, rows] = mockExportToCsv.mock.calls[0];
    expect(filename).toBe('tax-summary-2026');
    expect(headers).toEqual([
      'Form',
      'Copy',
      'Line number',
      'Line name',
      'Category',
      'Only when tagged',
      'Payees counted',
      'Treatment',
      'Percentage',
      'Amount',
      'Claimable',
      'Transactions',
      'With receipts',
      'No rate for',
      'Plan window start',
      'Plan window end',
    ]);
    expect(rows).toEqual([
      ['T1', null, '10100', 'Employment income', 'Salary', '', '', 'Taxable income', null, 80000, 80000, 24, 24, '', '', ''],
      [
        'T2125',
        '2',
        '8523',
        'Meals and entertainment',
        'Dining: Client meals',
        '',
        '',
        'Deductible expenses',
        50,
        1200,
        600,
        15,
        12,
        '',
        '',
        '',
      ],
      ['Unassigned', null, null, null, 'Donations', '', '', 'Deductible expenses', null, 300, 300, 3, 3, '', '', ''],
    ]);
  });

  it('writes an unconverted category as empty cells naming the currency', async () => {
    const base = response();
    const partial = {
      ...salary,
      total: null,
      claimable: null,
      knownTotal: 0,
      knownClaimable: 0,
      missingCurrencies: ['EUR'],
    };
    const sections = [
      {
        ...base.sections[0],
        forms: [
          {
            ...base.sections[0].forms[0],
            lines: [{ ...base.sections[0].forms[0].lines[0], categories: [partial] }],
          },
        ],
      },
    ];
    mockGetTaxSummary.mockResolvedValue(response({ sections }));
    await renderReport();
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByText(/CSV/i));
    const rows = mockExportToCsv.mock.calls[0][2] as unknown[][];
    expect(rows).toEqual([
      ['T1', null, '10100', 'Employment income', 'Salary', '', '', 'Taxable income', null, null, null, 24, 24, 'EUR', '', ''],
    ]);
  });

  it('shows the empty state with links to Categories and Tax forms & lines', async () => {
    mockGetTaxSummary.mockResolvedValue(response({ sections: [] }));
    await renderReport();
    expect(screen.getByText('No tax-included category has transactions in 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Categories' })).toHaveAttribute('href', '/categories');
    expect(screen.getByRole('link', { name: 'Open Tax forms & lines' })).toHaveAttribute('href', '/taxes/forms');
    expect(screen.getByRole('link', { name: 'Categories' })).toHaveAttribute('href', '/categories');
    expect(screen.getByRole('link', { name: 'Tax forms & lines' })).toHaveAttribute('href', '/taxes/forms');
    expect(screen.getByText('Include on tax reports').tagName).toBe('STRONG');
    expect(screen.getByText('Suggest tax categories').tagName).toBe('STRONG');
    expect(screen.queryByText('Taxable income')).not.toBeInTheDocument();
  });

  it('always links back to Tax forms & lines from the toolbar', async () => {
    await renderReport();
    expect(screen.getByRole('link', { name: 'Manage tax forms & lines' })).toHaveAttribute('href', '/taxes/forms');
  });

  it('keeps the reference-only note out of the summary-tile styling', async () => {
    // ui-rep-tile draws a tile's second line as a large figure in Folio and Pebble.
    await renderReport();
    const note = screen.getByText('For Reference Only').parentElement!;
    expect(note).not.toHaveClass('ui-rep-tile');
    expect(note).toHaveClass('text-sm');
  });

  it('hints at categories with activity that are not tax-included', async () => {
    mockGetTaxSummary.mockResolvedValue(response({ untrackedCategoryCount: 3 }));
    await renderReport();
    const hint = screen.getByTestId('tax-summary-untracked');
    expect(hint).toHaveTextContent('3 categories with transactions in 2026 are not included on tax reports.');
    expect(within(hint).getByRole('link', { name: 'Review categories' })).toHaveAttribute('href', '/categories');
  });

  it('names the account setting when deductible transfers were left out (CT-7)', async () => {
    mockGetTaxSummary.mockResolvedValue(response({ uncountedTransferCount: 2 }));
    await renderReport();
    const note = screen.getByTestId('tax-summary-uncounted-transfers');
    expect(note).toHaveTextContent(
      '2 deductible or credit transfers in 2026 are not counted because the money did not go into one of your accounts marked tax-advantaged.',
    );
    expect(note).toHaveTextContent('Turn on Tax-advantaged in the settings of your RRSP, IRA, HSA or similar account');
    expect(within(note).getByRole('link', { name: 'Open accounts' })).toHaveAttribute('href', '/accounts');
  });

  it('shows the left-out transfers note over an empty summary too', async () => {
    mockGetTaxSummary.mockResolvedValue(response({ sections: [], uncountedTransferCount: 1 }));
    await renderReport();
    expect(screen.getByTestId('tax-summary-uncounted-transfers')).toHaveTextContent(
      '1 deductible or credit transfer in 2026 is not counted',
    );
  });

  it('shows no left-out transfers note when every transfer counted', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();
    expect(screen.queryByTestId('tax-summary-uncounted-transfers')).not.toBeInTheDocument();
  });

  it('labels a tax year starting 6 April "2026-2027"', async () => {
    usePreferencesStore.setState({
      preferences: {
        timezone: 'UTC',
        taxYearStartMonth: 4,
        taxYearStartDay: 6,
      } as never,
    });
    mockGetTaxSummary.mockResolvedValue(
      response({
        taxYear: {
          year: 2026,
          label: '2026-2027',
          startDate: '2026-04-06',
          endDate: '2027-04-05',
        },
      }),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    try {
      await renderReport();
    } finally {
      vi.useRealTimers();
    }
    expect(mockGetTaxSummary).toHaveBeenCalledWith(2026);
    expect(screen.getByRole('heading', { name: 'Tax year 2026-2027' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2026-2027' })).toBeInTheDocument();
    fireEvent.click(rowNamed('Salary'));
    expect(mockPush).toHaveBeenLastCalledWith(
      '/transactions?categoryIds=cat-salary&accountStatus=all&startDate=2026-04-06&endDate=2027-04-05',
    );
  });

  it('asks for the year picked in the selector', async () => {
    mockGetTaxSummary.mockResolvedValue(response());
    await renderReport();
    const select = screen.getByLabelText('Tax year') as HTMLSelectElement;
    const previous = String(Number(select.value) - 1);
    await act(async () => {
      fireEvent.change(select, { target: { value: previous } });
    });
    expect(mockGetTaxSummary).toHaveBeenLastCalledWith(Number(previous));
  });
});

describe('TaxSummaryReport: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-12-31T20:00:00Z', 1, 1, 2027],
    ['America/Los_Angeles', '2027-01-01T03:00:00Z', 1, 1, 2026],
    ['UTC', '2026-12-31T20:00:00Z', 1, 1, 2026],
    ['UTC', '2027-04-05T12:00:00Z', 4, 6, 2026],
    ['UTC', '2027-04-06T12:00:00Z', 4, 6, 2027],
  ])('%s at %s with a start of %i/%i opens on tax year %i', async (timezone, instant, month, day, year) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({
      preferences: {
        timezone,
        taxYearStartMonth: month,
        taxYearStartDay: day,
      } as never,
    });
    mockGetTaxSummary.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      render(<TaxSummaryReport />);
    });
    expect(mockGetTaxSummary).toHaveBeenCalledWith(year);
  });
});
