import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { DateRangeSelector } from './DateRangeSelector';
import { ReportPeriodNavigator } from './ReportPeriodNavigator';
import type { ReportPeriodNav } from '@/hooks/useReportPeriod';

const navAt = (offset: number, onOffsetChange = vi.fn()): ReportPeriodNav => ({
  offset,
  onOffsetChange,
  label: ['Sep - Nov 2026', 'Aug - Oct 2026', 'Jul - Sep 2026'][-offset],
  choices: [
    { offset: 0, label: 'Sep - Nov 2026' },
    { offset: -1, label: 'Aug - Oct 2026' },
    { offset: -2, label: 'Jul - Sep 2026' },
  ],
});

describe('ReportPeriodNavigator', () => {
  it('shows the period between the chevrons', () => {
    render(<ReportPeriodNavigator nav={navAt(0)} />);
    expect(screen.getByRole('button', { name: 'Period: Sep - Nov 2026. Choose another' })).toHaveTextContent(
      'Sep - Nov 2026',
    );
    expect(screen.getByRole('button', { name: 'Previous period' })).toBeEnabled();
  });

  it('steps back and forward, and cannot step past the current period', () => {
    const onOffsetChange = vi.fn();
    const { rerender } = render(<ReportPeriodNavigator nav={navAt(0, onOffsetChange)} />);
    expect(screen.getByRole('button', { name: 'Next period' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
    expect(onOffsetChange).toHaveBeenLastCalledWith(-1);

    rerender(<ReportPeriodNavigator nav={navAt(-1, onOffsetChange)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next period' }));
    expect(onOffsetChange).toHaveBeenLastCalledWith(0);
  });

  it('opens a list of periods with the current one selected, and picks one', () => {
    const onOffsetChange = vi.fn();
    render(<ReportPeriodNavigator nav={navAt(-1, onOffsetChange)} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose another/ }));
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Sep - Nov 2026', 'Aug - Oct 2026', 'Jul - Sep 2026']);
    expect(screen.getByRole('option', { name: 'Aug - Oct 2026' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('option', { name: 'Jul - Sep 2026' }));
    expect(onOffsetChange).toHaveBeenLastCalledWith(-2);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes the list on Escape without choosing', () => {
    const onOffsetChange = vi.fn();
    render(<ReportPeriodNavigator nav={navAt(0, onOffsetChange)} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose another/ }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onOffsetChange).not.toHaveBeenCalled();
  });
});

describe('DateRangeSelector with a period stepper', () => {
  it('draws the stepper after the presets only when given one', () => {
    const { rerender } = render(
      <DateRangeSelector ranges={['1m', '3m']} value="3m" onChange={vi.fn()} periodNav={navAt(0)} />,
    );
    const presets = screen.getByTestId('date-range-presets');
    expect(presets.lastElementChild).toBe(screen.getByTestId('report-period-navigator'));

    rerender(<DateRangeSelector ranges={['1m', 'all']} value="all" onChange={vi.fn()} />);
    expect(screen.queryByTestId('report-period-navigator')).not.toBeInTheDocument();
  });

  it('offers a report its own Custom fields in place of the date inputs', () => {
    render(
      <DateRangeSelector
        ranges={['2y']}
        value="custom"
        onChange={vi.fn()}
        showCustom
        customFields={<span>year pickers</span>}
      />,
    );
    expect(screen.getByText('year pickers')).toBeInTheDocument();
    expect(screen.queryByText('Start Date')).not.toBeInTheDocument();
  });
});
