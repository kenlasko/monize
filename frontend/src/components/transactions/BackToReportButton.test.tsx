import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { BackToReportButton } from './BackToReportButton';
import { ReportReturnTracker } from '@/components/providers/ReportReturnTracker';
import { resetReportReturn, useReportReturnStore } from '@/store/reportReturnStore';
import { useReportRouter } from '@/hooks/useReportRouter';

const mockPush = vi.fn();
let mockPathname = '/reports/monthly-category-breakdown';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => mockPathname,
}));

const REPORT = '/reports/monthly-category-breakdown';

/** A report's drill-down (through `useReportRouter`) and the app menu's Transactions link. */
function ReportLinks() {
  const router = useReportRouter();
  return (
    <>
      <button type="button" onClick={() => router.push('/transactions?categoryId=c1')}>
        drill
      </button>
      <button type="button" onClick={() => router.push('/transactions')}>
        menu
      </button>
    </>
  );
}

function Harness() {
  return (
    <>
      <ReportReturnTracker />
      <ReportLinks />
      <BackToReportButton />
    </>
  );
}

const drill = () => fireEvent.click(screen.getByRole('button', { name: 'drill' }));

/** A click on the report, then the route moving to `next`. */
function navigate(view: ReturnType<typeof render>, next: string) {
  mockPathname = next;
  window.history.pushState({}, '', next);
  view.rerender(<Harness />);
}

describe('BackToReportButton with ReportReturnTracker', () => {
  beforeEach(() => {
    resetReportReturn();
    mockPush.mockReset();
    mockPathname = REPORT;
    window.history.pushState({}, '', `${REPORT}?x=1`);
  });
  // The button may still be mounted here; its store update belongs in act().
  afterEach(() => act(() => resetReportReturn()));

  it('is not drawn on a Transactions visit that did not come from a report', () => {
    mockPathname = '/transactions';
    window.history.pushState({}, '', '/transactions');
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Back to report' })).toBeNull();
  });

  it('returns to the report a click drilled down from, then disappears on the next visit', () => {
    const view = render(<Harness />);
    drill();
    navigate(view, '/transactions');

    const button = screen.getByRole('button', { name: 'Back to report' });
    fireEvent.click(button);
    expect(mockPush).toHaveBeenCalledWith(`${REPORT}?x=1`, { scroll: false });
    expect(useReportReturnStore.getState().restoring?.path).toBe(REPORT);

    navigate(view, REPORT);
    navigate(view, '/transactions');
    expect(screen.queryByRole('button', { name: 'Back to report' })).toBeNull();
  });

  it('is gone after the reader leaves Transactions for another page and comes back', () => {
    const view = render(<Harness />);
    drill();
    navigate(view, '/transactions');
    expect(screen.getByRole('button', { name: 'Back to report' })).toBeInTheDocument();

    navigate(view, '/accounts');
    navigate(view, '/transactions');
    expect(screen.queryByRole('button', { name: 'Back to report' })).toBeNull();
  });

  it('is not drawn when the report is left for Transactions through the menu', () => {
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'menu' }));
    expect(mockPush).toHaveBeenCalledWith('/transactions');
    navigate(view, '/transactions');
    expect(screen.queryByRole('button', { name: 'Back to report' })).toBeNull();
    expect(useReportReturnStore.getState().origin).toBeNull();
  });

  it('treats the browser Back to the report as a return that restores its settings', () => {
    const view = render(<Harness />);
    drill();
    navigate(view, '/transactions');

    window.history.pushState({}, '', REPORT);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(useReportReturnStore.getState().restoring?.path).toBe(REPORT);
    expect(useReportReturnStore.getState().restoreScroll).toBe(false);
  });

  it('scrolls back to where the reader was once the report is tall enough', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5000 });
    try {
      const view = render(<Harness />);
      window.scrollY = 900;
      drill();
      window.scrollY = 0;
      navigate(view, '/transactions');
      fireEvent.click(screen.getByRole('button', { name: 'Back to report' }));
      navigate(view, REPORT);
      expect(scrollTo).toHaveBeenCalledWith({ top: 900 });
    } finally {
      scrollTo.mockRestore();
      raf.mockRestore();
      Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 0 });
    }
  });
});
