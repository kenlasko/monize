import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { useContext } from 'react';
import { CollapsingTitleContext } from '@/hooks/useCollapsingHeaderTitle';
import { DashboardHero } from './DashboardHero';
import { HeroHeadlineMaskContext, HeroPanelActiveContext } from './hero-parts';
import { useHeroMaskStore } from '@/store/heroMaskStore';
import { HERO_CYCLE_MS, HERO_PRELOAD_MS } from './useHeroCycle';

const prefs: { current: Record<string, unknown> | undefined } = { current: undefined };
const timezone = vi.hoisted(() => ({ current: undefined as string | undefined }));
vi.mock('@/store/preferencesStore', () => ({
  usePreferencesStore: (selector: (s: unknown) => unknown) =>
    selector({ preferences: { dashboardWidgetConfig: prefs.current, timezone: timezone.current } }),
}));
const uiStyle = vi.hoisted(() => ({ current: 'standard' as 'standard' | 'pebble' }));
vi.mock('@/hooks/useUiStyle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => uiStyle.current,
}));

vi.mock('./NetWorthHero', () => ({
  NetWorthHero: ({ config }: any) => (
    <div data-testid="net-worth-hero" data-range={config.range}>
      <ActiveProbe />
    </div>
  ),
}));
vi.mock('./PortfolioHero', () => ({
  PortfolioHero: ({ config }: any) => (
    <div data-testid="portfolio-hero" data-range={config.portfolioRange} data-metric={config.portfolioMetric}>
      <ActiveProbe />
    </div>
  ),
}));

/** Hoisted: the module mocks above render it. */
function ActiveProbe() {
  return (
    <>
      <span data-testid="active-probe">{String(useContext(HeroPanelActiveContext))}</span>
      <span data-testid="mask-probe">{String(useContext(HeroHeadlineMaskContext))}</span>
    </>
  );
}

function GreetingProbe() {
  return <span data-testid="greeting-collapses">{String(useContext(CollapsingTitleContext))}</span>;
}

const renderHero = (over: { hasInvestments?: boolean; accountsFailed?: boolean } = {}) =>
  render(
    <DashboardHero
      portfolioValuation={null}
      investmentAccounts={[]}
      hasInvestments={over.hasInvestments ?? true}
      accountsFailed={over.accountsFailed}
      isLoading={false}
      investmentSummaryLoading={false}
      header={<h1>Good evening, Ken</h1>}
    />,
  );

const track = () => screen.getByTestId('dashboard-hero-track');
const onPortfolio = () => track().style.transform === 'translateX(-100%)';
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

describe('DashboardHero', () => {
  beforeEach(() => {
    prefs.current = undefined;
    timezone.current = undefined;
    uiStyle.current = 'standard';
    useHeroMaskStore.setState({ maskHeadline: false });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens on net worth, holding the greeting above the track', () => {
    renderHero();
    expect(screen.getByTestId('net-worth-hero')).toHaveAttribute('data-range', '1y');
    const greeting = screen.getByRole('heading', { name: 'Good evening, Ken' });
    expect(track()).not.toContainElement(greeting);
    expect(onPortfolio()).toBe(false);
  });

  it('asks for the other set only once the first has settled and time has passed', async () => {
    renderHero();
    expect(screen.queryByTestId('portfolio-hero')).not.toBeInTheDocument();
    await advance(HERO_PRELOAD_MS);
    expect(screen.getByTestId('portfolio-hero')).toBeInTheDocument();
    expect(onPortfolio()).toBe(false);
  });

  it('slides to the other set every minute in Auto, and back', async () => {
    renderHero();
    await advance(HERO_CYCLE_MS);
    expect(onPortfolio()).toBe(true);
    expect(track().className).toContain('transition-transform');
    expect(track().className).toContain('motion-reduce:transition-none');
    await advance(HERO_CYCLE_MS);
    expect(onPortfolio()).toBe(false);
  });

  it('lets only the set on screen hand its headline to the app header', async () => {
    renderHero();
    await advance(HERO_PRELOAD_MS);
    const probeIn = (id: string) => within(screen.getByTestId(id)).getByTestId('active-probe');
    expect(probeIn('net-worth-hero')).toHaveTextContent('true');
    expect(probeIn('portfolio-hero')).toHaveTextContent('false');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show Portfolio value' }));
    });
    expect(probeIn('net-worth-hero')).toHaveTextContent('false');
    expect(probeIn('portfolio-hero')).toHaveTextContent('true');
  });

  it('masks both sets\' headlines only when this browser turned masking on, not the account', async () => {
    prefs.current = { 'dashboard-hero': { maskHeadline: true } };
    renderHero();
    await advance(HERO_PRELOAD_MS);
    expect(screen.getAllByTestId('mask-probe').map((p) => p.textContent)).toEqual(['false', 'false']);
  });

  it('hands this browser\'s masking choice to both sets', async () => {
    useHeroMaskStore.setState({ maskHeadline: true });
    renderHero();
    await advance(HERO_PRELOAD_MS);
    expect(screen.getAllByTestId('mask-probe').map((p) => p.textContent)).toEqual(['true', 'true']);
  });

  it('puts the set switcher after the greeting, off the track', () => {
    renderHero();
    const switcher = screen.getByRole('group', { name: 'Choose what the hero shows' });
    const headRow = screen.getByRole('heading', { name: 'Good evening, Ken' }).closest(
      '[data-testid="dashboard-hero-root"] > div',
    );
    expect(headRow).toContainElement(switcher);
    expect(screen.getByTestId('dashboard-hero-track')).not.toContainElement(switcher);
  });

  it('stops the greeting collapsing while the hero is on, the headline does instead', () => {
    render(
      <DashboardHero
        portfolioValuation={null}
        investmentAccounts={[]}
        hasInvestments
        isLoading={false}
        investmentSummaryLoading={false}
        header={<GreetingProbe />}
      />,
    );
    expect(screen.getByTestId('greeting-collapses')).toHaveTextContent('false');
  });

  it('makes the set off screen inert', async () => {
    renderHero();
    await advance(HERO_PRELOAD_MS);
    const panelOf = (id: string) => screen.getByTestId(id).closest('[inert]');
    expect(panelOf('portfolio-hero')).not.toBeNull();
    expect(panelOf('net-worth-hero')).toBeNull();
  });

  it('does not advance in a hidden tab', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    renderHero();
    await advance(HERO_CYCLE_MS);
    expect(onPortfolio()).toBe(false);
    hidden.mockRestore();
  });

  it('keeps the portfolio set in the cycle when the accounts request failed', () => {
    renderHero({ hasInvestments: false, accountsFailed: true });
    expect(screen.getByRole('group', { name: 'Choose what the hero shows' })).toBeInTheDocument();
  });

  it('has nothing to cycle without investments', async () => {
    renderHero({ hasInvestments: false });
    expect(screen.queryByRole('group', { name: 'Choose what the hero shows' })).not.toBeInTheDocument();
    await advance(HERO_CYCLE_MS);
    expect(screen.getByTestId('net-worth-hero')).toBeInTheDocument();
    expect(screen.queryByTestId('portfolio-hero')).not.toBeInTheDocument();
  });

  it('moves on the pager at once, and gives the new set its full minute', async () => {
    renderHero();
    await advance(HERO_CYCLE_MS - 1000);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show Portfolio value' }));
    });
    expect(onPortfolio()).toBe(true);
    expect(screen.getByRole('button', { name: 'Show Portfolio value' })).toHaveAttribute('aria-pressed', 'true');
    await advance(HERO_CYCLE_MS - 1000);
    expect(onPortfolio()).toBe(true);
    await advance(1000);
    expect(onPortfolio()).toBe(false);
  });

  it('stays on a chosen set, and still answers the pager', async () => {
    prefs.current = { 'dashboard-hero': { set: 'portfolio', portfolioRange: 'ytd', portfolioMetric: 'cagr' } };
    renderHero();
    const hero = screen.getByTestId('portfolio-hero');
    expect(hero).toHaveAttribute('data-range', 'ytd');
    expect(hero).toHaveAttribute('data-metric', 'cagr');
    expect(screen.queryByTestId('net-worth-hero')).not.toBeInTheDocument();
    await advance(HERO_CYCLE_MS * 2);
    expect(onPortfolio()).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show Net worth' }));
    });
    expect(onPortfolio()).toBe(false);
    expect(screen.getByTestId('net-worth-hero')).toBeInTheDocument();
  });

  it('does not slide into place on the first paint of a chosen portfolio', () => {
    prefs.current = { 'dashboard-hero': { set: 'portfolio' } };
    renderHero();
    expect(track().className).not.toContain('transition-transform');
  });

  it('keeps only the greeting header when switched off, whichever set was chosen', () => {
    prefs.current = { 'dashboard-hero': { enabled: false, set: 'portfolio' } };
    renderHero();
    expect(screen.getByRole('heading', { name: 'Good evening, Ken' })).toBeInTheDocument();
    expect(screen.queryByTestId('portfolio-hero')).not.toBeInTheDocument();
    expect(screen.queryByTestId('net-worth-hero')).not.toBeInTheDocument();
  });

  it.each([
    ['Pacific/Auckland', '2026-03-31T20:00:00Z', 'Next up, today'],
    ['America/Los_Angeles', '2026-04-01T03:00:00Z', 'Next up, tomorrow'],
    ['UTC', '2026-03-31T20:00:00Z', 'Next up, tomorrow'],
  ])('%s dates the next scheduled bill from the user day', (tz, instant, heading) => {
    vi.setSystemTime(new Date(instant));
    timezone.current = tz;
    uiStyle.current = 'pebble';
    render(
      <DashboardHero
        portfolioValuation={null}
        investmentAccounts={[]}
        hasInvestments={false}
        isLoading={false}
        investmentSummaryLoading={false}
        header={<h1>Hi</h1>}
        scheduledTransactions={[
          { id: 'st-1', name: 'Rent', amount: -100, currencyCode: 'USD', nextDueDate: '2026-04-01', frequency: 'MONTHLY', isActive: true, autoPost: false, futureOverrides: [] } as never,
        ]}
      />,
    );
    expect(screen.getByText(heading)).toBeInTheDocument();
  });
});
