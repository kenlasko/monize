import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, within } from '@/test/render';
import {
  planFixture,
  planYearsFixture,
  projectionFixture,
  summaryFixture,
  taxFormsFixture,
} from '@/test/retirement-plan-fixtures';
import { useRetirementPlanYearsStore } from '@/store/retirementPlanYearsStore';
import type { Account } from '@/types/account';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { RetirementPlanCard } from './RetirementPlanCard';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-06-01' }));
vi.mock('@/lib/retirement-plans', () => ({ retirementPlansApi: { putYear: vi.fn() } }));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { getById: vi.fn(), update: vi.fn() },
}));

const accounts = [
  { id: 'acc-chequing', name: 'Chequing' },
  { id: 'acc-rrsp', name: 'RRSP' },
] as Account[];

async function renderCard(years: RetirementPlanSummary[]) {
  return act(async () =>
    render(
      <RetirementPlanCard
        plan={planFixture()}
        planYears={planYearsFixture(years)}
        taxForms={taxFormsFixture()}
        brokerageIds={new Set()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onYearSaved={vi.fn()}
        accounts={accounts}
        onScheduleChanged={vi.fn()}
      />,
    ),
  );
}

describe('RetirementPlanCard, the current year projection', () => {
  beforeEach(() => {
    useRetirementPlanYearsStore.setState({ choices: {}, othersShown: {} });
  });

  it('adds the projected part to the bar and says what would be used and left by the window end', async () => {
    await renderCard([summaryFixture({ projection: projectionFixture() })]);
    const projected = screen.getByTestId('limit-bar-projected');
    // 9,900 used and 11,400 projected of 18,400: the segment is the 1,500 between.
    expect(parseFloat(projected.style.width)).toBeCloseTo(((11400 - 9900) / 18400) * 100, 3);
    const line = screen.getByTestId('limit-projection');
    expect(line).toHaveTextContent(/11,400\.00 used by .*2027 with what is scheduled/);
    expect(line).toHaveTextContent(/7,000\.00 would be left/);
  });

  it('draws the projected part and its legend dot in the theme projection colour, not a fixed hue', async () => {
    await renderCard([summaryFixture({ projection: projectionFixture() })]);
    const projected = screen.getByTestId('limit-bar-projected');
    expect(projected.style.backgroundColor).toBe('var(--chart-projected)');
    expect(projected.className).not.toMatch(/\b(bg|dark:bg)-(sky|violet|blue)-/);
    const dot = screen.getByTestId('limit-projection').querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dot.style.backgroundColor).toBe('var(--chart-projected)');
  });

  it('warns when what is scheduled would go over the limit', async () => {
    const projection = projectionFixture({
      limits: [
        {
          limitId: 'lim-1',
          projected: 9000,
          knownProjected: 9000,
          projectedUsed: 18900,
          knownProjectedUsed: 18900,
          projectedUsedMissingCurrencies: [],
          projectedRemaining: -500,
          missingCurrencies: [],
        },
      ],
    });
    await renderCard([summaryFixture({ projection })]);
    expect(screen.getByTestId('limit-projection')).toHaveTextContent(/Would go over the limit by .*500\.00/);
    expect(screen.getByTestId('limit-bar-projected').className).toMatch(/amber/);
    expect(screen.getByTestId('limit-bar-projected').style.backgroundColor).toBe('');
  });

  it('shows nothing projected when nothing is scheduled', async () => {
    const projection = projectionFixture({
      kinds: [{ kindId: 'kind-1', projected: 0, knownProjected: 0, missingCurrencies: [] }],
      limits: [
        {
          limitId: 'lim-1',
          projected: 0,
          knownProjected: 0,
          projectedUsed: 9900,
          knownProjectedUsed: 9900,
          projectedUsedMissingCurrencies: [],
          projectedRemaining: 8500,
          missingCurrencies: [],
        },
      ],
      schedules: [],
    });
    await renderCard([summaryFixture({ projection })]);
    expect(screen.queryByTestId('limit-bar-projected')).not.toBeInTheDocument();
    expect(screen.queryByTestId('limit-projection')).not.toBeInTheDocument();
  });

  it('marks a projection it cannot work out as unknown rather than leaving it out', async () => {
    const projection = projectionFixture({
      limits: [
        {
          limitId: 'lim-1',
          projected: null,
          knownProjected: 1000,
          projectedUsed: null,
          knownProjectedUsed: 10900,
          projectedUsedMissingCurrencies: [],
          projectedRemaining: null,
          missingCurrencies: [],
        },
      ],
    });
    await renderCard([summaryFixture({ projection })]);
    expect(screen.queryByTestId('limit-bar-projected')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('limit-projection')).getByTestId('unknown-amount')).toBeInTheDocument();
  });

  it('shows the projected use as partial, with what is used in it, when a scheduled amount has no rate', async () => {
    const projection = projectionFixture({
      limits: [
        {
          limitId: 'lim-1',
          projected: null,
          knownProjected: 1000,
          projectedUsed: null,
          knownProjectedUsed: 10900,
          projectedUsedMissingCurrencies: ['EUR'],
          projectedRemaining: null,
          missingCurrencies: ['EUR'],
        },
      ],
    });
    await renderCard([summaryFixture({ projection })]);
    const line = screen.getByTestId('limit-projection');
    expect(line).toHaveTextContent(/10,900\.00.*partial.*used by/);
    expect(within(line).queryByTestId('unknown-amount')).not.toBeInTheDocument();
  });

  it('blames the used rows with no rate, not a scheduled amount, when they are what is missing', async () => {
    const projection = projectionFixture({
      limits: [
        {
          limitId: 'lim-1',
          projected: 1500,
          knownProjected: 1500,
          projectedUsed: null,
          knownProjectedUsed: 11400,
          projectedUsedMissingCurrencies: ['GBP'],
          projectedRemaining: null,
          missingCurrencies: [],
        },
      ],
    });
    await renderCard([summaryFixture({ projection })]);
    const line = screen.getByTestId('limit-projection');
    expect(line).toHaveTextContent(/11,400\.00.*partial/);
    expect(within(line).queryByTestId('unknown-amount')).not.toBeInTheDocument();
  });

  it('sets the kinds and the scheduled contributions side by side in the open current year', async () => {
    await renderCard([summaryFixture({ projection: projectionFixture() })]);
    const box = screen.getByTestId('scheduled-contributions');
    expect(within(box).getByRole('heading', { name: 'Scheduled contributions' })).toBeInTheDocument();
    const grid = box.parentElement!.parentElement!;
    expect(grid.className).toMatch(/lg:grid-cols-2/);
    expect(within(grid).getByRole('heading', { name: 'Contributions by kind' })).toBeInTheDocument();
    // The kind row carries what is scheduled for it.
    const kindRow = screen.getByTestId('kind-row');
    expect(within(kindRow).getByText('Scheduled')).toBeInTheDocument();
    expect(within(kindRow).getByText(/1,500\.00/)).toBeInTheDocument();
  });

  it('keeps an earlier year as it was: no projection, no scheduled box', async () => {
    useRetirementPlanYearsStore.setState({ choices: {}, othersShown: { 'plan-1': true } });
    await renderCard([
      summaryFixture({ projection: projectionFixture() }),
      summaryFixture({ taxYear: 2025, projection: null }),
    ]);
    expect(screen.getAllByTestId('scheduled-contributions')).toHaveLength(1);
    expect(screen.getAllByTestId('limit-projection')).toHaveLength(1);
  });
});
