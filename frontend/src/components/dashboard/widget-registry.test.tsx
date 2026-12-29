import { isValidElement } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import {
  DASHBOARD_WIDGETS,
  DEFAULT_DASHBOARD_WIDGET_IDS,
  delegateDashboardWidgets,
  nextWidgetInstanceKey,
  resolveDashboardWidgetInstances,
  resolveDashboardWidgets,
  widgetInstanceKey,
  widgetOfInstanceKey,
  type DashboardWidgetContext,
} from './widget-registry';
import { WIDGET_HEIGHTS } from './dashboard-layout';

describe('widget-registry', () => {
  it('default layout matches the pre-customization dashboard', () => {
    expect(DEFAULT_DASHBOARD_WIDGET_IDS).toEqual([
      'favourite-accounts',
      'upcoming-bills',
      'top-movers',
      'portfolio-value',
      'net-worth',
      'assets-liabilities',
      'expenses-pie',
      'income-expenses',
      'budget-status',
      'insights',
    ]);
  });

  it('favourite-reports is registered but not part of the default layout', () => {
    const def = DASHBOARD_WIDGETS.find((w) => w.id === 'favourite-reports');
    expect(def).toBeDefined();
    expect(def!.defaultEnabled).toBe(false);
  });

  it('registers the retirement plans widget as opt-in and never for a delegate', () => {
    const def = DASHBOARD_WIDGETS.find((w) => w.id === 'retirement-plans');
    expect(def).toBeDefined();
    expect(def!.defaultEnabled).toBe(false);
    // No delegateVisible: delegateDashboardWidgets never offers it, whatever the grants.
    expect(def!.delegateVisible).toBeUndefined();
  });

  it('registers the warranties widget as opt-in, visible to a delegate only with the section', () => {
    const def = DASHBOARD_WIDGETS.find((w) => w.id === 'warranties-expiring');
    expect(def).toBeDefined();
    expect(def!.defaultEnabled).toBe(false);
    expect(def!.delegateVisible).toBeDefined();
    expect(def!.delegateVisible!(null)).toBe(false);
  });

  it('registers the deliveries widget as opt-in and never for a delegate', () => {
    const def = DASHBOARD_WIDGETS.find((w) => w.id === 'deliveries');
    expect(def).toBeDefined();
    expect(def!.defaultEnabled).toBe(false);
    expect(def!.delegateVisible).toBeUndefined();
  });

  it('registers the cash flow forecast right after Upcoming Bills, and not for delegates', () => {
    const ids = DASHBOARD_WIDGETS.map((w) => w.id);
    expect(ids.indexOf('cash-flow-forecast')).toBe(ids.indexOf('upcoming-bills') + 1);
    const def = DASHBOARD_WIDGETS.find((w) => w.id === 'cash-flow-forecast')!;
    expect(def.delegateVisible).toBeUndefined();
  });

  it.each([
    'portfolio-value',
    'credit-utilization-accounts',
    'credit-utilization-total',
    'sector-weightings',
    'security-type-allocation',
    'geographic-allocation',
  ] as const)('%s shows a load failure, and does not hide, when the accounts request failed', (id) => {
    const def = DASHBOARD_WIDGETS.find((w) => w.id === id)!;
    // Failed accounts leave hasInvestments/hasSecurities unknown (false).
    const ctx = {
      accountsFailed: true,
      isLoading: false,
      hasInvestments: false,
      hasSecurities: false,
    } as unknown as Parameters<typeof def.render>[0];
    expect(def.shouldRender?.(ctx) ?? true).toBe(true);
    render(<>{def.render(ctx, def.id)}</>);
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load your accounts/);
  });

  it('keeps Top Movers\' own gate and the title link of a replaced widget on a failed accounts call', () => {
    const movers = DASHBOARD_WIDGETS.find((w) => w.id === 'top-movers')!;
    const ctx = { accountsFailed: true, isLoading: false, hasInvestments: false, hasSecurities: false } as unknown as Parameters<typeof movers.render>[0];
    expect(movers.shouldRender!(ctx)).toBe(false);
    const withSecurities = { ...ctx, hasSecurities: true } as typeof ctx;
    expect(movers.shouldRender!(withSecurities)).toBe(true);
    render(<>{movers.render(withSecurities, movers.id)}</>);
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load your accounts/);
    render(<>{DASHBOARD_WIDGETS.find((w) => w.id === 'portfolio-value')!.render(ctx, 'portfolio-value')}</>);
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toContain('/reports/portfolio-value');
  });

  it('every widget declares a valid minWidth and defaultHeight', () => {
    expect(DASHBOARD_WIDGETS).toHaveLength(28);
    for (const w of DASHBOARD_WIDGETS) {
      expect(['third', 'half'], w.id).toContain(w.minWidth);
      expect([...WIDGET_HEIGHTS], w.id).toContain(w.defaultHeight);
    }
  });

  describe('resolveDashboardWidgets', () => {
    it('returns the default layout for an empty or missing preference', () => {
      expect(resolveDashboardWidgets(undefined).map((w) => w.id)).toEqual(
        DEFAULT_DASHBOARD_WIDGET_IDS,
      );
      expect(resolveDashboardWidgets(null).map((w) => w.id)).toEqual(
        DEFAULT_DASHBOARD_WIDGET_IDS,
      );
      expect(resolveDashboardWidgets([]).map((w) => w.id)).toEqual(
        DEFAULT_DASHBOARD_WIDGET_IDS,
      );
    });

    it('returns the stored widgets in stored order', () => {
      const resolved = resolveDashboardWidgets(['insights', 'favourite-reports', 'net-worth']);
      expect(resolved.map((w) => w.id)).toEqual(['insights', 'favourite-reports', 'net-worth']);
    });

    it('drops repeated stored ids, keeping the first', () => {
      expect(
        resolveDashboardWidgets(['net-worth', 'net-worth', 'expenses-pie', 'net-worth']).map((w) => w.id),
      ).toEqual(['net-worth', 'expenses-pie']);
    });

    it('drops unknown ids and falls back to the default when none survive', () => {
      expect(
        resolveDashboardWidgets(['unknown-widget', 'net-worth']).map((w) => w.id),
      ).toEqual(['net-worth']);
      expect(resolveDashboardWidgets(['unknown-widget']).map((w) => w.id)).toEqual(
        DEFAULT_DASHBOARD_WIDGET_IDS,
      );
    });
  });

  describe('widget copies', () => {
    it('lets only the widgets with their own settings repeat', () => {
      expect(DASHBOARD_WIDGETS.filter((w) => w.repeatable).map((w) => w.id).sort()).toEqual(
        [
          'assets-liabilities',
          'cash-flow-forecast',
          'cash-flow-sankey',
          'credit-utilization-accounts',
          'credit-utilization-total',
          'expenses-pie',
          'geographic-allocation',
          'income-by-source',
          'income-expenses',
          'monthly-spending-trend',
          'net-worth',
          'portfolio-value',
          'recurring-expenses',
          'retirement-plans',
          'sector-weightings',
          'security-type-allocation',
          'spending-by-payee',
          'weekend-weekday',
        ],
      );
    });

    it('no widget id holds the copy separator', () => {
      expect(DASHBOARD_WIDGETS.filter((w) => w.id.includes('--'))).toEqual([]);
    });

    it('hands each repeatable widget the key of the copy it draws', () => {
      // Without it every copy would read and write the first copy's settings.
      const ctx = { accounts: [], accountsWithClosed: [], netWorthData: [], scheduledTransactions: [] } as unknown as DashboardWidgetContext;
      for (const w of DASHBOARD_WIDGETS.filter((d) => d.repeatable)) {
        const key = widgetInstanceKey(w.id, 2);
        const element = w.render(ctx, key);
        expect(isValidElement(element), w.id).toBe(true);
        expect((element as { props: { widgetId?: string } }).props.widgetId, w.id).toBe(key);
      }
    });

    it('keys the first copy by the bare id and later ones with a copy number', () => {
      expect(widgetInstanceKey('net-worth')).toBe('net-worth');
      expect(widgetInstanceKey('net-worth', 1)).toBe('net-worth');
      expect(widgetInstanceKey('net-worth', 3)).toBe('net-worth--3');
    });

    it('reads the widget an instance key names, and nothing for a malformed or unrepeatable copy', () => {
      expect(widgetOfInstanceKey('net-worth')?.id).toBe('net-worth');
      expect(widgetOfInstanceKey('net-worth--2')?.id).toBe('net-worth');
      expect(widgetOfInstanceKey('net-worth--12')?.id).toBe('net-worth');
      expect(widgetOfInstanceKey('insights')?.id).toBe('insights');
      for (const bad of ['insights--2', 'net-worth--1', 'net-worth--0', 'net-worth--02', 'net-worth--', 'net-worth--x', 'nope', 'nope--2', 'dashboard-hero']) {
        expect(widgetOfInstanceKey(bad), bad).toBeNull();
      }
    });

    it('picks the bare id while it is free, else the lowest copy number nothing holds', () => {
      expect(nextWidgetInstanceKey('net-worth', ['insights'])).toBe('net-worth');
      // A removed first copy comes back under its own key, with the settings it kept.
      expect(nextWidgetInstanceKey('net-worth', ['net-worth--2'], ['net-worth'])).toBe('net-worth');
      expect(nextWidgetInstanceKey('net-worth', ['net-worth'])).toBe('net-worth--2');
      expect(nextWidgetInstanceKey('net-worth', ['net-worth', 'net-worth--3'])).toBe('net-worth--2');
      // A stored slice of a removed copy is never inherited by a new one.
      expect(nextWidgetInstanceKey('net-worth', ['net-worth'], ['net-worth--2'])).toBe('net-worth--3');
      expect(nextWidgetInstanceKey('insights', ['insights'])).toBeNull();
    });

    it('resolves a stored list of copies with their keys', () => {
      expect(
        resolveDashboardWidgetInstances(['net-worth', 'net-worth--2', 'net-worth--2', 'insights--2']).map((i) => [
          i.key,
          i.widget.id,
        ]),
      ).toEqual([
        ['net-worth', 'net-worth'],
        ['net-worth--2', 'net-worth'],
      ]);
    });
  });

  describe('delegateDashboardWidgets', () => {
    const grants = (bills: boolean, warranties = false) => ({
      bills,
      investments: false,
      budgets: false,
      reports: false,
      ai: false,
      warranties,
    });

    it('shows only Favourite Accounts without the bills grant', () => {
      expect(delegateDashboardWidgets(null).map((w) => w.id)).toEqual(['favourite-accounts']);
      expect(delegateDashboardWidgets(grants(false)).map((w) => w.id)).toEqual([
        'favourite-accounts',
      ]);
    });

    it('adds Upcoming Bills with the bills grant', () => {
      expect(delegateDashboardWidgets(grants(true)).map((w) => w.id)).toEqual([
        'favourite-accounts',
        'upcoming-bills',
      ]);
    });

    it('adds Warranties Expiring with the warranties grant', () => {
      expect(delegateDashboardWidgets(grants(false, true)).map((w) => w.id)).toEqual([
        'favourite-accounts',
        'warranties-expiring',
      ]);
    });
  });

  it('makes room in Upcoming Bills for as many bills as there are favourite cards, a pair counted once', () => {
    const half = (id: string, accountSubType: string, linkedAccountId: string) => ({
      id, accountType: 'INVESTMENT', accountSubType, linkedAccountId, isFavourite: true, isClosed: false,
    });
    const bills = DASHBOARD_WIDGETS.find((widget) => widget.id === 'upcoming-bills')!;
    const drawn = bills.render(
      {
        accounts: [half('main', 'INVESTMENT_BROKERAGE', 'cash'), half('cash', 'INVESTMENT_CASH', 'main')],
      } as unknown as Parameters<typeof bills.render>[0],
      'upcoming-bills',
    ) as React.ReactElement<{ maxItems: number }>;
    expect(drawn.props.maxItems).toBe(3);
  });

  it('gates the securities widgets on data, not the rest', () => {
    const ctx = { isLoading: false, hasSecurities: false, hasInvestments: false } as Parameters<
      NonNullable<(typeof DASHBOARD_WIDGETS)[number]['shouldRender']>
    >[0];
    // Investment chart widgets are hidden until the user has investments.
    const investmentGated = new Set([
      'portfolio-value',
      'sector-weightings',
      'security-type-allocation',
      'geographic-allocation',
    ]);
    for (const w of DASHBOARD_WIDGETS) {
      const rendered = !w.shouldRender || w.shouldRender(ctx);
      if (w.id === 'top-movers' || w.id === 'favourite-securities') {
        expect(rendered).toBe(false);
        expect(w.shouldRender!({ ...ctx, isLoading: true })).toBe(true);
        expect(w.shouldRender!({ ...ctx, hasSecurities: true })).toBe(true);
      } else if (investmentGated.has(w.id)) {
        expect(rendered).toBe(false);
        expect(w.shouldRender!({ ...ctx, isLoading: true })).toBe(true);
        expect(w.shouldRender!({ ...ctx, hasInvestments: true })).toBe(true);
      } else {
        expect(rendered).toBe(true);
      }
    }
  });

  it('registers all report-derived widgets as opt-in (not in the default layout)', () => {
    const reportWidgetIds = [
      'spending-by-payee',
      'monthly-spending-trend',
      'income-by-source',
      'credit-utilization-accounts',
      'credit-utilization-total',
      'sector-weightings',
      'security-type-allocation',
      'geographic-allocation',
      'recurring-expenses',
      'weekend-weekday',
      'cash-flow-sankey',
      'cash-flow-forecast',
    ];
    for (const id of reportWidgetIds) {
      const def = DASHBOARD_WIDGETS.find((w) => w.id === id);
      expect(def, `widget ${id} should be registered`).toBeDefined();
      expect(def!.defaultEnabled).toBe(false);
      expect(DEFAULT_DASHBOARD_WIDGET_IDS).not.toContain(id);
    }
  });
});
