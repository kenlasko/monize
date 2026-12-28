import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, within } from '@/test/render';
import toast from 'react-hot-toast';
import { ScheduledTransactionForm } from './ScheduledTransactionForm';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { accountsApi } from '@/lib/accounts';

// Saving a schedule whose occurrences were edited on their own: the form asks
// before it writes anything, and going back loses nothing.

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'EUR' }) };
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'browser', datePattern: 'YYYY-MM-DD' }),
}));

vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getRateForDate: vi.fn().mockResolvedValue(null),
    getCurrencies: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('@/components/transactions/CurrencyPickerButton', () => ({
  CurrencyPickerButton: () => <div data-testid="currency-picker" />,
}));

const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const main = {
  id: ACCOUNT_ID,
  name: 'Main',
  currencyCode: 'EUR',
  isClosed: false,
  accountType: 'CHEQUING',
  accountSubType: null,
  scheduledTransactionId: null,
};

vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: vi.fn() },
}));
vi.mock('@/lib/categories', () => ({
  categoriesApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn() },
}));
vi.mock('@/lib/payees', () => ({
  payeesApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn(), getById: vi.fn() },
}));
vi.mock('@/lib/tags', () => ({
  tagsApi: { getAll: vi.fn().mockResolvedValue([]), getUsage: vi.fn().mockResolvedValue({}), create: vi.fn() },
}));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { create: vi.fn(), update: vi.fn(), getOverrides: vi.fn() },
}));
vi.mock('@/lib/investments', () => ({
  investmentsApi: { getSecurities: vi.fn().mockResolvedValue([]), getSecurityPrices: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

/** A monthly bill on the 1st; 2026-11-01 is a Sunday. */
const monthly = {
  id: 'sched-1',
  name: 'Rent',
  accountId: ACCOUNT_ID,
  account: main,
  payeeId: null,
  payeeName: null,
  categoryId: null,
  amount: -1200,
  currencyCode: 'EUR',
  description: '',
  frequency: 'MONTHLY',
  customRecurrence: null,
  nextDueDate: '2026-11-01',
  startDate: '2026-01-01',
  endDate: null,
  occurrencesRemaining: null,
  isActive: true,
  autoPost: false,
  reminderDaysBefore: 3,
  isTransfer: false,
  isSplit: false,
  tagIds: [],
  splits: [],
  futureOverrides: [
    {
      id: 'ov-dec',
      originalDate: '2026-12-01',
      overrideDate: '2026-12-04',
      amount: -1350,
      categoryId: null,
      description: null,
      isSplit: false,
      splits: null,
      autoPost: null,
    },
  ],
} as any;

const onSuccess = vi.fn();

async function renderForm(scheduledTransaction: any = monthly) {
  await act(async () => {
    render(<ScheduledTransactionForm scheduledTransaction={scheduledTransaction} onSuccess={onSuccess} />);
  });
}

async function change(label: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
  await act(async () => {});
}

async function editAmount() {
  const field = screen.getByLabelText('Amount');
  await act(async () => {
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '-1250' } });
    fireEvent.blur(field);
  });
}

const save = () => click(document.querySelector('button[type="submit"]') as HTMLButtonElement);
const dialog = () => screen.queryByRole('dialog', { name: 'Edited Occurrences' });
const update = () => vi.mocked(scheduledTransactionsApi.update);

describe('ScheduledTransactionForm: occurrences edited on their own', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(accountsApi.getAll).mockResolvedValue([main] as never);
    update().mockResolvedValue({} as never);
  });

  it('saves without asking when the change passes no edited occurrence by', async () => {
    await renderForm();
    await change('Name', 'Rent and parking');
    await save();
    expect(dialog()).not.toBeInTheDocument();
    expect(update()).toHaveBeenCalledWith('sched-1', expect.not.objectContaining({ removeOverrideIds: expect.anything() }));
  });

  it('lists the occurrence and writes nothing until the question is answered', async () => {
    await renderForm();
    await editAmount();
    await save();
    const box = within(dialog()!);
    expect(box.getByText('2026-12-04')).toBeInTheDocument();
    expect(box.getByText('Date moved from 2026-12-01')).toBeInTheDocument();
    expect(box.getByText(/1,?350/)).toBeInTheDocument();
    expect(update()).not.toHaveBeenCalled();
  });

  it('goes back to the form on Cancel, with the change still typed and nothing saved', async () => {
    await renderForm();
    await editAmount();
    await save();
    await click(within(dialog()!).getByRole('button', { name: 'Cancel' }));
    expect(dialog()).not.toBeInTheDocument();
    expect(update()).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toMatch(/1,?250/);
    // The save button answers again, and asks again.
    await save();
    expect(dialog()).toBeInTheDocument();
  });

  it('keeps the edits by default', async () => {
    await renderForm();
    await editAmount();
    await save();
    await click(within(dialog()!).getByRole('button', { name: 'Save Changes' }));
    expect(update()).toHaveBeenCalledTimes(1);
    expect(update().mock.calls[0][1]).not.toHaveProperty('removeOverrideIds');
    expect(onSuccess).toHaveBeenCalled();
  });

  it('sends the listed ids with the save when they are reset to the schedule', async () => {
    await renderForm();
    await editAmount();
    await save();
    await click(within(dialog()!).getByRole('radio', { name: /Reset it to the new schedule/ }));
    await click(within(dialog()!).getByRole('button', { name: 'Save Changes' }));
    expect(update()).toHaveBeenCalledWith('sched-1', expect.objectContaining({ removeOverrideIds: ['ov-dec'] }));
  });

  it('says which edits a new due day leaves behind, with no choice to make about them', async () => {
    await renderForm();
    await change('Next Due Date', '2026-11-10');
    await save();
    const box = within(dialog()!);
    expect(box.getByText(/Your edit to 2026-12-01 no longer falls on the schedule/)).toBeInTheDocument();
    expect(box.queryByRole('radio')).not.toBeInTheDocument();
    await click(box.getByRole('button', { name: 'Save Changes' }));
    expect(update().mock.calls[0][1]).not.toHaveProperty('removeOverrideIds');
  });

  it('reads the edits where the row came without them', async () => {
    vi.mocked(scheduledTransactionsApi.getOverrides).mockResolvedValue(monthly.futureOverrides);
    await renderForm({ ...monthly, futureOverrides: undefined });
    await editAmount();
    await save();
    expect(scheduledTransactionsApi.getOverrides).toHaveBeenCalledWith('sched-1');
    expect(dialog()).toBeInTheDocument();
  });

  it('saves nothing, and says why, until the edits can be read', async () => {
    vi.mocked(scheduledTransactionsApi.getOverrides).mockRejectedValueOnce(new Error('down'));
    await renderForm({ ...monthly, futureOverrides: undefined });
    await editAmount();
    await save();
    expect(toast.error).toHaveBeenCalledWith('Failed to load the edited occurrences, so nothing was saved');
    expect(update()).not.toHaveBeenCalled();

    vi.mocked(scheduledTransactionsApi.getOverrides).mockResolvedValue(monthly.futureOverrides);
    await save();
    expect(dialog()).toBeInTheDocument();
  });
});
