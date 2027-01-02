import { beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { getSelectByLabel } from '@/test/icon-select';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { WHAT_IF_PLAN_KEY, type WhatIfChange } from '@/lib/what-if/plan';
import { readWhatIfPlan, writeWhatIfPlan } from '@/lib/what-if/plan-storage';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { useAuthStore } from '@/store/authStore';
import { account, chequing, ids, madeUp, pay, payments, permanent, rent, savings, schedule } from '@/test/what-if/fixtures';
import type { DelegateSectionGrants } from '@/lib/delegation';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { CashFlowForecastChart } from '../CashFlowForecastChart';
import type { WhatIfEditorRequest } from './WhatIfPlanner';

// The forecast and the simulation run for real: these tests are about what the
// person sees of them. Only the drawing library is stood in for.
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  AreaChart: ({ children }: any) => <div data-testid="area-chart">{children}</div>,
  ComposedChart: ({ children, data }: any) => (
    <div data-testid="composed-chart" data-points={JSON.stringify(data)}>{children}</div>
  ),
  LineChart: ({ children }: any) => <div data-testid="line-chart">{children}</div>,
  Area: ({ dataKey }: any) => <div data-testid="area" data-key={dataKey} />,
  Line: ({ dataKey, dot }: any) => (
    <svg data-testid="line" data-key={dataKey}>
      {typeof dot === 'function' && Array.from({ length: 12 }, (_, index) => dot({ cx: 50, cy: 60, index }))}
    </svg>
  ),
  XAxis: ({ tickFormatter }: any) => <div>{tickFormatter('2031-01-05')}</div>,
  YAxis: ({ tickFormatter }: any) => <div>{tickFormatter(2000)}</div>,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2031-01-01' }));
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({ convertToDefault: () => null, defaultCurrency: 'USD' }),
}));
const { applyWhatIf } = vi.hoisted(() => ({ applyWhatIf: vi.fn() }));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { applyWhatIf, getLoanOccurrences: vi.fn() },
}));

const owner = { userId: 'u-1', actingAsUserId: null as string | null };
const onRefresh = vi.fn();
const showEditor = vi.fn();
const onOpenEditor = vi.fn<(request: WhatIfEditorRequest) => Promise<(() => void) | null>>();

function renderChart(schedules: ScheduledTransaction[] = [rent, pay], withPlanner = true, accounts = [chequing, savings]) {
  return render(
    <CashFlowForecastChart
      scheduledTransactions={schedules}
      accounts={accounts}
      isLoading={false}
      whatIfActions={withPlanner ? { categories: [], onRefresh, onOpenEditor } : undefined}
    />,
  );
}

const bar = () => screen.getByRole('button', { name: /What If\?/ });
const click = (name: string | RegExp, index = 0) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[index]);
  });
/** Answer the question a removal asks first. */
const confirm = (name: string) =>
  act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  });
const type = (label: string | RegExp, value: string) =>
  act(async () => {
    const field = screen.getByLabelText(label);
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
const choose = (label: string | RegExp, value: string) =>
  act(async () => {
    fireEvent.change(getSelectByLabel(label), { target: { value } });
  });

/** The scenario's balance at the end of each day, or `null` without an overlay. */
function scenarioOn(...days: string[]): number[] | null {
  const chart = screen.queryByTestId('what-if-forecast');
  if (!chart) return null;
  const points = JSON.parse(within(chart).getByTestId('composed-chart').dataset.points ?? '[]') as {
    date: string;
    scenario: number;
  }[];
  return days.map((day) => points.filter((p) => p.date <= day).at(-1)?.scenario as number);
}
const openWith = async (changes: WhatIfChange[], schedules?: ScheduledTransaction[]) => {
  writeWhatIfPlan(owner, changes);
  renderChart(schedules);
  await act(async () => {
    fireEvent.click(bar());
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  clearCurrencyDecimals();
  localStorage.clear();
  localStorage.setItem('cashFlowForecast.period', '90days');
  localStorage.setItem('cashFlowForecast.accountIds', JSON.stringify([ids.chequing]));
  applyWhatIf.mockResolvedValue({ changed: [], created: [] });
  onOpenEditor.mockResolvedValue(showEditor);
  useAuthStore.setState({ user: { id: 'u-1' } as never, actingAsUserId: null, delegateSections: null });
});

describe('the What If planner', () => {
  it('is only under a chart whose page can act on it', () => {
    renderChart(undefined, false);
    expect(screen.queryByRole('button', { name: /What If\?/ })).toBeNull();
  });

  it('starts closed over a remembered plan, and the chart is its own until it opens', async () => {
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    expect(scenarioOn('2031-01-05')).toEqual([-150]);
    expect(screen.queryByTestId('area-chart')).toBeNull();

    // Shrunk back to the bar, the chart is what it was; the plan is kept.
    await click(/What If\?/);
    expect(bar()).toHaveAttribute('aria-expanded', 'false');
    expect(bar()).toHaveTextContent('1 change');
    expect(screen.queryByTestId('what-if-forecast')).toBeNull();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
    expect(readWhatIfPlan(owner)).toHaveLength(1);
  });

  it('links each loan and mortgage that still owes to its simulator, outside the bar button', () => {
    const loan = (id: string, name: string, fields: Partial<Account> = {}) =>
      account(id, { name, accountType: 'LOAN', currentBalance: -5000, ...fields });
    renderChart(undefined, true, [
      chequing,
      loan('m-1', 'Home Mortgage', { accountType: 'MORTGAGE' }),
      loan('l-1', 'Car Loan'),
      loan('l-2', 'Paid Off', { currentBalance: 0 }),
      loan('l-3', 'Overpaid', { currentBalance: 20 }),
      loan('l-4', 'Closed Loan', { isClosed: true }),
      loan('l-5', 'Shared Loan', { isJoint: true }),
      loan('c-1', 'Credit Line', { accountType: 'LINE_OF_CREDIT' }),
    ]);
    // Offered while the planner is still closed.
    expect(bar()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(/The Overpayment Simulator on its account page/)).toBeInTheDocument();
    const links = within(screen.getByRole('list', { name: 'Your loans and mortgages' })).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Car Loan', '/accounts/l-1'],
      ['Home Mortgage', '/accounts/m-1'],
    ]);
    expect(within(bar()).queryByRole('link')).toBeNull();
  });

  it('offers a person acting for the owner the simulator only with the Reports grant its page needs', () => {
    const accounts = [chequing, account('l-1', { name: 'Car Loan', accountType: 'LOAN', currentBalance: -5000 })];
    const sections = { bills: true, reports: false } as DelegateSectionGrants;
    useAuthStore.setState({ actingAsUserId: 'owner-1', delegateSections: sections });
    renderChart(undefined, true, accounts);
    expect(screen.queryByRole('link', { name: 'Car Loan' })).toBeNull();
    act(() => useAuthStore.setState({ delegateSections: { ...sections, reports: true } }));
    expect(screen.getByRole('link', { name: 'Car Loan' })).toBeInTheDocument();
  });

  it('does not mention the simulator without a loan to use it on', () => {
    renderChart();
    expect(screen.queryByText(/Overpayment Simulator/)).toBeNull();
  });

  it('draws no line over a filter that matches no account, and still warns of the accounts it empties', async () => {
    localStorage.setItem('cashFlowForecast.accountIds', JSON.stringify({ accountIds: [], accountTypes: ['LOAN'] }));
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    expect(scenarioOn('2031-01-05')).toBeNull();
    expect(screen.getByText('No account matches')).toBeInTheDocument();
    const problems = screen.getByRole('list', { name: 'Problems with this plan' });
    expect(problems).toHaveTextContent('The forecast itself cannot be shown');
    expect(problems).toHaveTextContent('Chequing goes below zero');
  });

  it('draws a change of one payment as it is typed, then keeps it', async () => {
    renderChart();
    await click(/What If\?/);
    expect(scenarioOn('2031-01-05')).toBeNull();
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    expect(screen.getByLabelText('New Amount')).toHaveValue('800.00');
    await type('New Amount', '1150');
    expect(scenarioOn('2031-01-05', '2031-02-05')).toEqual([-150, -50]);
    // Previewed, and not in the plan before it is added.
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();

    await click('Add to Plan');
    const list = screen.getByRole('list', { name: 'Changes in this plan' });
    expect(list).toHaveTextContent('Rent');
    expect(list).toHaveTextContent('$1,150.00 instead of $800.00');
    expect(readWhatIfPlan(owner)).toMatchObject([{ kind: 'occurrences', slots: ['2031-01-05'], amount: -1150 }]);
    expect(screen.getByRole('list', { name: 'Problems with this plan' })).toHaveTextContent('Chequing goes below zero');
  });

  it('drops the preview with Cancel', async () => {
    renderChart();
    await click(/What If\?/);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Skip this payment'));
    });
    expect(scenarioOn('2031-01-05')).toEqual([1000]);
    await click('Cancel');
    expect(scenarioOn('2031-01-05')).toBeNull();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
  });

  it('changes several payments, and a bill for good', async () => {
    renderChart();
    await click(/What If\?/);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    await click('Several Payments');
    await type('For How Many', '2');
    await type('New Amount', '700');
    await click('Add to Plan');
    expect(scenarioOn('2031-01-05', '2031-02-05', '2031-03-05')).toEqual([300, 500, 600]);

    await click('Change a Bill');
    await choose('Bill or Deposit', ids.pay);
    await click('From Then On');
    await choose('Starting With', '2031-02-20');
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Stop from this payment on'));
    });
    await click('Add to Plan');
    expect(scenarioOn('2031-03-20')).toEqual([-300]);
    expect(readWhatIfPlan(owner)).toMatchObject([{ slots: ['2031-01-05', '2031-02-05'] }, { kind: 'schedule', stop: true }]);
  });

  it('asks how many payments to skip, and nothing else about them', async () => {
    renderChart();
    await click(/What If\?/);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    await click('Several Payments');
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Skip these payments'));
    });
    expect(screen.queryByLabelText('New Amount')).toBeNull();
    expect(screen.queryByLabelText(/Days Later/)).toBeNull();
    await type('For How Many', '2');
    await click('Add to Plan');
    expect(readWhatIfPlan(owner)).toMatchObject([{ slots: ['2031-01-05', '2031-02-05'], skip: true }]);
  });

  it('adds something that does not exist', async () => {
    renderChart();
    await click(/What If\?/);
    await click('Add Something New');
    await click('Add to Plan');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');
    await type('Name', 'Roof');
    await type('Amount', '500');
    await choose('Account', ids.chequing);
    await choose('Frequency', 'ONCE');
    await click('Add to Plan');
    expect(scenarioOn('2031-01-02', '2031-01-05')).toEqual([500, -300]);
    expect(screen.getByRole('list', { name: 'Changes in this plan' })).toHaveTextContent(
      'New bill of $500.00 from Chequing',
    );
  });

  it('offers no account a schedule cannot be on', async () => {
    renderChart([rent], true, [
      chequing, savings, account('joint', { isJoint: true } as never), account('managed', { managedPurpose: 'shared' } as never),
    ]);
    await click(/What If\?/);
    await click('Add Something New');
    const offered = Array.from(getSelectByLabel('Account').options, (o) => o.textContent).join('|');
    expect(offered).toContain('Chequing');
    expect(offered).not.toMatch(/joint|managed/);
  });

  it('asks whether a reminder of 0 is a bill or a deposit', async () => {
    renderChart([schedule(ids.rent, { amount: 0 })]);
    await click(/What If\?/);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    await type('New Amount', '100');
    expect(scenarioOn('2031-01-05')).toEqual([900]);
    await click('Deposit');
    expect(scenarioOn('2031-01-05')).toEqual([1100]);
    await choose('Bill or Deposit', '');
    expect(screen.queryByRole('group', { name: 'Money In or Out' })).toBeNull();
  });

  it('starts a change of one payment from what the plan makes of its bill', async () => {
    await openWith([permanent('2031-01-05', { amount: -900 })]);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    expect(screen.getByLabelText('New Amount')).toHaveValue('900.00');
    await type('New Amount', '800');
    expect(scenarioOn('2031-01-05', '2031-02-05')).toEqual([200, 200]);
    await click('Add to Plan');
    expect(readWhatIfPlan(owner)).toHaveLength(2);
  });

  it('asks for a difference before it adds one', async () => {
    renderChart();
    await click(/What If\?/);
    await click('Change a Bill');
    await click('Add to Plan');
    expect(screen.getByRole('alert')).toHaveTextContent('Select a bill or deposit.');
    await choose('Bill or Deposit', ids.rent);
    await click('Add to Plan');
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing is different yet.');
  });

  it("starts a change for good from the bill's own amount, and says when payments differ", async () => {
    renderChart([schedule(ids.rent, { futureOverrides: [{ ...payEdit('2031-01-05'), overrideDate: '2031-01-10' }] })]);
    await click(/What If\?/);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    expect(screen.getByLabelText('New Amount')).toHaveValue('10.00');
    await click('Several Payments');
    expect(screen.getByLabelText('New Amount')).toHaveValue('');
    expect(screen.getByLabelText('New Amount')).toHaveAttribute('placeholder', 'Amounts differ');
    await click('From Then On');
    expect(screen.getByLabelText('New Amount')).toHaveValue('800.00');
    await type('New Amount', '900');
    await click('Add to Plan');
    const list = screen.getByRole('list', { name: 'Changes in this plan' });
    expect(list).toHaveTextContent('$900.00 instead of $800.00');
    // The day the payment falls on, as the form names it.
    expect(list).toHaveTextContent(/From .*10.* on/);
  });

  it('names the change that is in the way', async () => {
    await openWith([payments(['2031-01-05', '2031-02-05'], { amount: -900 })]);
    await click('Change a Bill');
    await choose('Bill or Deposit', ids.rent);
    await type('New Amount', '700');
    await click('Add to Plan');
    expect(screen.getByRole('alert')).toHaveTextContent(/already has a change for this: 2 payments, .+\. Edit that one instead\./);
  });

  it('keeps an amount to the places of the account it is put on', async () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 8 }]);
    renderChart([rent], true, [chequing, account(ids.savings, { name: 'Coins', currencyCode: 'BTC' })]);
    await click(/What If\?/);
    await click('Add Something New');
    await type('Name', 'Trip');
    await choose('Account', ids.savings);
    await type('Amount', '1.23456789');
    await choose('Account', ids.chequing);
    await click('Add to Plan');
    expect(readWhatIfPlan(owner)).toMatchObject([{ accountId: ids.chequing, amount: -1.23 }]);
  });

  it('switches a change off, edits it and removes it', async () => {
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: /Include Rent/ }));
    });
    expect(scenarioOn('2031-01-05')).toBeNull();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();

    await click(/Edit Rent/);
    expect(screen.getByLabelText('New Amount')).toHaveValue('1,150.00');
    await type('New Amount', '900');
    await click('Save Change');
    // It was switched off, and saving it does not switch it on.
    expect(readWhatIfPlan(owner)).toMatchObject([{ enabled: false, amount: -900 }]);

    await click(/Remove Rent/);
    expect(screen.getByRole('dialog')).toHaveTextContent('Remove this change from the plan: Rent, Payment of');
    await confirm('Cancel');
    expect(readWhatIfPlan(owner)).toHaveLength(1);
    await click(/Remove Rent/);
    await confirm('Remove');
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();
  });

  it('switches off the change being edited', async () => {
    await openWith([payments(['2031-01-05'], { amount: -900 })]);
    await click(/^Edit/);
    await type('New Amount', '1000');
    expect(scenarioOn('2031-01-05')).toEqual([0]);
    await act(async () => fireEvent.click(screen.getByRole('switch')));
    expect(scenarioOn('2031-01-05')).toBeNull();
    await click('Save Change');
    expect(readWhatIfPlan(owner)).toMatchObject([{ enabled: false, amount: -1000 }]);
  });

  it('is on a payment the person can see when those of the change are gone', async () => {
    await openWith([payments(['2030-12-05'], { amount: -900 })]);
    await click(/^Edit/);
    expect(getSelectByLabel('Payment')).toHaveValue('2031-01-05');
    await click('Save Change');
    expect(readWhatIfPlan(owner)).toMatchObject([{ slots: ['2031-01-05'], amount: -900 }]);
  });

  it('takes over what another tab makes of the plan', async () => {
    const mine = payments(['2031-01-05'], { amount: -900 });
    await openWith([mine]);
    const theirs = [mine, madeUp()];
    writeWhatIfPlan(owner, theirs);
    await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: WHAT_IF_PLAN_KEY })));
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getAllByRole('switch')[0]));
    expect(readWhatIfPlan(owner)).toEqual([{ ...mine, enabled: false }, madeUp()]);
  });

  it('clears the plan once asked and answered', async () => {
    await openWith([payments(['2031-01-05'], { skip: true }), madeUp()]);
    await click('Clear Plan');
    expect(screen.getByRole('dialog')).toHaveTextContent('Remove all 2 changes from the plan?');
    expect(readWhatIfPlan(owner)).toHaveLength(2);
    await confirm('Clear Plan');
    expect(readWhatIfPlan(owner)).toEqual([]);
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
  });

  it('keeps naming an account whose forecast is not known while the plan is drawn', async () => {
    const unknown = schedule(ids.pay, {
      name: 'Hydro', accountId: ids.savings, amount: -50, amountIsEstimated: true, amountEstimate: null,
    });
    await openWith([permanent('2031-01-05', { amount: -100 })], [rent, unknown]);
    expect(scenarioOn('2031-01-05')).toEqual([900]);
    expect(within(screen.getByRole('list', { name: 'Problems with this plan' })).getByRole('listitem')).toHaveTextContent(
      'Savings',
    );
    expect(screen.queryByText('No account goes below zero with these changes.')).toBeNull();
  });

  it('waits for the loans of the chart before it says anything about them', async () => {
    const loan = account(ids.savings, { name: 'Car loan', accountType: 'LOAN', currentBalance: -5000 });
    const loanBill = schedule(ids.rent, {
      isSplit: true,
      splits: [
        { id: 's1', transferAccountId: ids.savings, transferAccount: loan, categoryId: null, amount: -700 },
        { id: 's2', transferAccountId: null, categoryId: 'interest', amount: -100 },
      ] as never,
    });
    let refuse: (error: Error) => void = () => undefined;
    vi.mocked(scheduledTransactionsApi.getLoanOccurrences).mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    localStorage.setItem('cashFlowForecast.accountIds', JSON.stringify([ids.savings]));
    writeWhatIfPlan(owner, [{ ...payments(['2031-01-20'], { skip: true }), scheduleId: ids.pay }]);
    renderChart([loanBill, pay], true, [chequing, loan]);
    await click(/What If\?/);
    expect(scheduledTransactionsApi.getLoanOccurrences).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/The forecast itself cannot be shown/)).toBeNull();
    await act(async () => refuse(new Error('down')));
    expect(screen.getByText(/The forecast itself cannot be shown/)).toBeInTheDocument();
  });

  it('closes with the chart, and brings a hidden chart back', async () => {
    await openWith([payments(['2031-01-05'], { skip: true })]);
    await click('Hide chart');
    expect(bar()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('what-if-forecast')).toBeNull();
    const pressed = bar();
    pressed.focus();
    await click(/What If\?/);
    expect(scenarioOn('2031-01-05')).toEqual([1000]);
    expect(document.activeElement).toBe(pressed);
    expect(bar()).toBe(pressed);
  });

  it('says what a stale change is about', async () => {
    await openWith([payments(['2031-01-05'], { skip: true })], [pay]);
    expect(screen.getByRole('list', { name: 'Changes in this plan' })).toHaveTextContent('This bill no longer exists.');
  });

  it('counts a made-up item that has been stored once', async () => {
    await openWith([madeUp()], [rent, pay, schedule(ids.madeUp, { name: 'Roof', amount: -500, frequency: 'ONCE' })]);
    expect(bar()).not.toHaveTextContent('1 change');
    expect(scenarioOn('2031-01-05')).toBeNull();
    // For good: once it is posted its schedule is gone, and the item must not be back.
    expect(readWhatIfPlan(owner)).toEqual([]);
  });
});

describe('Review and Apply', () => {
  const dialog = () => screen.getByRole('dialog', { name: 'Review and Apply' });

  it('stores the ticked changes and keeps the rest of the plan', async () => {
    await openWith([payments(['2031-01-05'], { amount: -1150 }), permanent('2031-02-05', { amount: -900 })]);
    await click('Review and Apply');
    await act(async () => {
      fireEvent.click(within(dialog()).getAllByRole('checkbox')[1]);
    });
    await click('Apply 1 Change');
    expect(applyWhatIf).toHaveBeenCalledTimes(1);
    expect(applyWhatIf.mock.calls[0][0]).toMatchObject({
      seen: [{ id: ids.rent, nextDueDate: '2031-01-05' }],
      occurrenceChanges: [{ slots: ['2031-01-05'], amount: -1150 }],
      scheduleChanges: [],
    });
    expect(toast.success).toHaveBeenCalledWith('1 change applied');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(readWhatIfPlan(owner)).toMatchObject([{ id: ids.permanent }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([['one has changed since', 409], ['something it names is gone', 404]])('keeps the plan and reads the schedules again when %s', async (_name, status) => {
    applyWhatIf.mockRejectedValue({ isAxiosError: true, response: { status, data: { message: 'Changed' } } });
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    await click('Review and Apply');
    await click('Apply 1 Change');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(readWhatIfPlan(owner)).toHaveLength(1);
  });

  it.each([
    ['no answer', new Error('Network Error')],
    ['a proxy that gave up', { isAxiosError: true, response: { status: 504, data: {} } }],
  ])('says the result is not known after %s, and reads the schedules again', async (_name, error) => {
    applyWhatIf.mockRejectedValue(error);
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    await click('Review and Apply');
    await click('Apply 1 Change');
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/may or may not have been saved/));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(readWhatIfPlan(owner)).toHaveLength(1);
  });

  it('stays open when the plan is refused, and reads what it is judged by again', async () => {
    applyWhatIf.mockRejectedValue({ isAxiosError: true, response: { status: 400, data: {} } });
    await openWith([payments(['2031-01-05'], { amount: -1150 })]);
    await click('Review and Apply');
    await click('Apply 1 Change');
    expect(toast.error).toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeInTheDocument();
  });

  it('opens the payment itself for an amount of a split, one payment at a time', async () => {
    const split = schedule(ids.rent, {
      isSplit: true,
      splits: [{ id: 's1', transferAccountId: null, categoryId: 'c', amount: -800 }] as never,
    });
    await openWith([payments(['2031-01-05', '2031-02-05'], { amount: -900, shiftDays: 2 })], [split, pay]);
    await click('Review and Apply');
    expect(within(dialog()).queryByRole('checkbox')).toBeNull();
    expect(within(dialog()).getByRole('button', { name: 'Apply' })).toBeDisabled();
    await click('Open Payment');
    const request = onOpenEditor.mock.calls[0][0];
    expect(request).toMatchObject({
      schedule: split, editor: 'payment', slot: '2031-01-05', amount: -900, date: '2031-01-07', frequency: null,
    });
    expect(showEditor).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => request.onSaved());
    expect(readWhatIfPlan(owner)).toMatchObject([{ slots: ['2031-02-05'] }]);
  });

  it('holds the review until the payment can be opened, and stays when it cannot', async () => {
    const split = schedule(ids.rent, {
      isSplit: true,
      splits: [{ id: 's1', transferAccountId: null, categoryId: 'c', amount: -800 }] as never,
    });
    let settle: (show: (() => void) | null) => void = () => undefined;
    onOpenEditor.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    await openWith(
      [payments(['2031-01-05'], { amount: -900 }), { ...payments(['2031-01-20'], { skip: true }), id: ids.madeUp, scheduleId: ids.pay }],
      [split, pay],
    );
    await click('Review and Apply');
    await click('Open Payment');
    for (const name of [/Open Payment|Loading/, 'Cancel', 'Apply 1 Change']) {
      expect(within(dialog()).getByRole('button', { name })).toBeDisabled();
    }
    await act(async () => settle(null));
    expect(within(dialog()).getByRole('button', { name: 'Open Payment' })).toBeEnabled();
    expect(showEditor).not.toHaveBeenCalled();
  });

  it('does not say a payment was stored that only an unticked change would make', async () => {
    await openWith([permanent('2031-01-05', { frequency: 'WEEKLY' }), payments(['2031-01-12'], { skip: true })]);
    await click('Review and Apply');
    expect(within(dialog()).getByRole('button', { name: 'Apply 2 Changes' })).toBeEnabled();
    await act(async () => fireEvent.click(within(dialog()).getAllByRole('checkbox')[0]));
    expect(dialog()).toHaveTextContent('only on the schedule once another change in this plan is applied');
    expect(within(dialog()).getAllByRole('checkbox')).toHaveLength(1);
    expect(within(dialog()).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('stores nothing on a day gone by, and says what to do about it', async () => {
    await openWith([madeUp({ date: '2030-12-20' }), payments(['2031-01-05'], { amount: -900 })]);
    await click('Review and Apply');
    expect(dialog()).toHaveTextContent('Its new date has passed. Edit the change to pick today or a later date.');
    await click('Apply 1 Change');
    expect(applyWhatIf.mock.calls[0][0]).toMatchObject({ newSchedules: [], occurrenceChanges: [{ amount: -900 }] });
  });

  it('says what storing a change does beside it, and what cannot be stored yet', async () => {
    const edited = schedule(ids.rent, { futureOverrides: [{ ...payEdit('2031-02-05') }] });
    await openWith(
      [
        payments(['2031-03-05'], { skip: true }),
        permanent('2031-01-05', { amount: -900 }),
        { ...permanent('2031-02-20', { frequency: 'WEEKLY' }), id: ids.madeUp, scheduleId: ids.pay, scheduleName: 'Pay' },
      ],
      [edited, pay],
    );
    await click('Review and Apply');
    expect(dialog()).toHaveTextContent('1 payment is behind another one');
    expect(dialog()).not.toHaveTextContent('before it');
    expect(dialog()).toHaveTextContent('1 payment you edited keeps its own amount.');
    expect(dialog()).toHaveTextContent('A new date or frequency can only be saved from the next payment on.');
    expect(within(dialog()).getByRole('button', { name: 'Apply 2 Changes' })).toBeEnabled();
  });

  it('says that the payments before a later amount are saved as edited', async () => {
    await openWith([permanent('2031-03-05', { amount: -900 })]);
    await click('Review and Apply');
    expect(dialog()).toHaveTextContent('2 payments before it keep the amount they have now, and are saved as edited payments.');
  });

  it('is not offered to a person acting for somebody else', async () => {
    useAuthStore.setState({ actingAsUserId: 'u-9' });
    writeWhatIfPlan({ userId: 'u-1', actingAsUserId: 'u-9' }, [payments(['2031-01-05'], { skip: true })]);
    renderChart();
    await click(/What If\?/);
    expect(scenarioOn('2031-01-05')).toEqual([1000]);
    expect(screen.queryByRole('button', { name: 'Review and Apply' })).toBeNull();
    expect(screen.getByText(/Only the owner of these bills can apply a plan/)).toBeInTheDocument();
  });
});

function payEdit(slot: string) {
  return { id: 'o-1', originalDate: slot, overrideDate: slot, amount: -10, isSplit: null, splits: null, updatedAt: '' } as never as
    NonNullable<ScheduledTransaction['futureOverrides']>[number];
}
