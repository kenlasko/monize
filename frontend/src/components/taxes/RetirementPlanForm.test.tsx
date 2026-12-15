import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within, waitFor } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { Payee } from '@/types/payee';
import type { CreateRetirementPlanData, RetirementPlan } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { RetirementPlanForm } from './RetirementPlanForm';

vi.mock('@/lib/zodConfig', () => ({}));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-06-15' }));
const mockGetCurrencies = vi.fn();
vi.mock('@/lib/exchange-rates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/exchange-rates')>()),
  exchangeRatesApi: { getCurrencies: () => mockGetCurrencies() },
}));
// The pickers' own behaviour is their own tests; a native select stands in.
vi.mock('@/components/ui/Combobox', () => ({
  Combobox: ({ 'aria-label': label, options, value, onChange, error, disabled }: any) => (
    <div>
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value, '')}>
        <option value="" />
        {options.map((o: any) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && <span>{error}</span>}
    </div>
  ),
}));
vi.mock('@/components/accounts/shared/AccountSelect', () => ({
  AccountSelect: ({ id, label, options, value, onChange, error }: any) => (
    <div>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={onChange}>
        {options.map((o: any) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      {error && <span>{error}</span>}
    </div>
  ),
}));

const account = (over: Partial<Account>): Account =>
  ({
    accountType: 'SAVINGS',
    accountSubType: null,
    linkedAccountId: null,
    currencyCode: 'CAD',
    isClosed: false,
    isFavourite: false,
    favouriteSortOrder: 0,
    isTaxAdvantaged: true,
    ...over,
  }) as Account;

const accounts = [
  account({
    id: 'brk',
    name: 'RRSP - Brokerage',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'csh',
  }),
  account({
    id: 'csh',
    name: 'RRSP - Cash',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_CASH',
    linkedAccountId: 'brk',
  }),
  account({ id: 'sav', name: 'Plain Savings', isTaxAdvantaged: false }),
  account({ id: 'old', name: 'Old Plan', isClosed: true }),
  account({ id: 'visa', name: 'Visa', accountType: 'CREDIT_CARD' }),
  account({ id: 'joint', name: 'Shared', isJoint: true }),
];
const categories = [
  { id: 'cat', name: 'RRSP contribution', parentId: null },
  { id: 'fee', name: 'Fees', parentId: null },
] as Category[];
const payees = [{ id: 'emp', name: 'Employer' }] as Payee[];
const taxForms = [
  { id: 't1', name: 'T1', lines: [{ id: 'l208', name: 'RRSP deduction', lineNumber: '20800' }] },
  { id: 't2', name: 'T2', lines: [] },
] as unknown as TaxForm[];

const kind = (over: Partial<RetirementPlan['kinds'][number]>): RetirementPlan['kinds'][number] => ({
  id: 'k1',
  name: 'Personal',
  position: 0,
  limitId: 'l1',
  categoryId: 'cat',
  payeeId: null,
  matchTransfersIn: false,
  taxTreatment: null,
  taxFormId: null,
  taxFormLineId: null,
  taxFormCopy: null,
  ...over,
});

const storedPlan: RetirementPlan = {
  id: 'plan',
  name: 'My plan',
  holderName: null,
  currencyCode: 'CAD',
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
  accounts: [
    { id: 'a1', accountId: 'brk', validFrom: '2020-01-01', validTo: null },
    { id: 'a2', accountId: 'csh', validFrom: '2020-01-01', validTo: null },
  ],
  limits: [
    { id: 'l1', name: 'Own', position: 0, roomMode: 'TOTAL', years: [{ taxYear: 2026, amount: 18400 }] },
    { id: 'l2', name: 'Overall', position: 1, roomMode: 'CUMULATIVE', years: [] },
  ],
  kinds: [
    kind({ taxTreatment: 'DEDUCTIBLE', taxFormId: 't1', taxFormLineId: 'l208', taxFormCopy: '2' }),
    kind({ id: 'k2', name: 'Lost', position: 1, limitId: null, categoryId: null }),
  ],
  years: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('RetirementPlanForm', () => {
  const onSubmit = vi.fn<(data: CreateRetirementPlanData) => Promise<void>>();
  const onDirtyChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    onSubmit.mockResolvedValue(undefined);
    mockGetCurrencies.mockResolvedValue([
      { code: 'CAD', name: 'Canadian Dollar', kind: 'FIAT' },
      { code: 'USD', name: 'US Dollar', kind: 'FIAT' },
      { code: 'BTC', name: 'Bitcoin', kind: 'CRYPTO' },
    ]);
    usePreferencesStore.setState({ preferences: { defaultCurrency: 'CAD' } as never, isLoaded: true });
  });

  const open = async (plan?: RetirementPlan) => {
    const submitRef: { current: (() => void) | null } = { current: null };
    await act(async () => {
      render(
        <RetirementPlanForm
          plan={plan}
          accounts={accounts}
          categories={categories}
          payees={payees}
          taxForms={taxForms}
          onSubmit={onSubmit}
          onCancel={vi.fn()}
          onDirtyChange={onDirtyChange}
          submitRef={submitRef}
        />,
      );
    });
    return submitRef;
  };
  const row = (name: string) => within(screen.getByRole('group', { name }));
  const set = async (element: HTMLElement, value: string) => {
    await act(async () => {
      fireEvent.change(element, { target: { value } });
    });
  };
  const click = async (element: HTMLElement) => {
    await act(async () => {
      fireEvent.click(element);
    });
  };
  const save = () => click(screen.getByRole('button', { name: /^Save/ }));
  const sent = () => onSubmit.mock.calls[0][0];

  it('creates an RRSP from a name, an account, a category and a deadline', async () => {
    await open();
    await set(screen.getByLabelText('Plan Name'), "Ken's RRSP");
    await set(row('Account 1').getByLabelText('Account'), 'brk');
    await set(row('Contribution kind 1').getByLabelText('Category'), 'cat');
    await click(screen.getByRole('button', { name: 'Mar 1 of the Next Year' }));
    // The window follows the deadline chosen, for the plan year today is in.
    expect(screen.getByText(/For plan year 2026, contributions count from .*2026.* to .*2027/)).toBeInTheDocument();
    await save();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({
      name: "Ken's RRSP",
      holderName: null,
      currencyCode: 'CAD',
      deadlineMonth: 3,
      deadlineDay: 1,
      deadlineYearOffset: 1,
      accounts: [{ accountId: 'brk', validFrom: null, validTo: null }],
      limits: [{ name: 'Contribution limit', roomMode: 'TOTAL' }],
      kinds: [
        {
          name: 'Contribution',
          limitIndex: 0,
          categoryId: 'cat',
          payeeId: null,
          matchTransfersIn: false,
          taxTreatment: null,
          taxFormId: null,
          taxFormLineId: null,
          taxFormCopy: null,
        },
      ],
    });
  });

  it('folds only the account dates, and shows every field of a kind', async () => {
    await open();
    const details = Array.from(document.querySelectorAll('details'));
    expect(details.map((element) => element.open)).toEqual([false]);
    await click(screen.getByText('Dates in the Plan (optional)'));
    expect(details[0].open).toBe(true);
    expect(row('Contribution kind 1').getByLabelText('Tax Treatment')).toBeInTheDocument();
  });

  it('groups what a kind matches on, payee first, and says any combination works', async () => {
    await open();
    const match = row('What Counts');
    expect(match.getByText(/any combination of them. At least one is required/)).toBeInTheDocument();
    const order = [
      match.getByLabelText('Payee'),
      match.getByLabelText('Category'),
      match.getByRole('switch', { name: 'Transfers Into the Plan Only' }),
    ];
    order.slice(1).forEach((field, index) => {
      expect(order[index].compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it.each([
    ['a payee alone', ['Payee'], false],
    ['a category alone', ['Category'], false],
    ['transfers alone', [], true],
    ['a payee and transfers', ['Payee'], true],
    ['all three', ['Payee', 'Category'], true],
  ] as const)('saves a kind that matches on %s', async (_name, fields, transfers) => {
    await open();
    await set(screen.getByLabelText('Plan Name'), 'RRSP');
    await set(row('Account 1').getByLabelText('Account'), 'brk');
    for (const field of fields) await set(row('What Counts').getByLabelText(field), field === 'Payee' ? 'emp' : 'cat');
    if (transfers) await click(row('What Counts').getByRole('switch'));
    await save();
    expect(sent().kinds?.[0]).toMatchObject({
      payeeId: (fields as readonly string[]).includes('Payee') ? 'emp' : null,
      categoryId: (fields as readonly string[]).includes('Category') ? 'cat' : null,
      matchTransfersIn: transfers,
    });
  });

  it('offers each account that holds money once, a pair as one and a closed one marked', async () => {
    await open();
    const options = within(row('Account 1').getByLabelText('Account')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Select an account',
      'Old Plan (Closed)',
      'Plain Savings',
      'RRSP',
    ]);
  });

  it('names what is missing and saves nothing', async () => {
    await open();
    await set(screen.getByLabelText('Limit Name'), ' ');
    await save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText('Enter a name')).toHaveLength(2);
    expect(screen.getByText('Choose an account, or remove this row')).toBeInTheDocument();
    expect(screen.getByText('Set at least one: a payee, a category or transfers into the plan')).toBeInTheDocument();
    // Counting every transfer in is something to match on.
    await click(screen.getByRole('switch', { name: 'Transfers Into the Plan Only' }));
    expect(screen.queryByText('Set at least one: a payee, a category or transfers into the plan')).not.toBeInTheDocument();
  });

  it('brings the first refused field into view and focuses it', async () => {
    const scrolled: (string | undefined)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scroll(this: HTMLElement) {
      scrolled.push(this.dataset.planField);
    };
    try {
      await open();
      await save();
      await waitFor(() => expect(scrolled).toContain('name'));
      expect(screen.getByLabelText('Plan Name')).toHaveFocus();
      // With a name, the first refusal is the account picker, which is no registered input.
      await set(screen.getByLabelText('Plan Name'), 'RRSP');
      scrolled.length = 0;
      await save();
      await waitFor(() => expect(scrolled).toEqual(['accounts.0.accountId']));
      const field = document.querySelector('[data-plan-field="accounts.0.accountId"]');
      expect(field).toContainElement(document.activeElement as HTMLElement);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('notes an account that is not marked tax-advantaged', async () => {
    await open();
    await set(row('Account 1').getByLabelText('Account'), 'brk');
    expect(screen.queryByText(/not marked as tax-advantaged/)).not.toBeInTheDocument();
    await set(row('Account 1').getByLabelText('Account'), 'sav');
    expect(screen.getByText(/not marked as tax-advantaged/)).toBeInTheDocument();
  });

  it('sends a stored plan back unchanged, with its pair as one row and a kind that is not tracked', async () => {
    await open(storedPlan);
    expect(screen.getByRole('group', { name: 'Account 1' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Account 2' })).not.toBeInTheDocument();
    expect(row('Contribution kind 2').getByText(/^Not tracked/)).toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await save();
    expect(sent().accounts).toEqual([{ accountId: 'brk', validFrom: '2020-01-01', validTo: null }]);
    expect(sent().limits?.map((limit) => limit.id)).toEqual(['l1', 'l2']);
    expect(sent().kinds?.map(({ id, limitIndex }) => [id, limitIndex])).toEqual([
      ['k1', 0],
      ['k2', null],
    ]);
    expect(sent().kinds?.[0]).toMatchObject({ taxFormId: 't1', taxFormLineId: 'l208', taxFormCopy: '2' });
  });

  it('refuses a stored kind whose category was cleared here', async () => {
    await open(storedPlan);
    await set(row('Contribution kind 1').getByLabelText('Category'), '');
    await save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(row('Contribution kind 1').getByText(/^Set at least one/)).toBeInTheDocument();
  });

  it('refuses one account twice on overlapping dates and accepts it once they are apart', async () => {
    await open(storedPlan);
    await click(screen.getByRole('button', { name: 'Add Another Account' }));
    await set(row('Account 2').getByLabelText('Account'), 'brk');
    await save();
    expect(screen.getByText('This account is already in the plan on some of these dates')).toBeInTheDocument();
    const lastDay = row('Account 2').getByLabelText('Last Day in the Plan');
    await act(async () => {
      fireEvent.change(lastDay, { target: { value: '2019-12-31' } });
      fireEvent.blur(lastDay);
    });
    await waitFor(() =>
      expect(screen.queryByText('This account is already in the plan on some of these dates')).not.toBeInTheDocument(),
    );
    await save();
    expect(sent().accounts?.[1]).toEqual({ accountId: 'brk', validFrom: null, validTo: '2019-12-31' });
  });

  it('saves a list stored before its accounts were linked, though its halves now overlap', async () => {
    await open({ ...storedPlan, accounts: [storedPlan.accounts[0], { ...storedPlan.accounts[1], validFrom: null }] });
    await save();
    expect(sent().accounts).toEqual([
      { accountId: 'brk', validFrom: '2020-01-01', validTo: null },
      { accountId: 'csh', validFrom: null, validTo: null },
    ]);
  });

  it('locks the currency while a limit with a yearly figure stays, and offers no coin', async () => {
    await open(storedPlan);
    expect(screen.getByLabelText('Currency')).toBeDisabled();
    expect(screen.getByText(/currency cannot be changed/)).toBeInTheDocument();
    const codes = within(screen.getByLabelText('Currency')).getAllByRole('option');
    expect(codes.map((option) => option.textContent)).toEqual(['CAD - Canadian Dollar', 'USD - US Dollar']);
  });

  it("keeps the plan's currency when the list cannot be loaded", async () => {
    mockGetCurrencies.mockRejectedValue(new Error('offline'));
    await open({ ...storedPlan, limits: [storedPlan.limits[1]] });
    expect(screen.getByLabelText('Currency')).toBeEnabled();
    expect(screen.getByLabelText('Currency')).toHaveValue('CAD');
  });

  it('says a limit with figures loses them before removing it, and shows its kind using no limit', async () => {
    await open(storedPlan);
    await click(screen.getByRole('button', { name: 'Remove limit 1' }));
    expect(screen.getByText(/Remove Own\? Its yearly figures are deleted when you save/)).toBeInTheDocument();
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('group', { name: 'Limit 2' })).toBeInTheDocument();

    await click(screen.getByRole('button', { name: 'Remove limit 1' }));
    await click(screen.getByRole('button', { name: 'Remove Limit' }));
    expect(row('Contribution kind 1').getByLabelText('Counts Against')).toHaveValue('');
    // A plan keeps at least one limit.
    expect(screen.queryByRole('button', { name: /^Remove limit/ })).not.toBeInTheDocument();
    await save();
    expect(sent().limits).toEqual([{ id: 'l2', name: 'Overall', roomMode: 'CUMULATIVE' }]);
    expect(sent().kinds?.map((sentKind) => sentKind.limitIndex)).toEqual([null, null]);
  });

  it('removes a limit with no figures without asking, and a moved limit keeps its kind', async () => {
    await open(storedPlan);
    await click(screen.getByRole('button', { name: 'Move limit 1 down' }));
    expect(row('Contribution kind 1').getByLabelText('Counts Against')).toHaveValue('l1');
    await click(screen.getByRole('button', { name: 'Remove limit 1' }));
    expect(screen.queryByRole('button', { name: 'Remove Limit' })).not.toBeInTheDocument();
    await save();
    expect(sent().limits?.map((limit) => limit.id)).toEqual(['l1']);
    expect(sent().kinds?.[0].limitIndex).toBe(0);
  });

  it('refuses a repeated name on the field and clears it when the other row is renamed', async () => {
    await open(storedPlan);
    await set(row('Limit 2').getByLabelText('Limit Name'), 'Own');
    await set(row('Contribution kind 2').getByLabelText('Kind Name'), 'Personal');
    await save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(row('Limit 2').getByText('Another limit already has this name')).toBeInTheDocument();
    expect(row('Contribution kind 2').getByText('Another contribution kind already has this name')).toBeInTheDocument();
    await set(row('Limit 1').getByLabelText('Limit Name'), 'Mine');
    await waitFor(() => expect(screen.queryByText('Another limit already has this name')).not.toBeInTheDocument());
  });

  it('clears the line with its form, and the form, line and copy with the treatment', async () => {
    await open(storedPlan);
    const tax = row('Contribution kind 1');
    await set(tax.getByLabelText('Tax Form (optional)'), 't2');
    expect(tax.getByLabelText('Form Line (optional)')).toHaveValue('');
    expect(tax.getByLabelText('Form Copy (optional)')).toHaveValue('2');
    await set(tax.getByLabelText('Tax Treatment'), '');
    expect(tax.queryByLabelText('Tax Form (optional)')).not.toBeInTheDocument();
    await set(tax.getByLabelText('Tax Treatment'), 'CREDIT');
    expect(tax.getByLabelText('Tax Form (optional)')).toHaveValue('');
    expect(tax.getByLabelText('Form Copy (optional)')).toHaveValue('');
  });

  it('moves a kind with its buttons, and the order is what is sent', async () => {
    await open(storedPlan);
    await click(screen.getByRole('button', { name: 'Move contribution kind 2 up' }));
    expect(row('Contribution kind 1').getByLabelText('Kind Name')).toHaveValue('Lost');
    await save();
    expect(sent().kinds?.map((sentKind) => sentKind.id)).toEqual(['k2', 'k1']);
    expect(sent().kinds?.map((sentKind) => sentKind.limitIndex)).toEqual([null, 0]);
  });

  it('adds a kind on the first limit and removes one', async () => {
    await open(storedPlan);
    await click(screen.getByRole('button', { name: 'Add Another Kind' }));
    expect(row('Contribution kind 3').getByLabelText('Counts Against')).toHaveValue('l1');
    await set(row('Contribution kind 3').getByLabelText('Kind Name'), 'Employer');
    await set(row('Contribution kind 3').getByLabelText('Payee'), 'emp');
    await click(screen.getByRole('button', { name: 'Remove contribution kind 2' }));
    await save();
    expect(sent().kinds?.[1]).toMatchObject({ name: 'Employer', payeeId: 'emp', categoryId: null, limitIndex: 0 });
    expect(sent().kinds?.[1]).not.toHaveProperty('id');
  });

  it('clamps the day to the month chosen', async () => {
    await open();
    await set(screen.getByLabelText('Month'), '2');
    expect(screen.getByLabelText('Day')).toHaveValue('29');
    await set(screen.getByLabelText('Falls In'), '1');
    // 29 February in a year that has none closes on the 28th.
    expect(screen.getByText('For plan year 2026, contributions count from 03/01/2026 to 02/28/2027.')).toBeInTheDocument();
  });

  it('reports a change, and keeps what was typed when the save is refused', async () => {
    onSubmit.mockRejectedValue(new Error('refused'));
    const submitRef = await open(storedPlan);
    await set(screen.getByLabelText('Plan Name'), 'Renamed');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await act(async () => {
      submitRef.current?.();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent().name).toBe('Renamed');
    expect(screen.getByLabelText('Plan Name')).toHaveValue('Renamed');
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
  });
});
