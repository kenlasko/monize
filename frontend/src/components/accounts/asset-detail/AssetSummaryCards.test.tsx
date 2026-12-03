import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { AssetSummaryCards } from './AssetSummaryCards';
import type { Account } from '@/types/account';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (a: number) => `$${a.toFixed(2)}`,
      formatPercent: (a: number) => `${a.toFixed(2)}%`,
    }),
  };
});vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD', formatDate: (d: Date) => `${d.getFullYear()}` }),
}));

function makeAsset(overrides: Partial<Account> = {}): Account {
  return {
    id: 'asset-1',
    accountType: 'ASSET',
    name: 'House',
    currencyCode: 'CAD',
    openingBalance: 100000,
    currentBalance: 120000,
    dateAcquired: null,
    assetCategoryId: null,
    ...overrides,
  } as Account;
}

describe('AssetSummaryCards', () => {
  it('renders value, purchase, and appreciation', () => {
    render(<AssetSummaryCards account={makeAsset()} categoryName="Real Estate" />);
    expect(screen.getByText('$120000.00')).toBeInTheDocument();
    expect(screen.getByText('$100000.00')).toBeInTheDocument();
    expect(screen.getByText('$20000.00')).toBeInTheDocument(); // appreciation
    expect(screen.getByText('Real Estate')).toBeInTheDocument();
  });

  it('shows Not set for annualized without an acquisition date', () => {
    render(<AssetSummaryCards account={makeAsset()} categoryName={null} />);
    // Annualized + Category both "Not set".
    expect(screen.getAllByText('Not set').length).toBeGreaterThanOrEqual(2);
  });
});

describe('AssetSummaryCards: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  // Acquired 2026-04-02: the annualized figure needs a month of holding, which
  // the user's 2 May reaches and the UTC 1 May does not.
  it.each([
    ['Pacific/Auckland', 0],
    ['UTC', 1],
  ])('%s measures the holding period to the user today', (timezone, notSet) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-01T20:00:00Z'));
    usePreferencesStore.setState({ preferences: { timezone } as never });
    render(
      <AssetSummaryCards account={makeAsset({ dateAcquired: '2026-04-02' })} categoryName="Real Estate" />,
    );
    expect(screen.queryAllByText('Not set')).toHaveLength(notSet);
  });
});
