import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  beginReportReturn,
  forgetReportValue,
  isReportPath,
  noteRouteChange,
  markReportDrillDown,
  rememberReportValue,
  resetReportReturn,
  restoredReportValue,
  takeReportScrollRestore,
  useReportReturnStore,
} from './reportReturnStore';

const REPORT = '/reports/monthly-category-breakdown';

function goTo(href: string) {
  window.history.pushState({}, '', href);
}

describe('reportReturnStore', () => {
  beforeEach(() => {
    resetReportReturn();
    goTo('/');
  });
  afterEach(() => resetReportReturn());

  it('names only the pages under /reports/ as reports', () => {
    expect(isReportPath(REPORT)).toBe(true);
    expect(isReportPath('/reports/custom/abc')).toBe(true);
    expect(isReportPath('/reports')).toBe(false);
    expect(isReportPath('/transactions')).toBe(false);
    expect(isReportPath(null)).toBe(false);
  });

  it('keeps the report as the way back when its drill-down opens Transactions', () => {
    goTo(`${REPORT}?view=table`);
    markReportDrillDown();
    goTo('/transactions?categoryId=c1');
    noteRouteChange(REPORT, '/transactions');
    expect(useReportReturnStore.getState().origin).toMatchObject({
      href: `${REPORT}?view=table`,
      path: REPORT,
      scrollY: 0,
    });
  });

  it('offers no way back when Transactions is reached without a drill-down mark (the menu, a shortcut)', () => {
    noteRouteChange(REPORT, '/transactions');
    expect(useReportReturnStore.getState().origin).toBeNull();
  });

  it('offers no way back when Transactions is reached from a page that is not a report', () => {
    goTo(REPORT);
    markReportDrillDown();
    noteRouteChange(REPORT, '/dashboard');
    noteRouteChange('/dashboard', '/transactions');
    expect(useReportReturnStore.getState().origin).toBeNull();
  });

  it('forgets the way back once the reader goes anywhere else, so a later visit has none', () => {
    goTo(REPORT);
    markReportDrillDown();
    noteRouteChange(REPORT, '/transactions');
    expect(useReportReturnStore.getState().origin).not.toBeNull();
    noteRouteChange('/transactions', '/accounts');
    expect(useReportReturnStore.getState().origin).toBeNull();
    noteRouteChange('/accounts', '/transactions');
    expect(useReportReturnStore.getState().origin).toBeNull();
  });

  it('ignores a mark made off a report page', () => {
    goTo('/dashboard');
    markReportDrillDown();
    noteRouteChange('/dashboard', '/transactions');
    expect(useReportReturnStore.getState().origin).toBeNull();
  });

  it('reads the settings mounted at the drill-down back only while that report is being restored', () => {
    const view = Symbol('view');
    rememberReportValue(view, 'view', 'table');
    expect(restoredReportValue('view')).toEqual({ found: false });

    goTo(REPORT);
    markReportDrillDown();
    // A change after the drill-down is not what the reader left.
    rememberReportValue(view, 'view', 'chart');
    forgetReportValue(view);
    noteRouteChange(REPORT, '/transactions');
    expect(beginReportReturn(true)).toBe(REPORT);
    noteRouteChange('/transactions', REPORT);

    expect(restoredReportValue('view')).toEqual({ found: true, value: 'table' });
    expect(restoredReportValue('missing')).toEqual({ found: false });

    // Leaving the restored report ends the restore.
    noteRouteChange(REPORT, '/reports');
    expect(restoredReportValue('view')).toEqual({ found: false });
  });

  it('snapshots only the settings still mounted at the drill-down', () => {
    const gone = Symbol('gone');
    rememberReportValue(gone, 'gone', 1);
    forgetReportValue(gone);
    goTo(REPORT);
    markReportDrillDown();
    noteRouteChange(REPORT, '/transactions');
    beginReportReturn(true);
    expect(restoredReportValue('gone')).toEqual({ found: false });
  });

  it('hands the scroll position to the button return once, and never to a Back', () => {
    goTo(REPORT);
    window.scrollY = 640;
    markReportDrillDown();
    window.scrollY = 0;
    noteRouteChange(REPORT, '/transactions');

    beginReportReturn(true);
    noteRouteChange('/transactions', REPORT);
    expect(takeReportScrollRestore(REPORT)).toBe(640);
    expect(takeReportScrollRestore(REPORT)).toBeNull();

    goTo(REPORT);
    markReportDrillDown();
    noteRouteChange(REPORT, '/transactions');
    beginReportReturn(false);
    noteRouteChange('/transactions', REPORT);
    expect(takeReportScrollRestore(REPORT)).toBeNull();
  });

  it('has nothing to return to without an origin', () => {
    expect(beginReportReturn(true)).toBeNull();
    expect(useReportReturnStore.getState().restoring).toBeNull();
  });
});
