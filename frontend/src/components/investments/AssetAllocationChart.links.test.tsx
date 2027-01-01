import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@/test/render';
import type { AssetAllocation } from '@/types/investment';
import { AssetAllocationChart } from './AssetAllocationChart';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push }),
}));

const api = vi.hoisted(() => ({
  getAllocationByTag: vi.fn(),
  getCountryWeightings: vi.fn(),
  getAssetClassWeightings: vi.fn(),
  getPortfolioTagSummary: vi.fn(),
  getAllocationByTagKey: vi.fn(),
}));
vi.mock('@/lib/investments', () => ({ investmentsApi: api }));

vi.mock('@/components/dashboard/DonutCalloutChart', () => ({
  DonutCalloutChart: ({ slices }: { slices: { key: string; name: string; onClick?: () => void }[] }) =>
    slices.map((s) =>
      s.onClick ? (
        <button key={s.key} type="button" onClick={s.onClick}>{`slice ${s.name}`}</button>
      ) : (
        <span key={s.key}>{`inert ${s.name}`}</span>
      ),
    ),
}));

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const weightings = (items: object[]) => ({
  items: items.map((i) => ({ directValue: 0, etfValue: 0, totalValue: 60, percentage: 60, ...i })),
  totalPortfolioValue: 100,
  totalDirectValue: 0,
  totalEtfValue: 0,
  unclassifiedValue: 40,
  unclassifiedPercentage: 40,
});
const security = (id: string, symbol: string) =>
  ({ securityId: id, name: symbol, symbol, type: 'security', value: 10, percentage: 5 }) as const;
const CASH = { name: 'Cash', symbol: null, type: 'cash', value: 10, percentage: 5 } as const;

async function renderChart(allocation: AssetAllocation['allocation'], accountIds: string[] = []) {
  await act(async () => {
    render(
      <AssetAllocationChart
        allocation={{ allocation: [...allocation], totalValue: 100 }}
        isLoading={false}
        accountIds={accountIds}
      />,
    );
  });
}
const click = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })));

describe('AssetAllocationChart links to the report', () => {
  beforeEach(() => {
    push.mockReset();
    api.getPortfolioTagSummary.mockResolvedValue({ keys: [], hasTaggedHoldings: true });
    api.getAllocationByTag.mockResolvedValue({ allocation: [{ ...CASH }, { ...security('s1', 'AI'), type: 'tag' }], totalValue: 100 });
    api.getCountryWeightings.mockResolvedValue(weightings([{ id: 'text:canada', country: 'Canada', countryKey: null }]));
    api.getAssetClassWeightings.mockResolvedValue(
      weightings([{ id: 'canonical:equity', assetClass: 'Equities', assetClassKey: 'equity' }]),
    );
  });

  it('opens the clicked security, for all accounts by name', async () => {
    await renderChart([security('s1', 'XEQ'), CASH]);

    await click('slice XEQ');
    expect(push).toHaveBeenLastCalledWith('/reports/asset-allocation?view=security&slice=s1&accounts=all');
    await click('slice Cash');
    expect(push).toHaveBeenLastCalledWith('/reports/asset-allocation?view=security&slice=cash&accounts=all');
  });

  it('opens Other for the securities it folded', async () => {
    await renderChart(Array.from({ length: 13 }, (_, i) => security(`s${i}`, `S${i}`)));

    await click('slice Other (3)');
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining('slice=other'));
  });

  it('opens the class or country, for the accounts the page shows', async () => {
    await renderChart([security('s1', 'XEQ')], [ID1, ID2]);

    await click('By asset class');
    await click('slice Equities');
    expect(new URL(push.mock.lastCall![0], 'http://x').searchParams.toString()).toBe(
      new URLSearchParams({ view: 'assetClass', slice: 'canonical:equity', accounts: `${ID1},${ID2}` }).toString(),
    );

    await click('By country');
    await click('slice Other Countries');
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining('view=country&slice=other'));
  });

  it('leaves the tag view inert, whose slices overlap', async () => {
    await renderChart([security('s1', 'XEQ')]);

    await click('By tag');
    expect(screen.getByText('inert AI')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^slice/ })).toBeNull();
  });

  it('leaves a slice inert when an older server sent no id for it', async () => {
    await renderChart([{ ...security('s1', 'XEQ'), securityId: undefined }]);

    expect(screen.getByText('inert XEQ')).toBeInTheDocument();
  });
});
