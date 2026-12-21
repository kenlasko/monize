import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { SecurityForm } from './SecurityForm';
import type { Security } from '@/types/investment';
import { investmentsApi } from '@/lib/investments';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }),
  };
});
vi.mock('@hookform/resolvers/zod', () => ({
  zodResolver: () => async (values: unknown) => ({ values, errors: {} }),
}));
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    lookupSecurityCandidates: vi.fn().mockResolvedValue([]),
    getProviderStatus: vi.fn().mockResolvedValue({ yahoo: { ready: true }, msn: { ready: true } }),
    getSuggestedDescription: vi.fn().mockResolvedValue({ symbol: 'X', description: null }),
    getCountryOptions: vi.fn().mockResolvedValue([]),
    getAssetOptions: vi.fn().mockResolvedValue([]),
    listBondPrograms: vi.fn().mockResolvedValue([]),
    getSecurities: vi.fn(),
  },
}));
vi.mock('@/lib/tags', () => ({ tagsApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn() } }));
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: vi
      .fn()
      .mockResolvedValue([{ code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2, isActive: true }]),
  },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

function security(overrides: Partial<Security> = {}): Security {
  return {
    id: 's1',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    securityType: 'STOCK',
    exchange: 'NASDAQ',
    currencyCode: 'USD',
    isActive: true,
    isFavourite: false,
    skipPriceUpdates: false,
    sector: null,
    industry: null,
    sectorWeightings: null,
    countryWeightings: null,
    assetWeightings: null,
    website: null,
    irWebsite: null,
    quoteProvider: null,
    msnInstrumentId: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

const AVGO = security({ id: 'avgo', symbol: 'AVGO', name: 'Broadcom Inc.' });
const AVGO_CALL = security({ id: 'opt-1', symbol: 'AVGO271217C00300000', securityType: 'OPTION' });

const OPTION_KEYS = [
  'underlyingSecurityId',
  'optionRight',
  'strikePrice',
  'expirationDate',
  'contractSize',
  'grantDate',
  'optionTaxKind',
] as const;

describe('SecurityForm option details', () => {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(investmentsApi.getSecurities).mockResolvedValue([AVGO, AVGO_CALL]);
  });

  async function submitted() {
    fireEvent.click(screen.getByText(/Update Security|Create Security/));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls[0][0];
  }

  it('hides the option section for a stock', async () => {
    render(<SecurityForm security={security()} onSubmit={onSubmit} onCancel={onCancel} />);
    await screen.findByText('Update Security');
    expect(screen.queryByText('Option details')).not.toBeInTheDocument();
    expect(screen.queryByText('Underlying security')).not.toBeInTheDocument();
  });

  it('shows the traded option fields, and not the employee ones', async () => {
    render(<SecurityForm security={security({ securityType: 'OPTION' })} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(await screen.findByText('Option details')).toBeInTheDocument();
    expect(screen.getByText('Underlying security')).toBeInTheDocument();
    expect(screen.getByLabelText('Call or put')).toBeInTheDocument();
    expect(screen.getByLabelText('Strike price')).toBeInTheDocument();
    expect(screen.getByLabelText('Expiration date')).toBeInTheDocument();
    expect(screen.getByLabelText('Contract size')).toHaveValue('100');
    expect(screen.queryByLabelText('Grant date')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Tax treatment')).not.toBeInTheDocument();
  });

  it('shows the grant date and tax kind for an employee option, defaulting NSO and size 1', async () => {
    render(
      <SecurityForm security={security({ securityType: 'EMPLOYEE_OPTION' })} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    expect(await screen.findByLabelText('Grant date')).toBeInTheDocument();
    expect(screen.getByLabelText('Tax treatment')).toHaveValue('NSO');
    expect(screen.getByLabelText('Contract size')).toHaveValue('1');
    expect(screen.getByText(/take the market price as cost basis on exercise; ISO takes the strike/)).toBeInTheDocument();
    const body = await submitted();
    expect(body).toMatchObject({ optionTaxKind: 'NSO', contractSize: 1 });
  });

  it('offers the employee option type', async () => {
    render(<SecurityForm onSubmit={onSubmit} onCancel={onCancel} />);
    const select = (await screen.findByLabelText('Type')) as HTMLSelectElement;
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values.indexOf('EMPLOYEE_OPTION')).toBe(values.indexOf('OPTION') + 1);
  });

  it('shows the section and the type default after the type is changed to an option', async () => {
    render(<SecurityForm security={security()} onSubmit={onSubmit} onCancel={onCancel} />);
    fireEvent.change(await screen.findByLabelText('Type'), { target: { value: 'OPTION' } });
    expect(await screen.findByLabelText('Contract size')).toHaveValue('100');
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'EMPLOYEE_OPTION' } });
    await waitFor(() => expect(screen.getByLabelText('Contract size')).toHaveValue('1'));
  });

  it('fills an empty option from an OCC symbol', async () => {
    render(<SecurityForm security={security({ symbol: 'X', securityType: 'OPTION', id: 'opt-1' })} onSubmit={onSubmit} onCancel={onCancel} />);
    const symbol = await screen.findByLabelText('Symbol');
    await waitFor(() => expect(investmentsApi.getSecurities).toHaveBeenCalled());
    fireEvent.change(symbol, { target: { value: 'AVGO271217C00300000' } });
    await waitFor(() => expect(screen.getByLabelText('Call or put')).toHaveValue('CALL'));
    const body = await submitted();
    expect(body).toMatchObject({
      underlyingSecurityId: 'avgo',
      optionRight: 'CALL',
      strikePrice: 300,
      expirationDate: '2027-12-17',
      contractSize: 100,
      grantDate: null,
      optionTaxKind: null,
    });
  });

  it('never overwrites a stored value with the parsed one', async () => {
    render(
      <SecurityForm
        security={security({
          id: 'opt-1',
          symbol: 'AVGO271217C00300000',
          securityType: 'OPTION',
          optionRight: 'PUT',
          strikePrice: 250,
          expirationDate: '2028-01-21',
          underlyingSecurityId: 'other',
          contractSize: 10,
        })}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );
    await waitFor(() => expect(investmentsApi.getSecurities).toHaveBeenCalled());
    expect(screen.getByLabelText('Call or put')).toHaveValue('PUT');
    const body = await submitted();
    expect(body).toMatchObject({
      underlyingSecurityId: 'other',
      optionRight: 'PUT',
      strikePrice: 250,
      expirationDate: '2028-01-21',
      contractSize: 10,
    });
  });

  it('names the underlying picker for assistive technology', async () => {
    render(<SecurityForm security={security({ securityType: 'OPTION' })} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(await screen.findByRole('textbox', { name: 'Underlying security' })).toBeInTheDocument();
  });

  it('says the securities could not be loaded, rather than offering none, and retries', async () => {
    vi.mocked(investmentsApi.getSecurities).mockRejectedValueOnce(new Error('500'));
    render(<SecurityForm security={security({ securityType: 'OPTION' })} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(
      await screen.findByText('Your securities could not be loaded, so the underlying cannot be chosen.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(investmentsApi.getSecurities).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByText('Your securities could not be loaded, so the underlying cannot be chosen.'),
      ).not.toBeInTheDocument(),
    );
    const picker = screen.getByRole('textbox', { name: 'Underlying security' });
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: 'A' } });
    expect(await screen.findByText(/AVGO - Broadcom Inc\./)).toBeInTheDocument();
  });

  it('does not offer the option itself or another option as the underlying', async () => {
    render(<SecurityForm security={security({ id: 'opt-9', symbol: 'Z', securityType: 'OPTION' })} onSubmit={onSubmit} onCancel={onCancel} />);
    const picker = await screen.findByRole('textbox', { name: 'Underlying security' });
    await waitFor(() => expect(investmentsApi.getSecurities).toHaveBeenCalled());
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: 'A' } });
    expect(await screen.findByText(/AVGO - Broadcom Inc\./)).toBeInTheDocument();
    expect(screen.queryByText(/AVGO271217C00300000/)).not.toBeInTheDocument();
  });

  it('sends null for all seven fields when the type is not an option', async () => {
    render(
      <SecurityForm
        security={security({ securityType: 'OPTION', optionRight: 'CALL', strikePrice: 5, underlyingSecurityId: 'avgo' })}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );
    fireEvent.change(await screen.findByLabelText('Type'), { target: { value: 'STOCK' } });
    const body = await submitted();
    for (const key of OPTION_KEYS) expect(body[key]).toBeNull();
  });

  it('sends no option field for a security that never held option details', async () => {
    // A server from before the fields forbids unknown ones (rolling deploy).
    render(<SecurityForm security={security()} onSubmit={onSubmit} onCancel={onCancel} />);
    await screen.findByText('Update Security');
    const body = await submitted();
    for (const key of OPTION_KEYS) expect(body).not.toHaveProperty(key);
  });

  it('does not fetch securities for a stock', async () => {
    render(<SecurityForm security={security()} onSubmit={onSubmit} onCancel={onCancel} />);
    await screen.findByText('Update Security');
    expect(investmentsApi.getSecurities).not.toHaveBeenCalled();
  });
});
