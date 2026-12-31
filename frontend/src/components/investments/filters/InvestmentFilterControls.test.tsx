import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import {
  EMPTY_CASH_FILTERS,
  type BrokerageFilterValues,
  type CashFilterValues,
} from '@/lib/investment-register-filters';
import { savedFiltersApi } from '@/lib/saved-filters';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { BrokerageFilterControls } from './BrokerageFilterControls';
import { CashFilterControls } from './CashFilterControls';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const SECURITIES = [
  { id: 'aapl', symbol: 'AAPL', name: 'Apple Inc' },
  { id: 'msft', symbol: 'MSFT', name: 'Microsoft Corp' },
];
const OPTIONS = {
  payees: [{ id: 'payroll', name: 'Payroll' }],
  categories: [
    { id: 'bills', name: 'Bills', parentId: null },
    { id: 'cell', name: 'Cell Phone', parentId: 'bills' },
  ],
};

let trades: BrokerageFilterValues;
function Trades({
  initial = {},
  actions = ['BUY', 'SELL'],
  ...rest
}: {
  initial?: BrokerageFilterValues;
  actions?: string[];
  searchInterpretation?: Parameters<typeof BrokerageFilterControls>[0]['searchInterpretation'];
}) {
  const [value, setValue] = useState(initial);
  return (
    <BrokerageFilterControls
      value={value}
      onChange={(next) => {
        trades = next;
        setValue(next);
      }}
      securities={SECURITIES}
      actions={actions}
      matching={2}
      {...rest}
    />
  );
}

let cash: CashFilterValues;
function Cash({ initial = {}, ...rest }: {
  initial?: Partial<CashFilterValues>;
  searchInterpretation?: Parameters<typeof CashFilterControls>[0]['searchInterpretation'];
}) {
  const [value, setValue] = useState({ ...EMPTY_CASH_FILTERS, ...initial });
  return (
    <CashFilterControls
      value={value}
      onChange={(next) => {
        cash = next;
        setValue(next);
      }}
      options={OPTIONS}
      matching={2}
      {...rest}
    />
  );
}

const openSection = (section: string) => useFilterPanelStore.setState({ open: true, sections: [section] });
const panel = () => within(screen.getByRole('region', { name: 'Filters' }));
const chips = () => {
  const list = screen.queryByRole('list', { name: /filters? applied/ });
  return list ? Array.from(list.children, (chip) => chip.textContent) : [];
};
const box = () => screen.getByRole('combobox', { name: 'Search' });
const typeFilter = (text: string) => {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: text } });
};

beforeEach(() => {
  useFilterPanelStore.setState({ open: false, sections: [] });
  // Read once a filter is on; a test that needs the answer gives one.
  vi.mocked(savedFiltersApi.getAll).mockReturnValue(new Promise(() => {}));
});

describe('BrokerageFilterControls', () => {
  it('says every filter in words, one chip each', () => {
    render(
      <Trades
        initial={{
          securityIds: ['aapl', 'msft'],
          action: 'SELL',
          timePeriod: 'last_month',
          needsChargeReview: true,
        }}
      />,
    );
    expect(chips()).toEqual([
      'Fees/Taxes: To review',
      'Symbol: AAPL +1',
      'Action: Sell',
      'Date: Last Month',
    ]);
  });

  it('offers each security with its name, several at once, and none sends no list', () => {
    openSection('symbol');
    render(<Trades />);
    fireEvent.click(panel().getByRole('checkbox', { name: 'MSFT - Microsoft Corp' }));
    fireEvent.click(panel().getByRole('checkbox', { name: 'AAPL - Apple Inc' }));
    expect(trades.securityIds).toEqual(['msft', 'aapl']);
    fireEvent.click(panel().getByRole('checkbox', { name: 'MSFT - Microsoft Corp' }));
    fireEvent.click(panel().getByRole('checkbox', { name: 'AAPL - Apple Inc' }));
    expect(trades.securityIds).toBeUndefined();
  });

  const actionsOffered = () =>
    within(panel().getByRole('group', { name: 'Action' }))
      .getAllByRole('button')
      .map((button) => button.textContent);

  it('offers only the actions in use, and one is chosen at a time', () => {
    openSection('action');
    render(<Trades />);
    expect(actionsOffered()).toEqual(['All Actions', 'Buy', 'Sell']);
    fireEvent.click(panel().getByRole('button', { name: 'Sell' }));
    expect(trades.action).toBe('SELL');
    fireEvent.click(panel().getByRole('button', { name: 'All Actions' }));
    expect(trades.action).toBeUndefined();
  });

  it('offers every action when it has not been told which are in use', () => {
    // Empty means "no information" -- still loading, or the lookup failed --
    // and a picker that empties itself on that is worse than one offering too
    // much.
    openSection('action');
    render(<Trades actions={[]} />);
    expect(actionsOffered().length).toBeGreaterThan(10);
  });

  it('keeps offering an action that is already filtering the list', async () => {
    openSection('action');
    await act(async () => {
      render(<Trades actions={['BUY']} initial={{ action: 'SPLIT' }} />);
    });
    expect(panel().getByRole('button', { name: 'Split', pressed: true })).toBeInTheDocument();
  });

  it('turns a typed symbol or action into its filter', () => {
    render(<Trades />);
    typeFilter('micro');
    fireEvent.click(screen.getByRole('option', { name: /MSFT/ }));
    typeFilter('sell');
    fireEvent.click(screen.getByRole('option', { name: /^Sell/ }));
    expect(trades).toMatchObject({ securityIds: ['msft'], action: 'SELL', search: '' });
  });

  it('offers the investment search syntax, and an example fills the box', () => {
    render(<Trades />);
    fireEvent.click(screen.getByRole('button', { name: 'Search syntax' }));
    expect(screen.queryByRole('button', { name: 'payee:costco' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'has:fees' }));
    expect(box()).toHaveValue('has:fees');
  });

  it('says how the server read the applied search', () => {
    render(
      <Trades
        initial={{ search: 'has:fees' }}
        searchInterpretation={{
          terms: [{ field: 'has', op: 'eq', value: 'fees', negated: false, raw: 'has:fees' }],
        }}
      />,
    );
    expect(screen.getByText('Has fees')).toBeInTheDocument();
  });

  it('saves the trades filters apart from the cash ones, a period by its name', async () => {
    vi.mocked(savedFiltersApi.getAll).mockResolvedValue([]);
    vi.mocked(savedFiltersApi.create).mockImplementation(async (data) => ({
      ...data,
      id: 'n',
      createdAt: '',
      updatedAt: '',
    }));
    render(
      <Trades
        initial={{ action: 'SELL', timePeriod: 'last_month', startDate: '2026-11-01', endDate: '2026-11-30' }}
      />,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Saved filters/ })));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Sales' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(savedFiltersApi.create).toHaveBeenCalledWith({
        surface: 'investmentTrades',
        name: 'Sales',
        filters: { action: 'SELL', timePeriod: 'last_month' },
      }),
    );
  });
});

describe('CashFilterControls', () => {
  it('says every filter in words, a sub-category under its parent', () => {
    render(
      <Cash initial={{ categoryIds: ['cell'], payeeIds: ['payroll'], timePeriod: 'last_month' }} />,
    );
    expect(chips()).toEqual([
      'Date: Last Month',
      'Category: Bills: Cell Phone',
      'Payee: Payroll',
    ]);
  });

  it('offers the payees and categories it was given', async () => {
    openSection('payee');
    render(<Cash />);
    await act(async () => {
      fireEvent.click(panel().getByRole('checkbox', { name: 'Payroll' }));
    });
    expect(cash).toEqual({ ...EMPTY_CASH_FILTERS, payeeIds: ['payroll'] });

    act(() => openSection('category'));
    expect(panel().getByRole('checkbox', { name: 'Cell Phone (Bills)' })).toBeInTheDocument();
  });

  it('clears everything at once, and brings it back', () => {
    render(<Cash initial={{ payeeIds: ['payroll'], search: 'x' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(cash).toEqual(EMPTY_CASH_FILTERS);
    expect(box()).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(cash).toEqual({ ...EMPTY_CASH_FILTERS, payeeIds: ['payroll'], search: 'x' });
  });

  it('offers the Transactions search syntax, and says how a search was read', () => {
    render(
      <Cash
        initial={{ search: 'has:memo' }}
        searchInterpretation={{
          terms: [{ field: 'has', op: 'eq', value: 'memo', negated: false, raw: 'has:memo' }],
        }}
      />,
    );
    expect(screen.getByText('Has a memo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search syntax' }));
    expect(screen.getByRole('button', { name: 'payee:costco' })).toBeInTheDocument();
  });
});
