import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@/test/render';
import { SecurityForm } from './SecurityForm';
import type { Security, TermDeposit } from '@/types/investment';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'CAD' }),
  };
});
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    lookupSecurityCandidates: vi.fn().mockResolvedValue([]),
    getProviderStatus: vi.fn().mockResolvedValue({ yahoo: { ready: true }, msn: { ready: true } }),
    getCountryOptions: vi.fn().mockResolvedValue([]),
    getAssetOptions: vi.fn().mockResolvedValue([]),
    listBondPrograms: vi.fn().mockResolvedValue([]),
    getSecurities: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/lib/tags', () => ({ tagsApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn() } }));
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getCurrencies: vi
      .fn()
      .mockResolvedValue([{ code: 'CAD', name: 'Canadian Dollar', symbol: '$', decimalPlaces: 2, isActive: true }]),
  },
}));

const TERMS: TermDeposit = {
  id: 'term-1',
  previousId: null,
  nextIds: [],
  contractNumber: 'EXAMPLE-001',
  annualRate: 3.5,
  issueDate: '2025-09-24',
  maturityDate: '2026-09-24',
  paymentFrequency: 'MONTHLY',
  paymentDay: 'MONTH_END',
  compounding: null,
  dayCount: null,
};

function security(overrides: Partial<Security> = {}): Security {
  return {
    id: 's1',
    symbol: 'GIC-A',
    name: 'Example one-year GIC',
    securityType: 'GIC',
    exchange: null,
    currencyCode: 'CAD',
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
    termDeposit: TERMS,
    ...overrides,
  };
}

describe('SecurityForm GIC details', () => {
  const onSubmit = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    onSubmit.mockResolvedValue(undefined);
  });

  const open = (stored?: Security) =>
    act(async () => {
      render(<SecurityForm security={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);
    });
  const type = (label: string, value: string) => {
    const field = screen.getByLabelText(label);
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const choose = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Update Security|Create Security/ }));
    });
  const saved = async () => {
    await save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls[0][0];
  };

  it('appears for a GIC only', async () => {
    await open();
    expect(screen.queryByText('GIC / term deposit details')).not.toBeInTheDocument();
    choose('Type', 'GIC');
    expect(screen.getByText('GIC / term deposit details')).toBeInTheDocument();
    choose('Type', 'STOCK');
    expect(screen.queryByText('GIC / term deposit details')).not.toBeInTheDocument();
  });

  it('hides what configures a price provider', async () => {
    await open(security({ quoteProvider: 'html_table', quoteUrl: '' }));
    expect(screen.queryByText('Quote Provider')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lookup' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /automatic price updates/i })).not.toBeInTheDocument();
    // Its page address is hidden too, so it must not block the save.
    expect((await saved()).quoteProvider).toBeNull();
  });

  it('creates a GIC with the terms entered and nothing for the rest', async () => {
    await open();
    choose('Type', 'GIC');
    type('Symbol', 'GIC-B');
    type('Name', 'Example GIC');
    type('Annual rate', '3.25');
    type('Maturity date', '2027-03-15');
    const payload = await saved();
    expect(payload.securityType).toBe('GIC');
    expect(payload.termDeposit).toEqual({ annualRate: 3.25, maturityDate: '2027-03-15' });
  });

  it('says which asset class a new GIC starts with, and does not on an edit', async () => {
    await open();
    choose('Type', 'GIC');
    expect(screen.getByText(/a new GIC is counted as Cash/)).toBeInTheDocument();
  });

  it('sends no terms when none changed', async () => {
    await open(security());
    expect(screen.queryByText(/a new GIC is counted as Cash/)).not.toBeInTheDocument();
    expect(await saved()).not.toHaveProperty('termDeposit');
  });

  it('sends only the term that changed', async () => {
    await open(security());
    type('Annual rate', '3.75');
    expect((await saved()).termDeposit).toEqual({ annualRate: 3.75 });
  });

  it('clears one term with null', async () => {
    await open(security());
    type('Contract number', '');
    expect((await saved()).termDeposit).toEqual({ contractNumber: null });
  });

  it('hides and clears the payment day when interest is paid at maturity', async () => {
    await open(security());
    expect(screen.getByLabelText('Payment day')).toHaveValue('MONTH_END');
    expect(screen.queryByLabelText('Compounding')).not.toBeInTheDocument();

    choose('Interest paid', 'AT_MATURITY');
    expect(screen.queryByLabelText('Payment day')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Compounding')).toBeInTheDocument();
    // Cleared, not only hidden: it does not come back with the field.
    choose('Interest paid', 'MONTHLY');
    expect(screen.getByLabelText('Payment day')).toHaveValue('');

    choose('Interest paid', 'AT_MATURITY');
    expect((await saved()).termDeposit).toEqual({ paymentFrequency: 'AT_MATURITY', paymentDay: null });
  });

  it('clears the compounding when interest is no longer paid at maturity', async () => {
    await open(
      security({
        termDeposit: { ...TERMS, paymentFrequency: 'AT_MATURITY', paymentDay: null, compounding: 'ANNUAL' },
      }),
    );
    expect(screen.getByLabelText('Compounding')).toHaveValue('ANNUAL');
    choose('Interest paid', 'QUARTERLY');
    expect((await saved()).termDeposit).toEqual({ paymentFrequency: 'QUARTERLY', compounding: null });
  });

  it('keeps the day count under More details, open when one is stored', async () => {
    await open(security());
    expect(screen.queryByLabelText('Day count')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    choose('Day count', 'ACTUAL_365');
    expect((await saved()).termDeposit).toEqual({ dayCount: 'ACTUAL_365' });
  });

  it('names the assumed day count and records it as not stated', async () => {
    await open();
    choose('Type', 'GIC');
    type('Symbol', 'GIC-B');
    type('Name', 'Example GIC');
    type('Annual rate', '3.25');
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    expect(screen.getByLabelText('Day count')).toHaveValue('');
    expect(screen.getByLabelText('Day count')).toHaveDisplayValue(
      'Not stated. Assumed: Actual days, 365-day year (366 in a leap year)',
    );
    expect((await saved()).termDeposit).toEqual({ annualRate: 3.25 });
  });

  it('records the assumed method once the person chooses it', async () => {
    await open(security());
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    choose('Day count', 'ACTUAL_365_366');
    expect((await saved()).termDeposit).toEqual({ dayCount: 'ACTUAL_365_366' });
  });

  it('records null when a stored day count is taken back', async () => {
    await open(security({ termDeposit: { ...TERMS, dayCount: 'ACTUAL_365_366' } }));
    choose('Day count', '');
    expect((await saved()).termDeposit).toEqual({ dayCount: null });
  });

  it.each([
    [3.3, '3.3'],
    [4, '4'],
    [10, '10'],
    [3.4375, '3.4375'],
  ])('shows a rate of %s without trailing zeros', async (annualRate, shown) => {
    await open(security({ termDeposit: { ...TERMS, annualRate } }));
    expect(screen.getByLabelText('Annual rate')).toHaveValue(shown);
  });

  it('shows a stored day count without a click', async () => {
    await open(security({ termDeposit: { ...TERMS, dayCount: 'THIRTY_360' } }));
    expect(screen.getByLabelText('Day count')).toHaveValue('THIRTY_360');
  });

  it('refuses a maturity date that is not after the issue date', async () => {
    await open(security());
    type('Maturity date', '2025-09-24');
    await save();
    expect(await screen.findByText('The maturity date must be after the issue date.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the allocation of an "Other" security that becomes a GIC', async () => {
    await open(
      security({
        securityType: 'OTHER',
        assetWeightings: [{ name: 'Fixed Income', weight: 1 }],
        termDeposit: undefined,
      }),
    );
    choose('Type', 'GIC');
    const payload = await saved();
    expect(payload.securityType).toBe('GIC');
    expect(payload.assetWeightings).toEqual([{ name: 'Fixed Income', weight: 1 }]);
    expect(payload).not.toHaveProperty('termDeposit');
  });

  it('sends no terms with a change to another type, which drops them on the server', async () => {
    await open(security());
    choose('Type', 'STOCK');
    expect(await saved()).not.toHaveProperty('termDeposit');
  });
});
