import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { EmployeeOptionsPanel, exerciseBlockedReason } from './EmployeeOptionsPanel';
import { grantSummary } from './fixtures';

/** Every amount the panel formats, with the currency it formatted it in. */
const formatted = vi.hoisted(() => [] as Array<[number, string | undefined]>);

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  const defaults = numberFormatMockDefaults();
  return {
    useNumberFormat: () => ({
      ...defaults,
      formatCurrency: (value: number, code?: string, digits?: number) => {
        formatted.push([value, code]);
        return defaults.formatCurrency(value, code, digits);
      },
      defaultCurrency: 'USD',
    }),
  };
});
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d }),
}));

const asOf = '2026-12-20';

function renderPanel(grants = [grantSummary()], handlers: { onAddGrant?: () => void; onExercise?: () => void } = {}) {
  return render(
    <EmployeeOptionsPanel
      grants={grants}
      asOf={asOf}
      onAddGrant={handlers.onAddGrant ?? vi.fn()}
      onExercise={handlers.onExercise ?? vi.fn()}
    />,
  );
}

describe('EmployeeOptionsPanel', () => {
  it('shows spec 10 figures: vested outstanding 32 worth 2,240.00, unvested 2 worth 140.00', () => {
    renderPanel();
    expect(screen.getByText('ACME 2019 grant')).toBeInTheDocument();
    expect(screen.getByText('NSO')).toBeInTheDocument();
    expect(screen.getByTestId('count-granted')).toHaveTextContent('50');
    expect(screen.getByTestId('count-vested')).toHaveTextContent('48');
    expect(screen.getByTestId('count-exercised')).toHaveTextContent('16');
    expect(screen.getByTestId('count-expired')).toHaveTextContent('0');
    expect(screen.getByTestId('count-outstanding')).toHaveTextContent('34');
    expect(screen.getByTestId('count-vestedOutstanding')).toHaveTextContent('32');
    expect(screen.getByTestId('count-unvested')).toHaveTextContent('2');
    expect(screen.getByTestId('vested-value')).toHaveTextContent('$2,240.00');
    expect(screen.getByTestId('unvested-value')).toHaveTextContent('$140.00');
    expect(screen.getByTestId('underlying-price')).toHaveTextContent('$420.00 on 2026-12-18');
    expect(screen.getByTestId('next-vest')).toHaveTextContent('2027-02-16: 2');
    expect(screen.getByText('On ACME')).toBeInTheDocument();
    expect(screen.getByText('Strike $350.00')).toBeInTheDocument();
    expect(screen.getByText('Expires 2029-04-16')).toBeInTheDocument();
    expect(screen.queryByTestId('employee-option-missing')).toBeNull();
  });

  it('says the grants are outside net worth and portfolio value and shows no total', () => {
    renderPanel([grantSummary(), grantSummary({ securityId: 'eso-2', name: 'Second grant' })]);
    expect(screen.getByText(/not part of net worth or portfolio value/)).toBeInTheDocument();
    expect(screen.queryByText(/total value/i)).toBeNull();
    expect(screen.getAllByTestId('employee-option-grant')).toHaveLength(2);
  });

  it('links the caption to the employee stock options section of the guide', () => {
    renderPanel();
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      'https://www.monize.net/docs/investments#employee-stock-options',
    );
  });

  it('NO_PRICE names the underlying and asks for a price or a symbol, with the counts kept', () => {
    renderPanel([
      grantSummary({
        underlyingPrice: null,
        underlyingPriceDate: null,
        vestedIntrinsicValue: null,
        unvestedIntrinsicValue: null,
        valuationComplete: false,
        missingReason: 'NO_PRICE',
      }),
    ]);
    expect(screen.getByTestId('employee-option-missing')).toHaveTextContent(
      'No price for ACME. Add a price or a symbol for it to see these values.',
    );
    expect(screen.getByTestId('count-vestedOutstanding')).toHaveTextContent('32');
    expect(screen.getByTestId('vested-value').querySelector('[data-testid="unknown-amount"]')).not.toBeNull();
    expect(screen.getByTestId('unvested-value').querySelector('[data-testid="unknown-amount"]')).not.toBeNull();
    expect(screen.getByTestId('vested-value')).not.toHaveTextContent('$0.00');
  });

  it('NO_UNDERLYING says to link the company stock', () => {
    renderPanel([
      grantSummary({
        underlying: null,
        underlyingPrice: null,
        underlyingPriceDate: null,
        vestedIntrinsicValue: null,
        unvestedIntrinsicValue: null,
        valuationComplete: false,
        missingReason: 'NO_UNDERLYING',
      }),
    ]);
    expect(screen.getByTestId('employee-option-missing')).toHaveTextContent(
      'Link the company stock to see its value',
    );
    expect(screen.getByTestId('count-outstanding')).toHaveTextContent('34');
  });

  it('NO_STRIKE says the strike is missing and still shows the price', () => {
    renderPanel([
      grantSummary({
        strikePrice: null,
        vestedIntrinsicValue: null,
        unvestedIntrinsicValue: null,
        valuationComplete: false,
        missingReason: 'NO_STRIKE',
      }),
    ]);
    expect(screen.getByTestId('employee-option-missing')).toHaveTextContent('no strike price');
    expect(screen.getByTestId('underlying-price')).toHaveTextContent('$420.00');
  });

  it('shows a known zero as a number, not as unknown', () => {
    renderPanel([grantSummary({ vestedIntrinsicValue: 0, unvestedIntrinsicValue: 0, underlyingPrice: 300 })]);
    expect(screen.getByTestId('vested-value')).toHaveTextContent('$0.00');
    expect(screen.getByTestId('vested-value').querySelector('[data-testid="unknown-amount"]')).toBeNull();
  });

  it('says when no vest is scheduled', () => {
    renderPanel([grantSummary({ nextVest: null })]);
    expect(screen.getByTestId('next-vest')).toHaveTextContent('None scheduled');
  });

  it('opens the grant form and the exercise form', () => {
    const onAddGrant = vi.fn();
    const onExercise = vi.fn();
    const grant = grantSummary();
    renderPanel([grant], { onAddGrant, onExercise });
    fireEvent.click(screen.getByRole('button', { name: 'Add a grant' }));
    expect(onAddGrant).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' }));
    expect(onExercise).toHaveBeenCalledWith(grant);
  });

  it("names each grant's Exercise button for its grant", () => {
    renderPanel([grantSummary(), grantSummary({ securityId: 'eso-2', name: 'Second grant' })]);
    expect(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exercise Second grant' })).toBeInTheDocument();
  });

  it('disables Exercise with a reason when nothing is vested', () => {
    renderPanel([grantSummary({ vestedOutstanding: 0 })]);
    expect(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' })).toBeDisabled();
    expect(screen.getByTestId('exercise-blocked-reason')).toHaveTextContent('No vested options to exercise.');
  });

  it('disables Exercise with a reason once the grant has expired', () => {
    renderPanel([grantSummary({ expirationDate: '2026-12-19', vestedOutstanding: 0, outstanding: 0 })]);
    expect(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' })).toBeDisabled();
    expect(screen.getByTestId('exercise-blocked-reason')).toHaveTextContent('This grant has expired.');
  });

  it('CURRENCY_MISMATCH names both currencies, says how to fix it, and blocks Exercise', () => {
    // A USD stock under a grant moved to CAD: the server withholds the price
    // and the values rather than calling a USD close a CAD one.
    renderPanel([
      grantSummary({
        currencyCode: 'CAD',
        underlyingPrice: null,
        underlyingPriceDate: null,
        vestedIntrinsicValue: null,
        unvestedIntrinsicValue: null,
        valuationComplete: false,
        missingReason: 'CURRENCY_MISMATCH',
      }),
    ]);
    expect(screen.getByTestId('employee-option-missing')).toHaveTextContent(
      'ACME ESO is in CAD but its company stock ACME is priced in USD, so its value cannot be worked out. ' +
        'Edit the security ACME ESO and set its currency to USD to see its value and exercise it.',
    );
    expect(screen.getByTestId('underlying-price').querySelector('[data-testid="unknown-amount"]')).not.toBeNull();
    expect(screen.getByTestId('vested-value').querySelector('[data-testid="unknown-amount"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' })).toBeDisabled();
    expect(screen.getByTestId('exercise-blocked-reason')).toHaveTextContent(
      "Set the grant's currency to USD to exercise it.",
    );
  });

  it("formats the company stock's price in the stock's currency, never the grant's", () => {
    formatted.length = 0;
    renderPanel([grantSummary({ currencyCode: 'CAD', missingReason: 'CURRENCY_MISMATCH' })]);
    expect(formatted).toContainEqual([420, 'USD']);
    expect(formatted).not.toContainEqual([420, 'CAD']);
  });

  it('disables Exercise when the company stock or strike is missing', () => {
    renderPanel([grantSummary({ underlying: null })]);
    expect(screen.getByRole('button', { name: 'Exercise ACME 2019 grant' })).toBeDisabled();
    expect(screen.getByTestId('exercise-blocked-reason')).toHaveTextContent('Link the company stock and a strike');
  });
});

describe('exerciseBlockedReason', () => {
  it('lets a grant with vested options exercise on its expiry day', () => {
    expect(exerciseBlockedReason(grantSummary({ expirationDate: asOf }), asOf)).toBeNull();
    expect(exerciseBlockedReason(grantSummary({ expirationDate: '2026-12-19' }), asOf)).toBe('expired');
  });

  it('refuses a grant in another currency than its company stock, by reason or by the two codes', () => {
    expect(exerciseBlockedReason(grantSummary({ missingReason: 'CURRENCY_MISMATCH' }), asOf)).toBe('currencyMismatch');
    expect(exerciseBlockedReason(grantSummary({ currencyCode: 'CAD' }), asOf)).toBe('currencyMismatch');
    // A server that predates the stock's currency names neither: no refusal.
    expect(
      exerciseBlockedReason(
        grantSummary({ underlying: { id: 'sec-acme', symbol: 'ACME', name: 'Acme Corp' } }),
        asOf,
      ),
    ).toBeNull();
  });
});
