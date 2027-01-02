import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { OverrideEditorDialog } from './OverrideEditorDialog';

// A payment opened by the What If planner with new figures filled in
// (docs/specs/bills-what-if.md section 8).

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const { createOverride } = vi.hoisted(() => ({ createOverride: vi.fn() }));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { createOverride, updateOverride: vi.fn(), deleteOverride: vi.fn() },
}));
vi.mock('@/lib/investments', () => ({
  // A close that would rescale the shares if the filled-in total did not hold.
  investmentsApi: { getSecurityPrices: vi.fn().mockResolvedValue([{ closePrice: 50, priceDate: '2031-01-01' }]) },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => numberFormatMockDefaults() };
});

const main = { id: 'a1', name: 'Main', accountType: 'CHEQUING', currencyCode: 'USD' };
const trade = {
  id: 's1', name: 'Monthly fund', amount: -200, currencyCode: 'USD', accountId: 'a1', account: main,
  frequency: 'MONTHLY', isTransfer: false, isSplit: false, splits: [], isInvestment: true, investmentAction: 'BUY',
  investmentSecurityId: 'sec', investmentQuantity: 10, investmentPrice: 20, investmentCommission: 0,
  investmentForecastExchangeRate: 1,
};

async function saveWith(fields: object, props: { prefillAmount: number; prefillDate?: string | null }) {
  await act(async () => {
    render(
      <OverrideEditorDialog
        isOpen
        scheduledTransaction={{ ...trade, ...fields } as never}
        overrideDate="2031-01-05"
        categories={[]}
        accounts={[main] as never}
        onClose={vi.fn()}
        onSave={vi.fn()}
        {...props}
      />,
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
  });
  return createOverride.mock.calls[0]?.[1];
}

describe('OverrideEditorDialog opened with new figures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createOverride.mockResolvedValue({});
  });

  it('opens on the new day, and on the payment of its own slot', async () => {
    expect(
      await saveWith({ isInvestment: false, investmentAction: null }, { prefillAmount: -150, prefillDate: '2031-01-09' }),
    ).toMatchObject({ originalDate: '2031-01-05', overrideDate: '2031-01-09', amount: -150 });
  });

  it('tells a removed edit from a saved one', async () => {
    const [onSave, onDeleted] = [vi.fn(), vi.fn()];
    await act(async () => {
      render(
        <OverrideEditorDialog
          isOpen
          scheduledTransaction={{ ...trade, isInvestment: false, investmentAction: null } as never}
          overrideDate="2031-01-05"
          existingOverride={{ id: 'o1', originalDate: '2031-01-05', overrideDate: '2031-01-05', amount: -9 } as never}
          prefillAmount={-150}
          categories={[]}
          accounts={[main] as never}
          onClose={vi.fn()}
          onSave={onSave}
          onDeleted={onDeleted}
        />,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset to Default' }));
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('fills the total of a trade and lets the shares follow from its price', async () => {
    expect(await saveWith({}, { prefillAmount: -300 })).toMatchObject({
      overrideDate: '2031-01-05', investmentQuantity: 15, investmentPrice: 20,
    });
  });

  it('fills it in the currency of the security', async () => {
    expect(await saveWith({ investmentForecastExchangeRate: 1.5 }, { prefillAmount: -300 })).toMatchObject({
      investmentQuantity: 10,
    });
  });

  it('fills the amount of a dividend', async () => {
    expect(
      await saveWith(
        { investmentAction: 'DIVIDEND', investmentQuantity: null, investmentPrice: null, investmentTotalAmount: 40, amount: 40 },
        { prefillAmount: 55 },
      ),
    ).toMatchObject({ investmentTotalAmount: 55 });
  });

  it('fills no total in while the rate is not known', async () => {
    expect(await saveWith({ investmentForecastExchangeRate: null }, { prefillAmount: -300 })).toMatchObject({
      investmentQuantity: 10,
    });
  });
});
