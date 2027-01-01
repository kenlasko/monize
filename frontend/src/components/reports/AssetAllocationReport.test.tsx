import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor, within } from '@/test/render';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import type { AllocationBreakdown, AllocationBreakdownItem } from '@/types/investment';
import { AssetAllocationReport } from './AssetAllocationReport';

vi.mock('recharts', async () => (await import('@/test/recharts-mock')).rechartsMock());

const query = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(query.current),
}));

const api = vi.hoisted(() => ({ getAllocationBreakdown: vi.fn(), getInvestmentAccounts: vi.fn() }));
vi.mock('@/lib/investments', () => ({ investmentsApi: api }));

const autoRefresh = vi.hoisted(() => ({ fire: () => {} }));
vi.mock('@/hooks/useOnAutoPriceRefresh', () => ({
  useOnAutoPriceRefresh: (callback: () => void) => {
    autoRefresh.fire = callback;
  },
}));

const exportToCsv = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv-export', () => ({ exportToCsv }));
const exportToPdf = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pdf-export', () => ({ exportToPdf }));

// The donut is covered by its own tests; here only what a slice does matters.
const donutSlices = vi.hoisted(() => ({ seen: [] as unknown[] }));
vi.mock('@/components/dashboard/DonutCalloutChart', () => ({
  DonutCalloutChart: ({ slices }: { slices: { key: string; name: string; onClick?: () => void }[] }) => {
    donutSlices.seen.push(slices);
    return (
      <div data-testid="donut">
        {slices.map((s) => (
          <button key={s.key} type="button" onClick={s.onClick}>{`donut ${s.name}`}</button>
        ))}
      </div>
    );
  },
}));

const ID1 = '11111111-1111-4111-8111-111111111111';
const STORAGE_KEY = 'monize-reports-asset-allocation-accounts';

const item = (symbol: string, value: number, extra: Partial<AllocationBreakdownItem> = {}): AllocationBreakdownItem => ({
  kind: 'security',
  id: symbol,
  symbol,
  name: `${symbol} name`,
  value,
  fullValue: value,
  weightPercent: 100,
  percentageOfSlice: 50,
  percentageOfPortfolio: 10,
  ...extra,
});

const BY_CLASS: AllocationBreakdown = {
  by: 'assetClass',
  currencyCode: 'CAD',
  totalPortfolioValue: 20000,
  knownSubtotal: 20000,
  valuationComplete: true,
  slices: [
    {
      id: 'canonical:equity',
      name: 'Equities',
      symbol: null,
      key: 'equity',
      value: 10000,
      percentage: 50,
      items: [item('BAL', 6000, { fullValue: 10000, weightPercent: 60, percentageOfSlice: 60 }), item('STK', 4000)],
    },
    {
      id: 'canonical:cash',
      name: 'Cash',
      symbol: null,
      key: 'cash',
      value: 5000,
      percentage: 25,
      items: [item('C', 5000, { kind: 'cashAccount', symbol: null, name: 'Chequing' })],
    },
  ],
  unclassified: {
    id: 'other',
    name: 'Other',
    symbol: null,
    key: null,
    value: 1500,
    percentage: 7.5,
    items: [item('EQF', 1000, { reason: 'noBreakdown' })],
  },
  undrawnCashDebt: null,
  undrawnSymbols: [],
};
const BY_SECURITY: AllocationBreakdown = {
  ...BY_CLASS,
  by: 'security',
  slices: [
    {
      id: 'sec-1',
      name: 'All Equity',
      symbol: 'XEQ',
      key: null,
      value: 20000,
      percentage: 100,
      items: [item('a', 20000, { kind: 'account', symbol: null, name: 'TFSA' })],
    },
  ],
  unclassified: null,
};

async function renderReport(at = '') {
  query.current = at;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<AssetAllocationReport />);
  });
  return view;
}
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
const sliceButton = (name: RegExp) => screen.getByRole('button', { name, expanded: undefined });

describe('AssetAllocationReport', () => {
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.localStorage.clear();
    exportToCsv.mockReset();
    exportToPdf.mockReset();
    api.getInvestmentAccounts.mockReset().mockResolvedValue([]);
    api.getAllocationBreakdown
      .mockReset()
      .mockImplementation(async (by: string) => (by === 'security' ? BY_SECURITY : { ...BY_CLASS, by }));
    replaceState?.mockRestore();
    replaceState = vi.spyOn(window.history, 'replaceState');
  });

  const address = () => String(replaceState.mock.calls.at(-1)?.[2]);

  it('opens by security, with the accounts that hold each one', async () => {
    await renderReport();

    expect(api.getAllocationBreakdown).toHaveBeenCalledWith('security', undefined);
    await click(sliceButton(/^XEQ/));

    const table = screen.getByRole('table', { name: 'XEQ' });
    expect(within(table).getByText('TFSA')).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Account' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Full value' })).toBeNull();
    expect(address()).toBe('/reports/asset-allocation?view=security&slice=sec-1');
  });

  it('shows a fund with only the portion that counts, beside its full value', async () => {
    await renderReport('view=assetClass&slice=canonical:equity&accounts=all');

    const row = within(screen.getByRole('table', { name: 'Equities' })).getAllByRole('row')[1];
    expect(row).toHaveTextContent('BAL');
    expect(row).toHaveTextContent(/6,?000\.00/);
    expect(row).toHaveTextContent(/10,?000\.00/);
    expect(row).toHaveTextContent('60.0%');
  });

  it('opens a slice from the donut, and closes it from its row', async () => {
    await renderReport('view=assetClass');

    await click(screen.getByRole('button', { name: 'donut Cash' }));
    expect(screen.getByText('Chequing')).toBeInTheDocument();

    await click(sliceButton(/^Cash/));
    expect(screen.queryByText('Chequing')).toBeNull();
    expect(address()).not.toContain('slice=');
  });

  it('leaves the donut drawn as it was when a row opens', async () => {
    await renderReport('view=assetClass');
    const drawn = donutSlices.seen.at(-1);

    await click(sliceButton(/^Cash/));

    expect(screen.getByText('Chequing')).toBeInTheDocument();
    expect(donutSlices.seen.at(-1)).toBe(drawn);
  });

  it('opens Other into what is not classified, with the reason', async () => {
    await renderReport('view=assetClass&slice=other&accounts=all');

    const section = screen.getByRole('region', { name: 'Not classified' });
    expect(within(section).getByText('EQF')).toBeInTheDocument();
    expect(within(section).getByText(/No split saved/)).toBeInTheDocument();
  });

  describe('with slices folded into Other', () => {
    beforeEach(() => {
      const slices = Array.from({ length: 12 }, (_, i) => ({
        ...BY_CLASS.slices[0],
        id: `text:c${i}`,
        name: `Country ${i}`,
        key: null,
        value: 1000 - i,
        items: [item(`F${i}`, 1000 - i)],
      }));
      api.getAllocationBreakdown.mockResolvedValue({ ...BY_CLASS, by: 'country', slices });
    });

    it('opens the smaller slice a link names, inside Other', async () => {
      await renderReport('view=country&slice=text:c11&accounts=all');

      const section = screen.getByRole('region', { name: 'Smaller slices' });
      expect(within(section).getByText('F11')).toBeInTheDocument();
      expect(within(section).queryByText('F10')).toBeNull();
    });

    it('leaves Other open when a slice inside it closes, and closes both from Other', async () => {
      await renderReport('view=country&slice=text:c11&accounts=all');

      await click(sliceButton(/^Country 11/));
      expect(screen.getByRole('region', { name: 'Smaller slices' })).toBeInTheDocument();
      expect(screen.queryByText('F11')).toBeNull();

      await click(sliceButton(/^Country 11/));
      await click(sliceButton(/^Other Countries/));
      expect(screen.queryByRole('region', { name: 'Smaller slices' })).toBeNull();
    });
  });

  it('says a linked slice is gone, and opens nothing', async () => {
    await renderReport('view=assetClass&slice=canonical:crypto&accounts=all');

    expect(screen.getByRole('status')).toHaveTextContent(/no longer in the portfolio/);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('uses the accounts in a link without replacing the remembered ones', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([ID1]));

    await renderReport('view=security&accounts=all');
    expect(api.getAllocationBreakdown).toHaveBeenLastCalledWith('security', undefined);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual([ID1]);
  });

  it('uses the remembered accounts when the address names none', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([ID1]));

    await renderReport();
    expect(api.getAllocationBreakdown).toHaveBeenLastCalledWith('security', [ID1]);
  });

  it('remembers accounts picked after a link, and drops the ones in the address', async () => {
    api.getInvestmentAccounts.mockResolvedValue([
      { id: ID1, name: 'TFSA', accountType: 'INVESTMENT', accountSubType: null, isClosed: false },
    ]);
    await renderReport('view=security&accounts=all');

    await click(screen.getByRole('button', { name: /^Filter by account/ }));
    await click(screen.getByText('TFSA'));

    await waitFor(() => expect(api.getAllocationBreakdown).toHaveBeenLastCalledWith('security', [ID1]));
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual([ID1]);
    expect(address()).toBe('/reports/asset-allocation?view=security');
  });

  it('asks for no account, not every one, when a remembered rule matches none', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ accountIds: [], accountTypes: ['LOAN'] }));
    api.getInvestmentAccounts.mockResolvedValue([
      { id: ID1, name: 'TFSA', accountType: 'INVESTMENT', accountSubType: null, isClosed: false },
    ]);
    await renderReport();

    expect(api.getAllocationBreakdown).toHaveBeenLastCalledWith('security', [NO_ACCOUNT_ID]);
    expect(screen.getByRole('button', { name: /^Filter by account/ })).toHaveTextContent('No accounts');
  });

  it('asks again for another view, and keeps it in the address', async () => {
    await renderReport(`view=security&slice=sec-1&accounts=${ID1}`);

    await click(screen.getByRole('button', { name: 'By country' }));

    expect(api.getAllocationBreakdown).toHaveBeenLastCalledWith('country', [ID1]);
    expect(address()).toBe(`/reports/asset-allocation?view=country&accounts=${ID1}`);
  });

  it('never shows one view under another while the new one loads', async () => {
    await renderReport();
    let answer!: (value: AllocationBreakdown) => void;
    api.getAllocationBreakdown.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    await click(screen.getByRole('button', { name: 'By asset class' }));
    expect(screen.queryByText('XEQ')).toBeNull();
    expect(screen.getByTestId('allocation-loading')).toBeInTheDocument();

    // Back to the first view before the slow answer lands.
    await click(screen.getByRole('button', { name: 'By security' }));
    await act(async () => answer(BY_CLASS));
    expect(screen.getByText('XEQ')).toBeInTheDocument();
    expect(screen.queryByText('Equities')).toBeNull();
  });

  it('shows a failed request as an error with a retry, not an empty report', async () => {
    api.getAllocationBreakdown.mockRejectedValueOnce(new Error('down'));
    await renderReport();

    expect(screen.queryByText(/No investment holdings/)).toBeNull();
    await click(screen.getByRole('button', { name: /try again|retry/i }));
    await waitFor(() => expect(screen.getByText('XEQ')).toBeInTheDocument());
  });

  it('asks again when prices refreshed, and keeps the figures if that fails', async () => {
    await renderReport();
    api.getAllocationBreakdown.mockRejectedValueOnce(new Error('down'));

    await act(async () => autoRefresh.fire());

    expect(api.getAllocationBreakdown).toHaveBeenCalledTimes(2);
    expect(screen.getByText('XEQ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again|retry/i })).toBeNull();
  });

  it('says so when there is nothing to show', async () => {
    api.getAllocationBreakdown.mockResolvedValue({ ...BY_SECURITY, slices: [], totalPortfolioValue: 0, knownSubtotal: 0 });
    await renderReport();

    expect(screen.getByText('No investment holdings or cash to show.')).toBeInTheDocument();
  });

  it('names what is missing instead of an empty state when nothing could be priced', async () => {
    api.getAllocationBreakdown.mockResolvedValue({
      ...BY_SECURITY,
      slices: [],
      totalPortfolioValue: null,
      knownSubtotal: 0,
      valuationComplete: false,
      unpricedSymbols: ['NOP'],
    });
    await renderReport();

    expect(screen.getByText(/No price for NOP/)).toBeInTheDocument();
    expect(screen.getByText('Known Value')).toBeInTheDocument();
    expect(screen.queryByText('Total portfolio')).toBeNull();
    expect(screen.queryByTestId('donut')).toBeNull();
    expect(screen.queryByText(/No investment holdings/)).toBeNull();
  });

  it('notes a net cash debt and the short positions it leaves out', async () => {
    api.getAllocationBreakdown.mockResolvedValue({ ...BY_SECURITY, undrawnCashDebt: 500, undrawnSymbols: ['SHT'] });
    await renderReport();

    expect(screen.getByText(/net debt of .*500\.00/)).toBeInTheDocument();
    expect(screen.getByText(/not shown in this view: SHT/)).toBeInTheDocument();
  });

  it('says what to add when nothing in a view is classified', async () => {
    api.getAllocationBreakdown.mockResolvedValue({ ...BY_CLASS, by: 'country', slices: [BY_CLASS.slices[1]] });
    await renderReport('view=country');

    expect(screen.getByText(/None of these holdings has a country yet/)).toBeInTheDocument();
  });

  it('does not say nothing is classified when a fund counts as cash', async () => {
    const cash = { ...BY_CLASS.slices[1], items: [item('CSH', 5000)] };
    api.getAllocationBreakdown.mockResolvedValue({ ...BY_CLASS, slices: [cash] });
    await renderReport('view=assetClass');

    expect(screen.queryByText(/None of these holdings/)).toBeNull();
  });

  it('lists a slice worth less than nothing without drawing it', async () => {
    api.getAllocationBreakdown.mockResolvedValue({
      ...BY_CLASS,
      slices: [
        BY_CLASS.slices[0],
        { ...BY_CLASS.slices[1], id: 'canonical:crypto', key: 'crypto', name: 'Crypto', value: -200, percentage: -1, items: [item('SHT', -200, { percentageOfSlice: null })] },
      ],
    });
    await renderReport('view=assetClass&slice=canonical:crypto');

    expect(screen.queryByRole('button', { name: 'donut Crypto' })).toBeNull();
    expect(screen.getByRole('table', { name: 'Crypto' })).toHaveTextContent('SHT');
  });

  const choose = async (format: 'CSV' | 'PDF') => {
    await click(screen.getByRole('button', { name: /export/i }));
    await click(screen.getByText(new RegExp(format)));
  };

  it('exports every slice\'s items to CSV, open or not, and labels a partial result', async () => {
    api.getAllocationBreakdown.mockResolvedValue({
      ...BY_CLASS,
      totalPortfolioValue: null,
      valuationComplete: false,
      unpricedSymbols: ['NOP'],
    });
    await renderReport('view=assetClass');
    await choose('CSV');

    const [filename, headers, rows] = exportToCsv.mock.calls[0];
    expect(filename).toBe('asset-allocation');
    expect(rows.slice(0, 4).map((r: unknown[]) => [r[0], r[1], r[3]])).toEqual([
      ['Equities', 'BAL', 6000],
      ['Equities', 'STK', 4000],
      ['Cash', null, 5000],
      ['Not classified', 'EQF', 1000],
    ]);
    expect(rows[0]).toHaveLength(headers.length);
    expect(rows.slice(4).flat().join(' ')).toMatch(/No price for NOP/);
  });

  it('puts the slices and the open one\'s items in the PDF', async () => {
    await renderReport('view=assetClass&slice=canonical:equity');
    await choose('PDF');

    await waitFor(() => expect(exportToPdf).toHaveBeenCalled());
    const options = exportToPdf.mock.calls[0][0];
    expect(options.tableData.rows.map((r: unknown[]) => r[0])).toEqual(['Equities', 'Cash', 'Other Asset Classes']);
    expect(options.additionalTables).toHaveLength(1);
    expect(options.additionalTables[0].title).toBe('Equities');
    expect(options.additionalTables[0].rows).toHaveLength(2);
  });
});
