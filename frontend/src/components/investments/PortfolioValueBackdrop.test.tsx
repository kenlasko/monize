import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { render, screen } from '@/test/render';
import { PortfolioValueBackdrop } from './PortfolioValueBackdrop';

const loadSeries = vi.fn();
vi.mock('./portfolio-value-series', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./portfolio-value-series')>()),
  loadPortfolioValueSeries: (...a: unknown[]) => loadSeries(...a),
}));

const series = (...values: Array<number | null>) => ({
  points: values.map((value, i) => ({ at: `2026-0${i + 1}-28`, value, intraday: false })),
  intradayUnavailable: false,
});

/** A request that answers when the test says so. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const linePath = () =>
  screen
    .getByTestId('portfolio-value-backdrop')
    .querySelector('path[fill="none"]')
    ?.getAttribute('d');

describe('PortfolioValueBackdrop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for the whole history of the selected accounts and draws it as decoration', async () => {
    loadSeries.mockResolvedValue(series(100, 300, 200));
    await act(async () => {
      render(<PortfolioValueBackdrop accountIds={['a', 'b']} displayCurrency="EUR" />);
    });
    expect(loadSeries).toHaveBeenCalledWith(
      expect.objectContaining({ range: 'all', start: '', accountIds: 'a,b', displayCurrency: 'EUR' }),
    );
    const backdrop = screen.getByTestId('portfolio-value-backdrop');
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    expect(backdrop).toHaveClass('absolute', 'inset-0', 'pointer-events-none');
    expect(backdrop.querySelector('svg')).toHaveAttribute('preserveAspectRatio', 'none');
    expect(linePath()).toBe('M0,100 L50,12 L100,56');
  });

  it('asks for every investment account when none is selected', async () => {
    loadSeries.mockResolvedValue(series(1, 2));
    await act(async () => {
      render(<PortfolioValueBackdrop accountIds={[]} />);
    });
    expect(loadSeries).toHaveBeenCalledWith(
      expect.objectContaining({ accountIds: undefined, displayCurrency: undefined }),
    );
  });

  it('draws nothing when the history has fewer than two valued points, or the request failed', async () => {
    loadSeries.mockResolvedValueOnce(series(null, 100));
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<PortfolioValueBackdrop accountIds={['a']} />);
    });
    expect(screen.queryByTestId('portfolio-value-backdrop')).not.toBeInTheDocument();

    loadSeries.mockRejectedValueOnce(new Error('timeout'));
    await act(async () => {
      view.rerender(<PortfolioValueBackdrop accountIds={['b']} />);
    });
    expect(screen.queryByTestId('portfolio-value-backdrop')).not.toBeInTheDocument();
  });

  it('never leaves the previous selection\'s shape behind a new selection', async () => {
    loadSeries.mockResolvedValueOnce(series(100, 200));
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<PortfolioValueBackdrop accountIds={['a']} />);
    });
    expect(screen.getByTestId('portfolio-value-backdrop')).toBeInTheDocument();

    const next = deferred<ReturnType<typeof series>>();
    loadSeries.mockReturnValueOnce(next.promise);
    await act(async () => {
      view.rerender(<PortfolioValueBackdrop accountIds={['b']} />);
    });
    expect(screen.queryByTestId('portfolio-value-backdrop')).not.toBeInTheDocument();

    await act(async () => {
      next.resolve(series(200, 100));
    });
    expect(linePath()).toBe('M0,12 L100,100');
  });

  it('asks again after a write or a price refresh, keeping the shape until the new one lands', async () => {
    loadSeries.mockResolvedValueOnce(series(100, 200));
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<PortfolioValueBackdrop accountIds={['a']} refreshKey={0} />);
    });

    const next = deferred<ReturnType<typeof series>>();
    loadSeries.mockReturnValueOnce(next.promise);
    await act(async () => {
      view.rerender(<PortfolioValueBackdrop accountIds={['a']} refreshKey={1} />);
    });
    expect(loadSeries).toHaveBeenCalledTimes(2);
    expect(linePath()).toBe('M0,100 L100,12');

    await act(async () => {
      next.resolve(series(100, 200, 150));
    });
    expect(linePath()).toBe('M0,100 L50,12 L100,56');
  });
});
