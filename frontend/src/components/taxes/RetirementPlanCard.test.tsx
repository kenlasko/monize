import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import {
  limitSummaryFixture,
  planFixture,
  planYearsFixture,
  summaryFixture,
  taxFormsFixture,
} from '@/test/retirement-plan-fixtures';
import { useRetirementPlanYearsStore } from '@/store/retirementPlanYearsStore';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { RetirementPlanCard } from './RetirementPlanCard';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
let mockToday = '2026-06-01';
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => mockToday }));

const mockPutYear = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: {
    putYear: (...args: unknown[]) => mockPutYear(...args),
  },
}));

const onEdit = vi.fn();
const onDelete = vi.fn();
const onYearSaved = vi.fn();
const noBrokerages: ReadonlySet<string> = new Set();

/** Types a figure into the open year form: a save sends only what was changed. */
async function typeFigure(value: string) {
  const amount = screen.getByLabelText('RRSP deduction limit (CAD)');
  await act(async () => {
    fireEvent.change(amount, { target: { value } });
    fireEvent.blur(amount);
  });
}

async function renderCard(
  summary: RetirementPlanSummary | RetirementPlanSummary[] = summaryFixture(),
  plan = planFixture(),
  currentYear = 2026,
) {
  const years = Array.isArray(summary) ? summary : [summary];
  return act(async () =>
    render(
      <RetirementPlanCard
        plan={plan}
        planYears={planYearsFixture(years, { currentYear })}
        taxForms={taxFormsFixture()}
        brokerageIds={noBrokerages}
        onEdit={onEdit}
        onDelete={onDelete}
        onYearSaved={onYearSaved}
      />,
    ),
  );
}

describe('RetirementPlanCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToday = '2026-06-01';
    useRetirementPlanYearsStore.setState({ choices: {}, othersShown: {} });
  });

  describe('the figures of the plan year', () => {
    it('shows the name, holder, plan year, window and the limit bar of the specification example', async () => {
      await renderCard();
      expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
      expect(screen.getByText('Holder: Ken')).toBeInTheDocument();
      expect(screen.getByText('Plan year 2026')).toBeInTheDocument();
      expect(screen.getByText(/2026 to .*2027/)).toBeInTheDocument();
      const bar = screen.getByRole('progressbar', { name: 'RRSP deduction limit, plan year 2026' });
      expect(bar).toHaveAttribute('aria-valuenow', '9900');
      expect(bar).toHaveAttribute('aria-valuemax', '18400');
      expect(bar).toHaveAttribute('aria-valuemin', '0');
      expect(bar.getAttribute('aria-valuetext')).toMatch(/9,900\.00.*18,400\.00.*8,500\.00 left/);
      expect(screen.getByText(/8,500\.00 left/)).toBeInTheDocument();
      expect(screen.getByText(/9,900\.00 used of .*18,400\.00/)).toBeInTheDocument();
    });

    it('says how far over the limit, in text and an icon, and caps the bar at full width', async () => {
      const over = limitSummaryFixture({ used: 20000, knownUsed: 20000, remaining: -1600 });
      await renderCard(summaryFixture({ limits: [over] }));
      expect(screen.getByText(/Over the limit by .*1,600\.00/)).toBeInTheDocument();
      const bar = screen.getByRole('progressbar');
      expect(bar).toHaveAttribute('aria-valuenow', '18400');
      expect(bar.getAttribute('aria-valuetext')).toMatch(/over the limit by .*1,600\.00/);
      expect((bar.firstChild as HTMLElement).style.width).toBe('100%');
    });

    it('says a CUMULATIVE limit includes earlier years', async () => {
      const cumulative = limitSummaryFixture({ roomMode: 'CUMULATIVE', room: 25000, remaining: 15100 });
      await renderCard(summaryFixture({ limits: [cumulative] }));
      expect(screen.getByText(/The room includes earlier years, and used counts the same years/)).toBeInTheDocument();
    });

    it('shows Not entered with what is used and a button that opens the year form', async () => {
      const none = limitSummaryFixture({ amount: null, room: null, remaining: null });
      await renderCard(summaryFixture({ limits: [none] }));
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(screen.getByText('Not entered')).toBeInTheDocument();
      expect(screen.getByText(/9,900\.00.* used/)).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Enter the 2026 figure for RRSP deduction limit" }));
      });
      expect(screen.getByRole('dialog')).toHaveTextContent("Ken's RRSP, plan year 2026");
    });

    it('names the years missing from a CUMULATIVE span', async () => {
      const gap = limitSummaryFixture({
        roomMode: 'CUMULATIVE',
        amount: 7000,
        room: null,
        remaining: null,
        missingYears: [2024, 2025],
      });
      await renderCard(summaryFixture({ limits: [gap] }));
      expect(screen.getByText(/no figure was entered for 2024 and 2025/)).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      // The button opens the year that is missing, not the one the card shows.
      mockPutYear.mockResolvedValue(planFixture());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter the 2024 figure for RRSP deduction limit' }));
      });
      expect(screen.getByRole('dialog')).toHaveTextContent("Ken's RRSP, plan year 2024");
      await typeFigure('6500');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2024, expect.anything());
    });

    it('labels an unknown used figure as partial, names the currencies and leaves the remainder unknown', async () => {
      const partial = limitSummaryFixture({
        used: null,
        knownUsed: 3000,
        remaining: null,
        missingCurrencies: ['USD'],
      });
      await renderCard(summaryFixture({ limits: [partial] }));
      expect(screen.getAllByTestId('partial-total').length).toBeGreaterThan(0);
      expect(screen.getByText('partial')).toBeInTheDocument();
      expect(screen.getByText(/No exchange rate into CAD for USD/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open Currencies' })).toHaveAttribute('href', '/currencies');
      expect(screen.getByTestId('unknown-amount')).toBeInTheDocument();
      expect(screen.queryByText(/left$/)).not.toBeInTheDocument();
      expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/partial figure/);
    });

    it('notes the limit is already exceeded when the known part alone is over a partial figure', async () => {
      const partial = limitSummaryFixture({ used: null, knownUsed: 19000, remaining: null, missingCurrencies: ['USD'] });
      await renderCard(summaryFixture({ limits: [partial] }));
      expect(screen.getByText('The converted part is over the limit')).toBeInTheDocument();
    });
  });

  describe('the window', () => {
    it('counts the days inside the last two months', async () => {
      mockToday = '2027-02-17';
      await renderCard();
      expect(screen.getByText('Ends in 12 days')).toBeInTheDocument();
    });

    it('has its own wording for the last day and says nothing earlier', async () => {
      mockToday = '2027-03-01';
      const { unmount } = await renderCard();
      expect(screen.getByText('Last day of the window')).toBeInTheDocument();
      unmount();
      mockToday = '2026-06-01';
      await renderCard();
      expect(screen.queryByText(/Ends in/)).not.toBeInTheDocument();
    });
  });

  describe('the kind rows', () => {
    it('shows the total, the limit it uses, its tax line and a register link for the window', async () => {
      await renderCard();
      const row = screen.getByTestId('kind-row');
      expect(within(row).getByText('RRSP contribution')).toBeInTheDocument();
      expect(within(row).getByText(/9,900\.00/)).toBeInTheDocument();
      expect(within(row).getByText('RRSP deduction limit')).toBeInTheDocument();
      expect(within(row).getByText('Deductible')).toBeInTheDocument();
      expect(within(row).getByText('T1')).toBeInTheDocument();
      expect(within(row).getByText('Line 20800, RRSP deduction')).toBeInTheDocument();
      expect(within(row).getByText('10 transactions')).toBeInTheDocument();
      const href = within(row).getByRole('link', { name: 'View RRSP contribution in the register' }).getAttribute('href')!;
      const params = new URL(href, 'http://x').searchParams;
      expect(params.get('accountIds')).toBe('acc-rrsp');
      expect(params.get('categoryId')).toBe('cat-rrsp');
      expect(params.get('startDate')).toBe('2026-03-03');
      expect(params.get('endDate')).toBe('2027-03-01');
    });

    it('marks a kind with nothing to match as Not tracked, with what to do, and no register link', async () => {
      const untracked = {
        ...summaryFixture().kinds[0],
        tracked: false,
        total: 0,
        knownTotal: 0,
        transactionCount: 0,
      };
      await renderCard(summaryFixture({ kinds: [untracked] }));
      const row = screen.getByTestId('kind-row');
      expect(within(row).getByText('Not tracked')).toBeInTheDocument();
      expect(within(row).getByText(/its zero does not mean no contributions/)).toBeInTheDocument();
      expect(within(row).queryByRole('link')).not.toBeInTheDocument();
      fireEvent.click(within(row).getByRole('button', { name: 'Edit plan' }));
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan-1' }));
    });

    it('shows an unknown kind total as partial and names the currency', async () => {
      const unknown = { ...summaryFixture().kinds[0], total: null, knownTotal: 4000, missingCurrencies: ['EUR'] };
      await renderCard(summaryFixture({ kinds: [unknown] }));
      const row = screen.getByTestId('kind-row');
      expect(within(row).getByTestId('partial-total')).toHaveTextContent(/4,000\.00/);
      expect(within(row).getByText(/No exchange rate into CAD for EUR/)).toBeInTheDocument();
    });

    it('shows a kind that uses no limit and has no tax line', async () => {
      const plan = planFixture({
        kinds: [{ ...planFixture().kinds[0], limitId: null, taxTreatment: null, taxFormId: null, taxFormLineId: null }],
      });
      const kind = { ...summaryFixture().kinds[0], limitId: null };
      await renderCard(summaryFixture({ kinds: [kind] }), plan);
      expect(screen.getByText('Uses no limit')).toBeInTheDocument();
      expect(screen.getByText('None')).toBeInTheDocument();
    });

    it('links a transfers-in kind with neither category nor payee through the transfer pseudo-category', async () => {
      const plan = planFixture({
        kinds: [{ ...planFixture().kinds[0], categoryId: null, matchTransfersIn: true }],
      });
      await renderCard(summaryFixture(), plan);
      const href = screen.getByRole('link', { name: /View RRSP contribution/ }).getAttribute('href')!;
      expect(new URL(href, 'http://x').searchParams.get('categoryId')).toBe('transfer');
    });
  });

  describe('transfers in not counted', () => {
    it('gives the count, the amount, a register link and how to make them count', async () => {
      await renderCard();
      const box = screen.getByTestId('unmatched-transfers');
      expect(within(box).getByText('Transfers in not counted')).toBeInTheDocument();
      expect(box).toHaveTextContent(/1 transfer in of .*2,000\.00 matched no contribution kind/);
      expect(box).toHaveTextContent(/To count them, edit the plan/);
      const href = within(box).getByRole('link', { name: 'View the transfers in the register' }).getAttribute('href')!;
      expect(new URL(href, 'http://x').searchParams.get('categoryId')).toBe('transfer');
    });

    it('is absent when none were left out', async () => {
      await renderCard(
        summaryFixture({ unmatchedTransfersIn: { count: 0, total: 0, knownTotal: 0, missingCurrencies: [] } }),
      );
      expect(screen.queryByTestId('unmatched-transfers')).not.toBeInTheDocument();
    });

    it('shows an unknown amount as partial', async () => {
      await renderCard(
        summaryFixture({ unmatchedTransfersIn: { count: 2, total: null, knownTotal: 500, missingCurrencies: ['GBP'] } }),
      );
      expect(within(screen.getByTestId('unmatched-transfers')).getByTestId('partial-total')).toHaveTextContent(/500\.00/);
    });
  });

  describe('a plan with no accounts', () => {
    it('says so and offers the edit form', async () => {
      await renderCard(summaryFixture(), planFixture({ accounts: [] }));
      expect(screen.getByText(/No account is set for this plan/)).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit plan' })[0]);
      expect(onEdit).toHaveBeenCalled();
    });
  });

  describe('actions', () => {
    it('edits and deletes the plan', async () => {
      await renderCard();
      fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan-1' }));
      fireEvent.click(screen.getByRole('button', { name: "Delete Ken's RRSP" }));
      expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'plan-1' }));
    });

    it('saves the figures of the year and hands the page the saved plan', async () => {
      mockPutYear.mockResolvedValue(planFixture({ name: 'Saved plan' }));
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Enter figures for 2026" }));
      });
      await typeFigure('19000');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2026, {
        limits: [{ limitId: 'lim-1', amount: 19000 }],
      });
      expect(onYearSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Saved plan' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('keeps the year form open with the refusal when the save is refused', async () => {
      mockPutYear.mockRejectedValue({ response: { data: { message: 'The deadline must be after the previous one' } } });
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Enter figures for 2026" }));
      });
      await typeFigure('19000');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(await screen.findByText('The deadline must be after the previous one')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(onYearSaved).not.toHaveBeenCalled();
    });

    it('asks before closing a year form with a typed figure, and its Save saves', async () => {
      mockPutYear.mockResolvedValue(planFixture());
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2026' }));
      });
      await typeFigure('20000');
      await act(async () => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(screen.getByText('Unsaved Changes')).toBeInTheDocument();
      expect(mockPutYear).not.toHaveBeenCalled();
      const saveButtons = screen.getAllByRole('button', { name: /^Save/ });
      await act(async () => {
        fireEvent.click(saveButtons[saveButtons.length - 1]);
      });
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2026, {
        limits: [{ limitId: 'lim-1', amount: 20000 }],
      });
    });

  });

  describe('the years', () => {
    const earlier = (taxYear: number, over: Partial<RetirementPlanSummary> = {}) =>
      summaryFixture({
        taxYear,
        window: { startDate: `${taxYear}-03-02`, endDate: `${taxYear + 1}-03-01`, deadline: `${taxYear + 1}-03-01`, deadlineIsDefault: true, aligned: false },
        ...over,
      });
    const rowOf = (year: number) =>
      within(screen.getByRole('button', { name: `Plan year ${year}` }).closest('li') as HTMLElement);
    const toggle = (year: number) => act(async () => fireEvent.click(screen.getByRole('button', { name: `Plan year ${year}` })));

    const showOthers = () =>
      act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show Other Years' })));
    const listed = () => screen.getAllByRole('button', { name: /^Plan year/ }).map((button) => button.textContent);

    it('shows the current plan year alone until the others are asked for, and remembers that', async () => {
      const years = [earlier(2027), summaryFixture(), earlier(2025)];
      const view = await renderCard(years);
      expect(listed()).toEqual(['Plan year 2026']);
      expect(screen.queryByLabelText('Earlier Plan Year')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show Other Years' })).toHaveAttribute('aria-expanded', 'false');
      await showOthers();
      expect(listed()).toEqual(['Plan year 2027', 'Plan year 2026', 'Plan year 2025']);
      expect(screen.getByLabelText('Earlier Plan Year')).toBeInTheDocument();
      view.unmount();
      await renderCard(years);
      expect(listed()).toHaveLength(3);
      const hide = screen.getByRole('button', { name: 'Hide Other Years' });
      expect(hide).toHaveAttribute('aria-expanded', 'true');
      await act(async () => fireEvent.click(hide));
      expect(listed()).toEqual(['Plan year 2026']);
    });

    it('lists every year in the order given, with a bar, used and left on each, and opens the current one only', async () => {
      const used = limitSummaryFixture({ room: 17000, used: 4000, knownUsed: 4000, remaining: 13000 });
      await renderCard([summaryFixture(), earlier(2025, { limits: [used] }), earlier(2024)]);
      await showOthers();
      expect(screen.getAllByRole('button', { name: /^Plan year/ }).map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([
        ['Plan year 2026', 'true'],
        ['Plan year 2025', 'false'],
        ['Plan year 2024', 'false'],
      ]);
      expect(screen.getAllByRole('progressbar')).toHaveLength(3);
      const folded = rowOf(2025);
      expect(folded.getByRole('progressbar', { name: 'RRSP deduction limit, plan year 2025' })).toHaveAttribute('aria-valuenow', '4000');
      expect(folded.getByText(/4,000\.00 used of .*17,000\.00/)).toBeInTheDocument();
      expect(folded.getByText(/13,000\.00 left/)).toBeInTheDocument();
      // The details are the open year's alone.
      expect(screen.getAllByTestId('kind-row')).toHaveLength(1);
      expect(folded.queryByTestId('kind-row')).not.toBeInTheDocument();
      expect(folded.queryByText(/2025 to .*2026/)).not.toBeInTheDocument();
    });

    it('opens and folds a year, and shows it the same way after leaving the page and coming back', async () => {
      const years = [summaryFixture(), earlier(2025)];
      const view = await renderCard(years);
      await showOthers();
      await toggle(2025);
      await toggle(2026);
      expect(rowOf(2025).getByTestId('kind-row')).toBeInTheDocument();
      expect(rowOf(2025).getByText(/2025 to .*2026/)).toBeInTheDocument();
      view.unmount();
      await renderCard(years);
      expect(screen.getByRole('button', { name: 'Plan year 2025' })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: 'Plan year 2026' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('says a folded year has no figure, with what was used, and leaves entering one to the open year', async () => {
      const none = limitSummaryFixture({ amount: null, room: null, remaining: null });
      await renderCard([summaryFixture(), earlier(2025, { limits: [none] })]);
      await showOthers();
      const folded = rowOf(2025);
      expect(folded.getByText('Not entered')).toBeInTheDocument();
      expect(folded.getByText(/9,900\.00.* used/)).toBeInTheDocument();
      expect(folded.queryByRole('button', { name: /^Enter/ })).not.toBeInTheDocument();
      await toggle(2025);
      expect(rowOf(2025).getByRole('button', { name: 'Enter the 2025 figure for RRSP deduction limit' })).toBeInTheDocument();
    });

    it('marks only the years with a warning, and says to expand a folded one', async () => {
      const clean = { unmatchedTransfersIn: { count: 0, total: 0, knownTotal: 0, missingCurrencies: [] } };
      await renderCard([summaryFixture(clean), earlier(2025), earlier(2024, clean)]);
      await showOthers();
      const folded = 'The 2025 plan year has a warning. Expand it to see the details.';
      const mark = rowOf(2025).getByRole('button', { name: folded });
      expect(screen.getAllByRole('button', { name: /has a warning/ })).toEqual([mark]);
      // It opens the tooltip, not the year.
      await act(async () => fireEvent.click(mark));
      expect(screen.getByRole('tooltip')).toHaveTextContent(folded);
      expect(screen.getByRole('button', { name: 'Plan year 2025' })).toHaveAttribute('aria-expanded', 'false');
      await toggle(2025);
      expect(
        rowOf(2025).getByRole('button', { name: 'The 2025 plan year has a warning. The details are below.' }),
      ).toBeInTheDocument();
    });

    it('marks a partial figure on a folded year', async () => {
      const partial = limitSummaryFixture({ used: null, knownUsed: 3000, remaining: null, missingCurrencies: ['USD'] });
      await renderCard([summaryFixture(), earlier(2025, { limits: [partial] })]);
      await showOthers();
      expect(rowOf(2025).getByText('partial')).toBeInTheDocument();
    });

    it("shows a folded year's kind totals for a plan with no limits", async () => {
      await renderCard([summaryFixture(), earlier(2025, { limits: [] })]);
      await showOthers();
      expect(rowOf(2025).getByText('RRSP contribution')).toBeInTheDocument();
      expect(rowOf(2025).getByText(/9,900\.00/)).toBeInTheDocument();
    });

    it('marks Show Other Years while a hidden year has a warning, and not once the years are shown', async () => {
      const clean = { unmatchedTransfersIn: { count: 0, total: 0, knownTotal: 0, missingCurrencies: [] } };
      const name = 'Another plan year has a warning. Show the other years to see which one.';
      const view = await renderCard([summaryFixture(clean), earlier(2025)]);
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
      await showOthers();
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      view.unmount();
      // The current year's own warning is on its heading, not here.
      useRetirementPlanYearsStore.setState({ choices: {}, othersShown: {} });
      await renderCard([summaryFixture(), earlier(2025, clean)]);
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    });

    it('shows and hides the other years from the chevron beside Delete', async () => {
      await renderCard([summaryFixture(), earlier(2025)]);
      const expand = screen.getByRole('button', { name: "Show the other years of Ken's RRSP" });
      expect(expand).toHaveAttribute('aria-expanded', 'false');
      await act(async () => fireEvent.click(expand));
      expect(listed()).toEqual(['Plan year 2026', 'Plan year 2025']);
      expect(screen.getByRole('button', { name: 'Hide Other Years' })).toBeInTheDocument();
      await act(async () => fireEvent.click(screen.getByRole('button', { name: "Hide the other years of Ken's RRSP" })));
      expect(listed()).toEqual(['Plan year 2026']);
    });

    it("enters next year's figures from the current year, until next year has its own row on screen", async () => {
      mockPutYear.mockResolvedValue(planFixture());
      await renderCard([earlier(2027), summaryFixture()]);
      const nextYear = { name: 'Enter figures for 2027' };
      await act(async () => fireEvent.click(rowOf(2026).getByRole('button', nextYear)));
      expect(screen.getByRole('dialog')).toHaveTextContent("Ken's RRSP, plan year 2027");
      await typeFigure('19000');
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2027, { limits: [{ limitId: 'lim-1', amount: 19000 }] });
      await showOthers();
      expect(screen.queryByRole('button', nextYear)).not.toBeInTheDocument();
      await toggle(2027);
      expect(rowOf(2027).getByRole('button', nextYear)).toBeInTheDocument();
    });

    it('enters the figures of a year before the first one listed', async () => {
      mockPutYear.mockResolvedValue(planFixture());
      await renderCard([summaryFixture(), earlier(2025)]);
      await showOthers();
      const select = screen.getByLabelText('Earlier Plan Year');
      const options = within(select).getAllByRole('option').map((option) => option.textContent);
      expect(options.slice(0, 2)).toEqual(['2024', '2023']);
      expect(options).not.toContain('2027');
      expect(options).not.toContain('2026');
      fireEvent.change(select, { target: { value: '2023' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2023' }));
      });
      expect(screen.getByRole('dialog')).toHaveTextContent("Ken's RRSP, plan year 2023");
      await typeFigure('6000');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2023, { limits: [{ limitId: 'lim-1', amount: 6000 }] });
    });
  });
});
