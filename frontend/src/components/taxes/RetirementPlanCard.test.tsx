import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within, waitFor } from '@/test/render';
import {
  limitSummaryFixture,
  planFixture,
  summaryFixture,
  taxFormsFixture,
} from '@/test/retirement-plan-fixtures';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { RetirementPlanCard } from './RetirementPlanCard';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
let mockToday = '2026-06-01';
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => mockToday }));

const mockSummaries = vi.fn();
const mockPutYear = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: {
    summaries: (...args: unknown[]) => mockSummaries(...args),
    putYear: (...args: unknown[]) => mockPutYear(...args),
  },
}));

const onEdit = vi.fn();
const onDelete = vi.fn();
const onPlanChange = vi.fn();
const noBrokerages: ReadonlySet<string> = new Set();

/** Types a figure into the open year form: a save sends only what was changed. */
async function typeFigure(value: string) {
  const amount = screen.getByLabelText('RRSP deduction limit (CAD)');
  await act(async () => {
    fireEvent.change(amount, { target: { value } });
    fireEvent.blur(amount);
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderCard(
  summary: RetirementPlanSummary = summaryFixture(),
  plan = planFixture(),
  refreshVersion = 1,
) {
  const view = await act(async () =>
    render(
      <RetirementPlanCard
        plan={plan}
        initialSummary={summary}
        taxForms={taxFormsFixture()}
        brokerageIds={noBrokerages}
        refreshVersion={refreshVersion}
        onEdit={onEdit}
        onDelete={onDelete}
        onPlanChange={onPlanChange}
      />,
    ),
  );
  return view;
}

describe('RetirementPlanCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToday = '2026-06-01';
    mockSummaries.mockResolvedValue([summaryFixture({ taxYear: 2025 })]);
  });

  describe('the figures of the plan year', () => {
    it('shows the name, holder, plan year, window and the limit bar of the specification example', async () => {
      await renderCard();
      expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
      expect(screen.getByText('Holder: Ken')).toBeInTheDocument();
      expect(screen.getByText('Plan year 2026')).toBeInTheDocument();
      expect(screen.getByText(/2026 to .*2027/)).toBeInTheDocument();
      const bar = screen.getByRole('progressbar', { name: 'RRSP deduction limit' });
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
      mockSummaries.mockResolvedValue([summaryFixture()]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter the 2024 figure for RRSP deduction limit' }));
      });
      expect(screen.getByRole('dialog')).toHaveTextContent("Ken's RRSP, plan year 2024");
      await typeFigure('6500');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(mockPutYear).toHaveBeenCalledWith('plan-1', 2024, expect.anything());
      expect(mockSummaries).toHaveBeenCalledWith(2026);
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

    it('saves the year at the year showing, then refreshes the card from the server', async () => {
      mockPutYear.mockResolvedValue(planFixture({ name: 'Saved plan' }));
      mockSummaries.mockResolvedValue([
        summaryFixture({ limits: [limitSummaryFixture({ used: 10000, knownUsed: 10000, remaining: 8400 })] }),
      ]);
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
      expect(onPlanChange).toHaveBeenCalledWith(expect.objectContaining({ name: 'Saved plan' }));
      await waitFor(() => expect(mockSummaries).toHaveBeenCalledWith(2026));
      expect(await screen.findByText(/8,400\.00 left/)).toBeInTheDocument();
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
      expect(onPlanChange).not.toHaveBeenCalled();
    });

    it('asks before closing a year form with a typed figure, and its Save saves', async () => {
      mockPutYear.mockResolvedValue(planFixture());
      mockSummaries.mockResolvedValue([summaryFixture()]);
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

    it('shows what the page loaded again without asking a second time', async () => {
      const view = await renderCard(summaryFixture(), planFixture(), 1);
      const reloaded = summaryFixture({ kinds: [{ ...summaryFixture().kinds[0], name: 'Added kind' }] });
      await act(async () => {
        view.rerender(
          <RetirementPlanCard
            plan={planFixture()}
            initialSummary={reloaded}
            taxForms={taxFormsFixture()}
            brokerageIds={noBrokerages}
            refreshVersion={2}
            onEdit={onEdit}
            onDelete={onDelete}
            onPlanChange={onPlanChange}
          />,
        );
      });
      expect(screen.getByText('Added kind')).toBeInTheDocument();
      expect(mockSummaries).not.toHaveBeenCalled();
    });

    it('never shows the figures from before a save again after stepping away and back', async () => {
      mockPutYear.mockResolvedValue(planFixture());
      const saved = summaryFixture({ kinds: [{ ...summaryFixture().kinds[0], name: 'After the save' }] });
      mockSummaries.mockResolvedValueOnce([saved]).mockResolvedValueOnce([summaryFixture({ taxYear: 2025 })]);
      await renderCard(summaryFixture({ kinds: [{ ...summaryFixture().kinds[0], name: 'Before the save' }] }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2026' }));
      });
      await typeFigure('19000');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(await screen.findByText('After the save')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      const back = deferred<RetirementPlanSummary[]>();
      mockSummaries.mockReturnValueOnce(back.promise);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Next plan year of Ken's RRSP" }));
      });
      expect(screen.getByRole('status', { name: 'Loading plan year 2026' })).toBeInTheDocument();
      expect(screen.queryByText('Before the save')).not.toBeInTheDocument();
      await act(async () => back.resolve([saved]));
      expect(screen.getByText('After the save')).toBeInTheDocument();
    });
  });

  describe('the plan year the page loads', () => {
    const withInitial = (taxYear: number, refreshVersion: number) => (
      <RetirementPlanCard
        plan={planFixture()}
        initialSummary={summaryFixture({ taxYear })}
        taxForms={taxFormsFixture()}
        brokerageIds={noBrokerages}
        refreshVersion={refreshVersion}
        onEdit={onEdit}
        onDelete={onDelete}
        onPlanChange={onPlanChange}
      />
    );

    it('follows a new current plan year, which an edited deadline can bring', async () => {
      const view = await renderCard();
      await act(async () => view.rerender(withInitial(2025, 2)));
      expect(screen.getByText('Plan year 2025')).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });

    it('stays at the year the stepper chose', async () => {
      const view = await renderCard();
      mockSummaries.mockResolvedValue([summaryFixture({ taxYear: 2027 })]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Next plan year of Ken's RRSP" }));
      });
      await act(async () => view.rerender(withInitial(2025, 2)));
      expect(screen.getByText('Plan year 2027')).toBeInTheDocument();
      expect(mockSummaries).toHaveBeenLastCalledWith(2027);
    });
  });

  describe('the year stepper', () => {
    it('steps to the previous year, asking for that year and showing its window', async () => {
      mockSummaries.mockResolvedValue([
        summaryFixture({
          taxYear: 2025,
          window: { startDate: '2025-03-02', endDate: '2026-03-02', deadline: '2026-03-02', deadlineIsDefault: false, aligned: false },
        }),
      ]);
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      expect(mockSummaries).toHaveBeenCalledWith(2025);
      expect(await screen.findByText('Plan year 2025')).toBeInTheDocument();
      expect(screen.getByText(/2025 to .*2026/)).toBeInTheDocument();
    });

    it('shows a loading state, not the previous year figures, while a step is in flight', async () => {
      const pending = deferred<RetirementPlanSummary[]>();
      mockSummaries.mockReturnValue(pending.promise);
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Next plan year of Ken's RRSP" }));
      });
      expect(screen.getByText('Plan year 2027')).toBeInTheDocument();
      expect(screen.getByRole('status', { name: 'Loading plan year 2027' })).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      await act(async () => {
        pending.resolve([summaryFixture({ taxYear: 2027 })]);
      });
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });

    it('keeps the answer after a save over an older one for the same year', async () => {
      const before = deferred<RetirementPlanSummary[]>();
      const answer = (name: string) => [
        summaryFixture({ taxYear: 2025, kinds: [{ ...summaryFixture().kinds[0], name }] }),
      ];
      mockSummaries.mockReturnValueOnce(before.promise).mockResolvedValue(answer('After the save'));
      mockPutYear.mockResolvedValue(planFixture());
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2025' }));
      });
      await typeFigure('19000');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      expect(await screen.findByText('After the save')).toBeInTheDocument();
      await act(async () => {
        before.resolve(answer('Before the save'));
      });
      expect(screen.getByText('After the save')).toBeInTheDocument();
      expect(screen.queryByText('Before the save')).not.toBeInTheDocument();
    });

    it('ends on the second of two quick steps when the first answer arrives late', async () => {
      const first = deferred<RetirementPlanSummary[]>();
      const second = deferred<RetirementPlanSummary[]>();
      mockSummaries.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      await renderCard();
      const previous = screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" });
      await act(async () => {
        fireEvent.click(previous);
      });
      await act(async () => {
        fireEvent.click(previous);
      });
      expect(screen.getByText('Plan year 2024')).toBeInTheDocument();
      await act(async () => {
        second.resolve([
          summaryFixture({ taxYear: 2024, kinds: [{ ...summaryFixture().kinds[0], name: 'Second answer' }] }),
        ]);
      });
      await act(async () => {
        first.resolve([
          summaryFixture({ taxYear: 2025, kinds: [{ ...summaryFixture().kinds[0], name: 'First answer' }] }),
        ]);
      });
      expect(screen.getByText('Plan year 2024')).toBeInTheDocument();
      expect(screen.getByText('Second answer')).toBeInTheDocument();
      expect(screen.queryByText('First answer')).not.toBeInTheDocument();
    });

    it('does not show an answer for a year the card has stepped away from, even if the newer one failed', async () => {
      const first = deferred<RetirementPlanSummary[]>();
      mockSummaries.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('boom'));
      await renderCard();
      const previous = screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" });
      await act(async () => {
        fireEvent.click(previous);
      });
      await act(async () => {
        fireEvent.click(previous);
      });
      await act(async () => {
        first.resolve([summaryFixture({ taxYear: 2025 })]);
      });
      expect(await screen.findByRole('alert')).toHaveTextContent('Plan year 2024 could not be loaded');
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    it('says a failed step failed, keeps the year, and retries', async () => {
      mockSummaries.mockRejectedValueOnce(new Error('boom'));
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      expect(await screen.findByRole('alert')).toHaveTextContent('Plan year 2025 could not be loaded');
      expect(screen.getByText('Plan year 2025')).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      });
      expect(mockSummaries).toHaveBeenCalledTimes(2);
      expect(await screen.findByRole('progressbar')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('treats an answer for the wrong plan or year as a failure', async () => {
      mockSummaries.mockResolvedValue([summaryFixture({ planId: 'other-plan', taxYear: 2025 })]);
      await renderCard();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      expect(await screen.findByRole('alert')).toBeInTheDocument();
    });

    it('stops at the tax year bounds', async () => {
      const { unmount } = await renderCard(summaryFixture({ taxYear: 1900 }));
      expect(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" })).toBeDisabled();
      expect(screen.getByRole('button', { name: "Next plan year of Ken's RRSP" })).toBeEnabled();
      unmount();
      await renderCard(summaryFixture({ taxYear: 2100 }));
      expect(screen.getByRole('button', { name: "Next plan year of Ken's RRSP" })).toBeDisabled();
      expect(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" })).toBeEnabled();
    });

    it('steps one card without touching another', async () => {
      const other = planFixture({ id: 'plan-2', name: 'TFSA' });
      await act(async () => {
        render(
          <>
            <RetirementPlanCard plan={planFixture()} initialSummary={summaryFixture()} taxForms={[]} brokerageIds={noBrokerages} refreshVersion={1} onEdit={onEdit} onDelete={onDelete} onPlanChange={onPlanChange} />
            <RetirementPlanCard plan={other} initialSummary={summaryFixture({ planId: 'plan-2', name: 'TFSA', taxYear: 2027 })} taxForms={[]} brokerageIds={noBrokerages} refreshVersion={1} onEdit={onEdit} onDelete={onDelete} onPlanChange={onPlanChange} />
          </>,
        );
      });
      mockSummaries.mockResolvedValue([
        summaryFixture({ taxYear: 2025 }),
        summaryFixture({ planId: 'plan-2', name: 'TFSA', taxYear: 2025 }),
      ]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
      });
      expect(screen.getByText('Plan year 2025')).toBeInTheDocument();
      expect(screen.getByText('Plan year 2027')).toBeInTheDocument();
      expect(mockSummaries).toHaveBeenCalledTimes(1);
    });
  });
});
