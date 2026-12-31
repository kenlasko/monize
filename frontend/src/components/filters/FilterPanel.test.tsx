import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { useHelpStore } from '@/store/helpStore';
import { DateInput } from '@/components/ui/DateInput';
import { FilterBar, type AppliedFilter } from './FilterBar';
import { FILTER_RESULTS, FilterPanel } from './FilterPanel';
import { FilterSection } from './FilterSection';
import { PinnedFiltersButton } from './PinnedFiltersButton';
import { useSavedFilters } from './useSavedFilters';

const mockScrolledPast = vi.fn(() => false);
vi.mock('@/hooks/useScrolledPast', () => ({ useScrolledPast: () => [() => {}, mockScrolledPast()] }));

const mockIsSheet = vi.fn(() => false);
vi.mock('@/hooks/useIsMobile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useIsMobile')>()),
  useIsBelowDesktop: () => mockIsSheet(),
}));

/** A surface's saved filters, with nothing on that could be saved. */
const useNothingToSave = () =>
  useSavedFilters({ surface: 'transactions', current: {}, describe: () => '', onApply: () => {} });

/** A surface with two filters, one of them its report's and so not editable. */
function Surface({
  onRemove,
  results = '14 transactions',
}: {
  onRemove?: (name: string) => void;
  results?: string | null;
}) {
  const saved = useNothingToSave();
  const [names, setNames] = useState(['payee', 'report']);
  const [cleared, setCleared] = useState(false);
  const applied: AppliedFilter[] = names.map((name) => ({
    name,
    label: name === 'payee' ? 'Payee' : 'Report',
    value: name === 'payee' ? 'Costco' : 'Cash flow',
    editable: name !== 'report',
    onRemove: () => {
      onRemove?.(name);
      setNames((all) => all.filter((n) => n !== name));
    },
  }));
  const clear = () => {
    setNames([]);
    setCleared(true);
  };
  return (
    <>
      <FilterBar
        filters={applied}
        results={results}
        canClear={names.length > 0}
        onClearAll={clear}
        canUndo={cleared}
        onUndo={() => {
          setNames(['payee', 'report']);
          setCleared(false);
        }}
        saved={saved}
      />
      <FilterPanel
        saved={saved}
        canClear={names.length > 0}
        onClearAll={clear}
        results={results}
        doneLabel="Show 14 transactions"
      >
        <FilterSection name="payee" label="Payee" value={applied[0]?.value}>
          <input aria-label="Find a payee" />
        </FilterSection>
        <FilterSection name="tags" label="Tags">
          <input aria-label="Find a tag" />
        </FilterSection>
        <FilterSection name="amount" label="Amount">
          <button type="button">Money out</button>
        </FilterSection>
      </FilterPanel>
      <div {...FILTER_RESULTS} data-testid="rows" />
      <PinnedFiltersButton />
    </>
  );
}

const openButton = () => screen.getByRole('button', { name: /^Filters/ });
const panel = () => screen.queryByRole('region', { name: 'Filters' });

describe('filter bar and panel', () => {
  beforeEach(() => {
    mockIsSheet.mockReturnValue(false);
    mockScrolledPast.mockReturnValue(false);
    act(() => {
      useFilterPanelStore.setState({ open: false, sections: [] });
      useHelpStore.getState().close();
    });
  });

  it('counts the filters and shows one chip for each', () => {
    render(<Surface />);
    expect(openButton()).toHaveTextContent('2 filters applied');
    expect(screen.getByRole('list', { name: '2 filters applied' }).children).toHaveLength(2);
    // A filter only a link can set has nothing to open.
    expect(screen.queryByTitle(/^Change the Report filter/)).not.toBeInTheDocument();
  });

  it('opens beside the page with every filter one row away, and unfolds the ones pressed', () => {
    render(<Surface />);
    fireEvent.click(openButton());
    expect(openButton()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Payee Costco' })).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Tags Any' }));
    expect(screen.getByLabelText('Find a tag')).toBeInTheDocument();
    // The one above stays, so the row pressed does not move away.
    fireEvent.click(screen.getByRole('button', { name: 'Payee Costco' }));
    expect(screen.getByLabelText('Find a tag')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Payee Costco' }));
    expect(screen.queryByLabelText('Find a payee')).not.toBeInTheDocument();
  });

  it('opens on the filter whose chip is clicked', () => {
    render(<Surface />);
    fireEvent.click(screen.getByTitle('Change the Payee filter: Costco'));
    expect(screen.getByLabelText('Find a payee')).toBeInTheDocument();
  });

  it('closes on Escape only while the keyboard is in it, and gives the focus back', () => {
    render(<Surface />);
    openButton().focus();
    fireEvent.click(openButton());
    act(() => openButton().focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).toBeInTheDocument();

    act(() => screen.getByRole('heading', { name: 'Filters' }).focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).not.toBeInTheDocument();
    expect(openButton()).toHaveFocus();
  });

  it('gives the keyboard to the Filters button when the chip that opened it is gone', () => {
    render(<Surface />);
    const chip = screen.getByTitle('Change the Payee filter: Costco');
    chip.focus();
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Payee filter' }));
    expect(chip).not.toBeInTheDocument();
    act(() => screen.getByRole('heading', { name: 'Filters' }).focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).not.toBeInTheDocument();
    expect(openButton()).toHaveFocus();
  });

  it('shares the right edge with help: opening one closes the other', () => {
    render(<Surface />);
    fireEvent.click(openButton());
    act(() => useHelpStore.setState({ open: true }));
    expect(panel()).not.toBeInTheDocument();
    fireEvent.click(openButton());
    expect(useHelpStore.getState().open).toBe(false);
    expect(panel()).toBeInTheDocument();
  });

  it('closes with the screen that owns it', () => {
    const { unmount } = render(<Surface />);
    fireEvent.click(openButton());
    unmount();
    expect(useFilterPanelStore.getState().open).toBe(false);
  });

  it('takes one filter off and keeps the keyboard in the bar', () => {
    const onRemove = vi.fn();
    render(<Surface onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Payee filter' }));
    expect(onRemove).toHaveBeenCalledWith('payee');
    expect(openButton()).toHaveFocus();
    expect(openButton()).toHaveTextContent('1 filter applied');
  });

  it('clears everything at once, and offers to take that back', () => {
    render(<Surface />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(screen.getByText('Costco')).toBeInTheDocument();
    expect(openButton()).toHaveFocus();
  });

  it('keeps the keyboard in the bar when Clear all leaves nothing to undo, and in the panel after that', () => {
    function TypedOnly() {
      const saved = useNothingToSave();
      const [typed, setTyped] = useState(true);
      const [cleared, setCleared] = useState(false);
      return (
        <>
          <button onClick={() => setCleared(true)}>Clear in the panel</button>
          <FilterBar
            filters={[]}
            results={null}
            canClear={typed}
            onClearAll={() => setTyped(false)}
            canUndo={cleared}
            onUndo={() => {}}
            saved={saved}
          />
        </>
      );
    }
    render(<TypedOnly />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(openButton()).toHaveFocus();
    // Undo appearing for a clear made elsewhere does not pull the keyboard here.
    const elsewhere = screen.getByRole('button', { name: 'Clear in the panel' });
    act(() => elsewhere.focus());
    fireEvent.click(elsewhere);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  it('closes one layer for each Escape: the calendar in it, then the panel', () => {
    function OneDate() {
      return (
        <FilterPanel saved={useNothingToSave()} canClear={false} onClearAll={() => {}} results={null} doneLabel="Show">
          <DateInput label="From" value="2026-01-05" onDateChange={() => {}} />
        </FilterPanel>
      );
    }
    render(<OneDate />);
    act(() => useFilterPanelStore.getState().openPanel());
    const calendarButton = within(panel()!).getByRole('button', { name: 'Open date picker' });
    act(() => calendarButton.focus());
    fireEvent.click(calendarButton);
    expect(calendarButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(calendarButton).toHaveAttribute('aria-expanded', 'false');
    expect(panel()).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).not.toBeInTheDocument();
  });

  it('is a dialog over the page on a phone, closed by the button that says what is behind it', () => {
    mockIsSheet.mockReturnValue(true);
    render(<Surface />);
    fireEvent.click(openButton());
    const sheet = screen.getByRole('dialog', { name: 'Filters' });
    expect(sheet).toHaveAttribute('aria-modal', 'true');

    // The covered page does not scroll under the scrim.
    expect(document.body.style.overflow).toBe('hidden');
    // Tab stays inside while the page behind is covered.
    const done = screen.getByRole('button', { name: 'Show 14 transactions' });
    done.focus();
    fireEvent.keyDown(done, { key: 'Tab' });
    expect(sheet).toContainElement(document.activeElement as HTMLElement);

    const rows = screen.getByTestId('rows');
    rows.scrollIntoView = vi.fn();
    vi.spyOn(rows, 'getBoundingClientRect').mockReturnValue({ top: 2000 } as DOMRect);
    fireEvent.click(done);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
    // On to the rows it named, past whatever stands above them.
    expect(rows).toHaveFocus();
    expect(rows.scrollIntoView).toHaveBeenCalled();
  });

  it('says how many rows match while it is docked beside them', () => {
    const { rerender } = render(<Surface />);
    fireEvent.click(openButton());
    expect(within(panel()!).getByText('14 transactions')).toBeInTheDocument();
    rerender(<Surface results={null} />);
    expect(within(panel()!).queryByText('14 transactions')).not.toBeInTheDocument();
  });

  it('brings the keyboard to the filter a chip names, open already or not', () => {
    act(() => useFilterPanelStore.setState({ open: true, sections: ['amount'] }));
    render(<Surface />);
    const chip = screen.getByTitle('Change the Payee filter: Costco');
    chip.focus();
    fireEvent.click(chip);
    expect(screen.getByRole('button', { name: 'Payee Costco' })).toHaveFocus();
    // Pressing the same chip again is the same request.
    act(() => chip.focus());
    fireEvent.click(chip);
    expect(screen.getByRole('button', { name: 'Payee Costco' })).toHaveFocus();
  });

  it('has a way to the open panel right after the button that opened it', () => {
    render(<Surface />);
    expect(screen.queryByRole('button', { name: 'Go to the open filters' })).not.toBeInTheDocument();
    fireEvent.click(openButton());
    const skip = screen.getByRole('button', { name: 'Go to the open filters' });
    act(() => skip.focus());
    fireEvent.click(skip);
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
  });

  it('announces a change with its result, once, and not what the page opened with', () => {
    const { rerender } = render(<Surface results={null} />);
    rerender(<Surface results="14 transactions" />);
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Payee filter' }));
    rerender(<Surface results={null} />);
    rerender(<Surface results="80 transactions" />);
    expect(status).toHaveTextContent('1 filter applied; 80 transactions');
  });

  it('keeps a Filters button in the header that stays once the bar has scrolled away', () => {
    mockScrolledPast.mockReturnValue(true);
    render(<Surface />);
    const buttons = screen.getAllByRole('button', { name: /^Filters/ });
    expect(buttons).toHaveLength(2);
    expect(buttons[1]).toHaveTextContent('2 filters applied');
    fireEvent.click(buttons[1]);
    expect(panel()).toBeInTheDocument();
  });

  it('leaves the header alone while the bar can be seen', () => {
    render(<Surface />);
    expect(screen.getAllByRole('button', { name: /^Filters/ })).toHaveLength(1);
  });
});
