import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { render, screen } from '@/test/render';
import type { MonthlyNetWorth } from '@/types/net-worth';
import { NetWorthBackdrop } from './NetWorthBackdrop';

const getMonthly = vi.fn();
vi.mock('@/lib/net-worth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/net-worth')>();
  return {
    ...actual,
    netWorthApi: { ...actual.netWorthApi, getMonthly: (...a: unknown[]) => getMonthly(...a) },
  };
});

const month = (i: number, netWorth: number, fxComplete?: boolean): MonthlyNetWorth => ({
  month: `2026-0${i + 1}-01`,
  assets: netWorth,
  liabilities: 0,
  netWorth,
  ...(fxComplete === undefined ? {} : { fxComplete }),
});

const linePaths = () =>
  Array.from(
    screen.getByTestId('net-worth-backdrop').querySelectorAll('path[fill="none"]'),
  ).map((p) => p.getAttribute('d'));

describe('NetWorthBackdrop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for the whole monthly history and draws it as decoration', async () => {
    getMonthly.mockResolvedValue([month(0, 100), month(1, 300), month(2, 200)]);
    await act(async () => {
      render(<NetWorthBackdrop />);
    });
    expect(getMonthly).toHaveBeenCalledTimes(1);
    const params = getMonthly.mock.calls[0][0];
    expect(params.startDate).toBeUndefined();
    expect(params.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByTestId('net-worth-backdrop')).toHaveAttribute('aria-hidden', 'true');
    expect(linePaths()).toEqual(['M0,100 L50,12 L100,56']);
  });

  it('breaks the line at a month that did not fully convert, never drawing its subtotal', async () => {
    getMonthly.mockResolvedValue([
      month(0, 100, true),
      month(1, 200),
      month(2, 5, false),
      month(3, 300),
      month(4, 400),
    ]);
    await act(async () => {
      render(<NetWorthBackdrop />);
    });
    // The subtotal of 5 would have been the floor; without it 100 is.
    expect(linePaths()).toEqual(['M0,100 L25,70.67', 'M75,41.33 L100,12']);
  });

  it('draws nothing when the request fails', async () => {
    getMonthly.mockRejectedValue(new Error('down'));
    await act(async () => {
      render(<NetWorthBackdrop />);
    });
    expect(screen.queryByTestId('net-worth-backdrop')).not.toBeInTheDocument();
  });

  it('asks again when the page reloads its figures, keeping the shape until the new one lands', async () => {
    getMonthly.mockResolvedValueOnce([month(0, 100), month(1, 200)]);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<NetWorthBackdrop refreshKey={0} />);
    });
    expect(linePaths()).toEqual(['M0,100 L100,12']);

    let answer!: (v: MonthlyNetWorth[]) => void;
    getMonthly.mockReturnValueOnce(new Promise<MonthlyNetWorth[]>((r) => (answer = r)));
    await act(async () => {
      view.rerender(<NetWorthBackdrop refreshKey={1} />);
    });
    expect(getMonthly).toHaveBeenCalledTimes(2);
    expect(linePaths()).toEqual(['M0,100 L100,12']);

    await act(async () => {
      answer([month(0, 200), month(1, 100)]);
    });
    expect(linePaths()).toEqual(['M0,12 L100,100']);
  });
});
