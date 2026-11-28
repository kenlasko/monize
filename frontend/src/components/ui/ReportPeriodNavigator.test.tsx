import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

  it('disables the back chevron at the earliest period the report can ask for', () => {
    render(<ReportPeriodNavigator nav={{ ...navAt(-2), canStepBack: false }} />);
    expect(screen.getByRole('button', { name: 'Previous period' })).toBeDisabled();
  });

  it('opens a list of periods with the current one selected, and picks one', () => {
    const onOffsetChange = vi.fn();
    render(<ReportPeriodNavigator nav={navAt(-1, onOffsetChange)} />);
    fireEvent.click(screen.getByRole('button', { name: /Choose another/ }));
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Sep - Nov 2026', 'Aug - Oct 2026', 'Jul - Sep 2026']);
    expect(screen.getByRole('option', { name: 'Aug - Oct 2026' })).toHaveAttribute('aria-selected', 'true');
    // Each option is its own block, so the list measures as wide as its
    // longest period rather than as all of them side by side.
    options.forEach((option) => expect(option.className.split(' ')).toContain('block'));
    fireEvent.click(screen.getByRole('option', { name: 'Jul - Sep 2026' }));
    expect(onOffsetChange).toHaveBeenLastCalledWith(-2);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  describe('near the right edge of the window', () => {
    const openAt = (left: number, width: number) => {
      // Measure the list as it mounts: jsdom lays nothing out.
      const original = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.getAttribute('role') === 'listbox') {
          return { left, right: left + width, width, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
        }
        return original.call(this);
      });
      render(<ReportPeriodNavigator nav={navAt(0)} />);
      fireEvent.click(screen.getByRole('button', { name: /Choose another/ }));
      return screen.getByRole('listbox');
    };

    beforeEach(() => {
      Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('slides the list left by what it would overflow', () => {
      // 900 + 200 = 1100 against a 1000px window less its 8px margin.
      expect(openAt(900, 200).style.marginLeft).toBe('-108px');
    });

    it('leaves a list that fits where it hangs', () => {
      expect(openAt(100, 200).style.marginLeft).toBe('');
    });

    it('never slides it past the left margin', () => {
      expect(openAt(20, 1200).style.marginLeft).toBe('-12px');
    });

    it('grows as tall as the room below it, so a long list need not scroll', () => {
      // jsdom's window is 768px tall; the list opens at the top.
      expect(openAt(100, 200).style.maxHeight).toBe('760px');
    });
  });

  it('tells the report when the list opens, once per opening', () => {
    const onOpen = vi.fn();
    render(<ReportPeriodNavigator nav={{ ...navAt(0), onOpen }} />);
    const trigger = screen.getByRole('button', { name: /Choose another/ });
    fireEvent.click(trigger);
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(trigger);
    expect(onOpen).toHaveBeenCalledTimes(1);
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
