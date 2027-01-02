import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@/test/render';
import { limitSummaryFixture, projectionFixture, summaryFixture } from '@/test/retirement-plan-fixtures';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { RetirementPlansWidget, plansToShow } from './RetirementPlansWidget';

const currentSummaries = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: { currentSummaries: (...args: unknown[]) => currentSummaries(...args) },
}));

let mockToday = '2026-06-01';
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => mockToday }));

let mockPlanIds: string[] = [];
const updateConfig = vi.fn();
vi.mock('@/hooks/useWidgetConfig', () => ({
  useWidgetConfig: (_id: string, defaults: object) => ({
    config: { ...defaults, planIds: mockPlanIds },
    updateConfig,
  }),
}));

const push = vi.fn();
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));

/** A plan year with nothing to look into: every figure known, no transfer left uncounted. */
function cleanSummary(overrides: Partial<RetirementPlanSummary> = {}): RetirementPlanSummary {
  return summaryFixture({
    unmatchedTransfersIn: { count: 0, total: 0, knownTotal: 0, missingCurrencies: [] },
    ...overrides,
  });
}

const tfsa = cleanSummary({
  planId: 'plan-2',
  name: 'TFSA',
  holderName: null,
  taxYear: 2026,
  window: { startDate: '2026-01-01', endDate: '2026-12-31', deadline: '2026-12-31', deadlineIsDefault: true, aligned: true },
  limits: [limitSummaryFixture({ limitId: 'lim-2', name: 'TFSA room', amount: 7000, room: 7000, used: 2000, knownUsed: 2000, remaining: 5000 })],
  kinds: [],
});

async function renderWidget(parentLoading = false) {
  await act(async () => {
    render(<RetirementPlansWidget isLoading={parentLoading} />);
  });
}

describe('plansToShow', () => {
  const all = [cleanSummary(), tfsa];

  it('shows every plan when none is chosen', () => {
    expect(plansToShow(all, []).map((s) => s.planId)).toEqual(['plan-1', 'plan-2']);
  });

  it('shows only the chosen plans, in the server order', () => {
    expect(plansToShow(all, ['plan-2']).map((s) => s.planId)).toEqual(['plan-2']);
    expect(plansToShow(all, ['plan-2', 'plan-1']).map((s) => s.planId)).toEqual(['plan-1', 'plan-2']);
  });

  it('ignores a chosen plan that no longer exists, and shows every plan when none of the chosen survive', () => {
    expect(plansToShow(all, ['gone', 'plan-1']).map((s) => s.planId)).toEqual(['plan-1']);
    expect(plansToShow(all, ['gone']).map((s) => s.planId)).toEqual(['plan-1', 'plan-2']);
  });
});

describe('RetirementPlansWidget', () => {
  beforeEach(() => {
    currentSummaries.mockReset();
    updateConfig.mockReset();
    push.mockReset();
    mockPlanIds = [];
    mockToday = '2026-06-01';
  });

  it('waits for the page before asking for the plans', async () => {
    currentSummaries.mockResolvedValue([]);
    await renderWidget(true);
    expect(currentSummaries).not.toHaveBeenCalled();
    expect(screen.getByTestId('retirement-plans-loading')).toBeInTheDocument();
  });

  it("shows each plan's current year with a bar per limit, and links the title to Retirement Accounts", async () => {
    currentSummaries.mockResolvedValue([cleanSummary(), tfsa]);
    await renderWidget();

    expect(screen.getByRole('link', { name: 'Retirement Plans' })).toHaveAttribute('href', '/taxes/retirement-accounts');
    expect(screen.getAllByTestId('retirement-plan-row')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: "Ken's RRSP (Ken)" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TFSA' })).toBeInTheDocument();
    expect(screen.getAllByText('Plan year 2026')).toHaveLength(2);
    expect(screen.getByRole('progressbar', { name: 'RRSP deduction limit, plan year 2026' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'TFSA room, plan year 2026' })).toBeInTheDocument();
  });

  it("marks a plan year the page would warn about, and only that one", async () => {
    // The fixture's year has a transfer in that no kind counted.
    currentSummaries.mockResolvedValue([summaryFixture(), tfsa]);
    await renderWidget();
    expect(
      screen.getByRole('button', {
        name: "Something in plan year 2026 of Ken's RRSP needs a look. Open Retirement Accounts for the details.",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /needs a look/ })).toHaveLength(1);
  });

  it('says how long is left to contribute when the window ends soon', async () => {
    mockToday = '2027-02-17';
    currentSummaries.mockResolvedValue([cleanSummary()]);
    await renderWidget();
    expect(screen.getByText('Plan year 2026: 12 days left to contribute')).toBeInTheDocument();
  });

  it("lists each kind's total for a plan with no limits", async () => {
    currentSummaries.mockResolvedValue([cleanSummary({ limits: [] })]);
    await renderWidget();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByText('RRSP contribution')).toBeInTheDocument();
  });

  it('shows what is scheduled on the bar, as the page does', async () => {
    currentSummaries.mockResolvedValue([cleanSummary({ projection: projectionFixture() })]);
    await renderWidget();
    expect(screen.getByTestId('limit-bar-projected')).toBeInTheDocument();
    expect(screen.getByTestId('limit-projection')).toHaveTextContent(/11,400\.00 used by .*2027 with what is scheduled/);
  });

  it("adds what is scheduled under each kind's total for a plan with no limits", async () => {
    currentSummaries.mockResolvedValue([cleanSummary({ limits: [], projection: projectionFixture({ limits: [] }) })]);
    await renderWidget();
    expect(screen.getByTestId('kind-projection')).toHaveTextContent(/\+.*1,500\.00 scheduled/);
  });

  it('shows only the plans chosen in its settings', async () => {
    mockPlanIds = ['plan-2'];
    currentSummaries.mockResolvedValue([cleanSummary(), tfsa]);
    await renderWidget();
    expect(screen.getAllByTestId('retirement-plan-row')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'TFSA' })).toBeInTheDocument();
  });

  it('offers the plan picker in its settings once there is more than one plan', async () => {
    currentSummaries.mockResolvedValue([cleanSummary(), tfsa]);
    await renderWidget();
    fireEvent.click(screen.getByRole('button', { name: 'Configure Retirement Plans' }));
    expect(screen.getByText('Plans')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Plans:/ })).toHaveTextContent('All plans');
  });

  it('offers no plan picker for a single plan', async () => {
    currentSummaries.mockResolvedValue([cleanSummary()]);
    await renderWidget();
    fireEvent.click(screen.getByRole('button', { name: 'Configure Retirement Plans' }));
    expect(screen.queryByText('Plans')).not.toBeInTheDocument();
  });

  it('points to Retirement Accounts when there are no plans', async () => {
    currentSummaries.mockResolvedValue([]);
    await renderWidget();
    expect(screen.getByRole('link', { name: 'Set one up' })).toHaveAttribute('href', '/taxes/retirement-accounts');
  });

  it('says the plans could not be loaded, never that there are none', async () => {
    currentSummaries.mockRejectedValue(new Error('network'));
    await renderWidget();
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your retirement plans.");
    expect(screen.queryByText(/No retirement plans yet/)).not.toBeInTheDocument();
  });
});
