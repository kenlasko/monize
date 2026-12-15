import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { renderHook } from '@/test/render';
import { useReportState } from './useReportState';
import {
  beginReportReturn,
  noteRouteChange,
  markReportDrillDown,
  resetReportReturn,
} from '@/store/reportReturnStore';

const REPORT = '/reports/cash-flow';

/** The drill-down is marked while the report is mounted; the route moves after. */
function drillDownAndBack(viaButton: boolean) {
  noteRouteChange(REPORT, '/transactions');
  beginReportReturn(viaButton);
  noteRouteChange('/transactions', REPORT);
}

describe('useReportState', () => {
  beforeEach(() => {
    resetReportReturn();
    window.history.pushState({}, '', REPORT);
  });
  afterEach(() => resetReportReturn());

  it('starts from its initial value on an ordinary mount', () => {
    const { result } = renderHook(() => useReportState('tag', 'none'));
    expect(result.current[0]).toBe('none');
  });

  it('restores the value the reader left after the way back from Transactions', () => {
    const first = renderHook(() => useReportState('tag', 'none'));
    act(() => first.result.current[1]('cost-centre'));
    markReportDrillDown();
    first.unmount();

    drillDownAndBack(true);
    const second = renderHook(() => useReportState('tag', 'none'));
    expect(second.result.current[0]).toBe('cost-centre');
  });

  it('restores on the browser Back too', () => {
    const first = renderHook(() => useReportState('view', 'bar'));
    act(() => first.result.current[1]('table'));
    markReportDrillDown();
    first.unmount();

    drillDownAndBack(false);
    expect(renderHook(() => useReportState('view', 'bar')).result.current[0]).toBe('table');
  });

  it('starts from the default when the report is reopened from the menu', () => {
    const first = renderHook(() => useReportState('tag', 'none'));
    act(() => first.result.current[1]('cost-centre'));
    markReportDrillDown();
    first.unmount();
    noteRouteChange(REPORT, '/reports');
    noteRouteChange('/reports', REPORT);
    expect(renderHook(() => useReportState('tag', 'none')).result.current[0]).toBe('none');
  });

  it('remembers a default the reader never changed, not an older session value', () => {
    const first = renderHook(() => useReportState('tag', 'none'));
    act(() => first.result.current[1]('cost-centre'));
    first.unmount();

    // Reopened from the menu: back to the default, untouched this time.
    noteRouteChange(REPORT, '/reports');
    noteRouteChange('/reports', REPORT);
    const second = renderHook(() => useReportState('tag', 'none'));
    markReportDrillDown();
    second.unmount();

    drillDownAndBack(true);
    expect(renderHook(() => useReportState('tag', 'none')).result.current[0]).toBe('none');
  });

  it('restores a setting mounted at the return, before the URL has moved', () => {
    const first = renderHook(() => useReportState('tag', 'none'));
    act(() => first.result.current[1]('cost-centre'));
    markReportDrillDown();
    first.unmount();
    noteRouteChange(REPORT, '/transactions');
    beginReportReturn(true);
    // The router renders the report while the address bar still reads Transactions.
    window.history.pushState({}, '', '/transactions');
    expect(renderHook(() => useReportState('tag', 'none')).result.current[0]).toBe('cost-centre');
  });

  it('hands a restored value to one mount only; a later remount in the same stay starts fresh', () => {
    const first = renderHook(() => useReportState('open', true));
    act(() => first.result.current[1](false));
    markReportDrillDown();
    first.unmount();
    drillDownAndBack(true);

    const restored = renderHook(() => useReportState('open', true));
    expect(restored.result.current[0]).toBe(false);
    // The card is replaced by a skeleton while the report reloads, then redrawn.
    restored.unmount();
    expect(renderHook(() => useReportState('open', true)).result.current[0]).toBe(true);
  });

  it('accepts a lazy initial value', () => {
    const { result } = renderHook(() => useReportState('n', () => 3));
    expect(result.current[0]).toBe(3);
  });
});
