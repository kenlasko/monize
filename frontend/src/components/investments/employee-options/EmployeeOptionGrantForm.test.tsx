import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { chooseComboboxOption } from '@/test/combobox';
import { getSelectByLabel } from '@/test/icon-select';
import { EmployeeOptionGrantForm } from './EmployeeOptionGrantForm';
import { investmentsApi } from '@/lib/investments';
import { accountsApi } from '@/lib/accounts';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }) };
});
vi.mock('@/hooks/useDateFormat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useDateFormat')>();
  return { ...actual, useDateFormat: () => ({ ...actual.useDateFormat(), formatDate: (d: string) => d }) };
});
vi.mock('@/lib/investments', () => ({
  investmentsApi: { getSecurities: vi.fn(), createEmployeeOptionGrant: vi.fn() },
}));
vi.mock('@/lib/accounts', () => ({ accountsApi: { getAll: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const api = vi.mocked(investmentsApi);
const brokerage = {
  id: 'a1', name: 'Work Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD',
} as any;
const stock = { id: 'sec-acme', symbol: 'ACME', name: 'Acme Corp', securityType: 'STOCK', currencyCode: 'USD' };
const someOption = { id: 'sec-opt', symbol: 'ACME271217C00060000', name: 'Acme call', securityType: 'OPTION', currencyCode: 'USD' };

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue([stock, someOption] as any);
  api.createEmployeeOptionGrant.mockResolvedValue({ securityId: 's', grantTransactionId: 'g', vestTransactionIds: [] });
  vi.mocked(accountsApi.getAll).mockResolvedValue([brokerage]);
});

async function renderForm(props: Record<string, unknown> = {}) {
  const onSuccess = vi.fn();
  const onCancel = vi.fn();
  await act(async () => {
    render(<EmployeeOptionGrantForm onSuccess={onSuccess} onCancel={onCancel} defaultAccountId="a1" {...props} />);
  });
  await waitFor(() => expect(api.getSecurities).toHaveBeenCalled());
  return { onSuccess, onCancel };
}

async function fillGrant(overrides: { quantity?: string; expiration?: string } = {}) {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'ACME 2024 grant' } });
  await chooseComboboxOption('Company stock', 'ACME - ');
  fireEvent.change(screen.getByLabelText('Grant date'), { target: { value: '2024-01-15' } });
  fireEvent.change(screen.getByLabelText('Expiration date'), { target: { value: overrides.expiration ?? '2034-01-15' } });
  fireEvent.change(screen.getByLabelText('Options granted'), { target: { value: overrides.quantity ?? '100' } });
  fireEvent.change(screen.getByLabelText('Strike price'), { target: { value: '350' } });
}

describe('EmployeeOptionGrantForm', () => {
  it("caps the symbol at the server's 20 characters", async () => {
    await renderForm();
    expect(screen.getByLabelText('Symbol (optional)')).toHaveAttribute('maxLength', '20');
  });

  it('offers the securities that are not options as the company stock', async () => {
    await renderForm();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Company stock'));
    });
    expect(await screen.findByText(/^ACME - Acme Corp/)).toBeInTheDocument();
    expect(screen.queryByText(/Acme call/)).toBeNull();
  });

  it('previews the yearly tranches the server will write', async () => {
    await renderForm();
    await fillGrant();
    const preview = await screen.findByTestId('vesting-preview');
    expect(preview).toHaveTextContent('4 vests will be recorded');
    const rows = Array.from(preview.querySelectorAll('tbody tr')).map((r) => r.textContent);
    expect(rows).toEqual(['2025-01-1525', '2026-01-1525', '2027-01-1525', '2028-01-1525']);
  });

  it('previews the monthly preset with the remainder in the last tranche', async () => {
    await renderForm();
    await fillGrant({ quantity: '50' });
    fireEvent.change(getSelectByLabel('Schedule'), { target: { value: 'monthly' } });
    const preview = await screen.findByTestId('vesting-preview');
    expect(preview).toHaveTextContent('37 vests will be recorded');
    const rows = preview.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toBe('2025-01-1512');
    expect(rows[rows.length - 1].textContent).toBe('2028-01-153');
  });

  it('sends the grant as the contract takes it', async () => {
    const { onSuccess } = await renderForm();
    await fillGrant();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add grant' }));
    });
    await waitFor(() => expect(api.createEmployeeOptionGrant).toHaveBeenCalledTimes(1));
    expect(api.createEmployeeOptionGrant).toHaveBeenCalledWith({
      accountId: 'a1',
      name: 'ACME 2024 grant',
      underlyingSecurityId: 'sec-acme',
      grantDate: '2024-01-15',
      quantity: 100,
      strikePrice: 350,
      expirationDate: '2034-01-15',
      taxKind: 'NSO',
      vesting: { firstVestMonths: 12, firstVestPercent: 25, nextVestPercent: 25, nextVestPeriodMonths: 12 },
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it('sends the symbol, the ISO kind and a custom schedule', async () => {
    await renderForm();
    await fillGrant();
    fireEvent.change(screen.getByLabelText('Symbol (optional)'), { target: { value: 'ACME-ESO' } });
    fireEvent.change(getSelectByLabel('Tax kind'), { target: { value: 'ISO' } });
    fireEvent.change(getSelectByLabel('Schedule'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('First vest after (months)'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('First vest (percent of the grant)'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Each later vest (percent of the grant)'), { target: { value: '0' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add grant' }));
    });
    await waitFor(() => expect(api.createEmployeeOptionGrant).toHaveBeenCalledTimes(1));
    expect(api.createEmployeeOptionGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: 'ACME-ESO',
        taxKind: 'ISO',
        vesting: { firstVestMonths: 6, firstVestPercent: 100, nextVestPercent: 0, nextVestPeriodMonths: 12 },
      }),
    );
  });

  it('refuses a tranche after the expiry, naming both dates, and writes nothing', async () => {
    await renderForm();
    await fillGrant({ expiration: '2026-06-01' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add grant' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The vest on 2027-01-15 is after the expiration on 2026-06-01.',
    );
    expect(api.createEmployeeOptionGrant).not.toHaveBeenCalled();
  });

  it('asks for what is missing before writing', async () => {
    await renderForm();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add grant' }));
    });
    expect(screen.getByText('Enter a name for the grant.')).toBeInTheDocument();
    expect(screen.getByText('Choose the company stock.')).toBeInTheDocument();
    expect(screen.getByText('Enter a strike price greater than zero.')).toBeInTheDocument();
    expect(api.createEmployeeOptionGrant).not.toHaveBeenCalled();
  });

  it("shows the server's refusal as it says it", async () => {
    api.createEmployeeOptionGrant.mockRejectedValue({ response: { data: { message: 'The underlying is not yours' } } });
    const { onSuccess } = await renderForm();
    await fillGrant();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add grant' }));
    });
    expect(await screen.findByText('The underlying is not yours')).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
