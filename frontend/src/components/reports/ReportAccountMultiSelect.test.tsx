import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import { ReportAccountMultiSelect } from './ReportAccountMultiSelect';
import { useAccountPick, type AccountPickOptions } from '@/hooks/useAccountPick';
import { usePersistedAccountFilter } from '@/hooks/usePersistedAccountFilter';
import type { AccountChoice } from '@/lib/account-choice';
import type { Account } from '@/types/account';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

// A real linked pair: the two halves point at each other, which is what makes
// them one account rather than two rows that happen to share a base name.
const accounts = [
  { id: 'a1', name: 'TFSA - Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: 'a2' },
  { id: 'a2', name: 'TFSA - Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'a1' },
  { id: 'a3', name: 'RRSP', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: null },
] as unknown as Account[];

/** The picker over a choice its host holds, as every report and widget draws it. */
function Picker({
  accounts: offered,
  choice,
  onChange,
  mode,
  ...rest
}: {
  label?: string;
  ariaLabel?: string | null;
  accounts: Account[];
  choice: AccountChoice;
  onChange: (choice: AccountChoice) => void;
  mode?: AccountPickOptions['mode'];
  resetKey?: number;
}) {
  const { current: _current, ...pick } = useAccountPick({ accounts: offered, choice, onChange, mode });
  return <ReportAccountMultiSelect pick={pick} {...rest} />;
}

const every = (): AccountChoice => ({ accountIds: [] });

const open = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Filter by account:/ }));
  });
};

describe('ReportAccountMultiSelect', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is announced by its label and what is chosen, or by its own text where the page asks for that', () => {
    const { rerender } = render(
      <Picker accounts={accounts} choice={every()} onChange={() => {}} label="Investment accounts" />,
    );
    expect(screen.getByRole('button', { name: 'Investment accounts: All Accounts' })).toBeInTheDocument();

    rerender(<Picker accounts={accounts} choice={every()} onChange={() => {}} ariaLabel={null} />);
    expect(screen.getByRole('button', { name: 'All Accounts' })).toBeInTheDocument();
  });

  it('shows the All Accounts placeholder, strips name suffixes, and excludes brokerage by default', async () => {
    render(<Picker accounts={accounts} choice={every()} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('All Accounts');

    await open();
    // Cash sub-accounts are offered with the suffix stripped; the brokerage
    // sub-account is excluded by the default filter.
    expect(screen.getByText('TFSA')).toBeInTheDocument();
    expect(screen.getByText('RRSP')).toBeInTheDocument();
    expect(screen.queryByText('TFSA - Brokerage')).not.toBeInTheDocument();
  });

  it('lists favourites first, in their arrangement, then the rest alphabetically, with a rule between', async () => {
    const mixed = [
      { id: 'c1', name: 'Zeta Chequing', accountType: 'CHEQUING', isFavourite: false, favouriteSortOrder: 0 },
      { id: 'c2', name: 'Beta Savings', accountType: 'SAVINGS', isFavourite: true, favouriteSortOrder: 2 },
      { id: 'c3', name: 'Alpha Card', accountType: 'CREDIT_CARD', isFavourite: false, favouriteSortOrder: 0 },
      { id: 'c4', name: 'Yankee Chequing', accountType: 'CHEQUING', isFavourite: true, favouriteSortOrder: 1 },
    ] as unknown as Account[];
    render(<Picker accounts={mixed} choice={every()} onChange={() => {}} />);
    await open();

    const rows = screen.getAllByRole('checkbox').map((box) => box.closest('label')!);
    expect(rows.map((row) => row.textContent)).toEqual([
      'Yankee Chequing',
      'Beta Savings',
      'Alpha Card',
      'Zeta Chequing',
    ]);
    // The first non-favourite opens its own group.
    expect(rows[2].className).toContain('border-t');
    expect(rows[1].className).not.toContain('border-t');
  });

  it('draws no rule when nothing is a favourite', async () => {
    render(<Picker accounts={accounts} choice={every()} onChange={() => {}} />);
    await open();
    const rows = screen.getAllByRole('checkbox').map((box) => box.closest('label')!);
    expect(rows.some((row) => row.className.includes('border-t'))).toBe(false);
  });

  it('reflects a toggle immediately but debounces the onChange notification', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<Picker accounts={accounts} choice={every()} onChange={onChange} />);
    await open();
    fireEvent.click(screen.getByText('RRSP'));

    // The trigger reflects the selection right away, but the host report is not
    // notified until the debounce window elapses.
    expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('RRSP');
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a3'] });
  });

  it('keeps the dropdown open across rapid toggles and collapses them into one onChange', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<Picker accounts={accounts} choice={every()} onChange={onChange} />);
    await open();

    fireEvent.click(screen.getByText('RRSP'));
    fireEvent.click(screen.getByText('TFSA'));

    // The portal dropdown is still mounted (options remain queryable) between
    // checkbox clicks, so the user can keep selecting without re-opening it.
    expect(screen.getByText('Select All')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a3', 'a2'] });
  });

  it('cancels a pending debounce when the parent pushes an external value change', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(
      <Picker accounts={accounts} choice={every()} onChange={onChange} />,
    );
    await open();
    fireEvent.click(screen.getByText('RRSP'));

    // Before the 350ms debounce elapses, the parent resets the selection
    // externally. The pending (now stale) onChange must NOT fire afterwards.
    rerender(<Picker accounts={accounts} choice={{ accountIds: ['a2'] }} onChange={onChange} />);
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps a tick made before the parent hands back the one it was told', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(<Picker accounts={accounts} choice={every()} onChange={onChange} />);
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'TFSA' }));
    act(() => { vi.advanceTimersByTime(350); });
    expect(onChange).toHaveBeenLastCalledWith({ accountIds: ['a2'] });

    // The next tick lands while the parent is still on its way with the first.
    fireEvent.click(screen.getByRole('checkbox', { name: 'RRSP' }));
    rerender(<Picker accounts={accounts} choice={{ accountIds: ['a2'] }} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'RRSP' })).toBeChecked();
    act(() => { vi.advanceTimersByTime(350); });
    expect(onChange).toHaveBeenLastCalledWith({ accountIds: ['a2', 'a3'] });

    // Only the answer to a tick is that: the same accounts set by the parent
    // later on do replace what is ticked here.
    rerender(<Picker accounts={accounts} choice={{ accountIds: ['a2', 'a3'] }} onChange={onChange} />);
    rerender(<Picker accounts={accounts} choice={every()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'RRSP' }));
    rerender(<Picker accounts={accounts} choice={{ accountIds: ['a2', 'a3'] }} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'TFSA' })).toBeChecked();
  });

  it('keeps a pending tick when the parent hands over the same choice in a new object', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(<Picker accounts={accounts} choice={{ accountIds: ['a2'] }} onChange={onChange} />);
    await open();
    fireEvent.click(screen.getByText('RRSP'));

    // A widget's settings, as the server answers the save of the tick before.
    rerender(<Picker accounts={accounts} choice={{ accountIds: ['a2'] }} onChange={onChange} />);
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a2', 'a3'] });
  });

  it('keeps a pending tick when the rule it changes is only brought up to date', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const rule = (accountIds: string[]): AccountChoice => ({
      accountIds,
      facets: { status: '', institutionIds: [], accountTypes: ['INVESTMENT'], taxAdvantaged: '' },
    });
    const { rerender } = render(<Picker accounts={accounts} choice={rule(['a2'])} onChange={onChange} />);
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'RRSP' }));
    rerender(<Picker accounts={accounts} choice={rule(['a2', 'a3'])} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'RRSP' })).not.toBeChecked();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a2'] });
  });

  it('keeps a tick made just before the page is left', async () => {
    const KEY = 'monize-test-left-page';
    localStorage.removeItem(KEY);
    const Page = () => {
      const [loads, setLoads] = useState(0);
      return (
        <>
          <button onClick={() => setLoads(loads + 1)}>Load</button>
          <ReportAccountMultiSelect pick={usePersistedAccountFilter(KEY, accounts)} />
        </>
      );
    };
    const { unmount } = render(<Page />);
    // A page that has drawn itself again since, as every report has.
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await open();
    fireEvent.click(screen.getByText('RRSP'));
    expect(localStorage.getItem(KEY)).toBeNull();
    unmount();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['a3']);
  });

  it('forgets a tick not told yet when the page clears the accounts', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const picker = (resetKey: number) => (
      <Picker accounts={accounts} choice={every()} onChange={onChange} resetKey={resetKey} />
    );
    const { rerender } = render(picker(0));
    await open();
    fireEvent.click(screen.getByText('RRSP'));
    // The page still has every account, so what it is given says nothing new.
    rerender(picker(1));
    expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('All Accounts');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('adopts an external value reset', async () => {
    const { rerender } = render(
      <Picker accounts={accounts} choice={{ accountIds: ['a3'] }} onChange={() => {}} />,
    );
    expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('RRSP');

    rerender(<Picker accounts={accounts} choice={every()} onChange={() => {}} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent(
        'All Accounts',
      );
    });
  });

  // The two modes offer the same account under the same name; what differs is
  // only the id they submit. Expressed as opposite filters, as it used to be,
  // two identical-looking pickers quietly reported different accounts.
  it('offers a pair once in either mode, under the name the user gave it', async () => {
    const { unmount } = render(
      <Picker accounts={accounts} choice={every()} onChange={() => {}} />,
    );
    await open();
    expect(screen.getAllByText('TFSA')).toHaveLength(1);
    unmount();

    render(
      <Picker
        accounts={accounts}
        choice={every()}
        onChange={() => {}}
        mode="portfolio"
      />,
    );
    await open();
    expect(screen.getAllByText('TFSA')).toHaveLength(1);
  });

  it('submits the cash ledger id for a transaction report', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(
      <Picker accounts={accounts} choice={every()} onChange={onChange} />,
    );
    await open();
    fireEvent.click(screen.getByText('TFSA'));

    act(() => { vi.advanceTimersByTime(400); });
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a2'] });
  });

  it('submits the holdings id for a portfolio report', async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(
      <Picker
        accounts={accounts}
        choice={every()}
        onChange={onChange}
        mode="portfolio"
      />,
    );
    await open();
    fireEvent.click(screen.getByText('TFSA'));

    act(() => { vi.advanceTimersByTime(400); });
    expect(onChange).toHaveBeenCalledWith({ accountIds: ['a1'] });
  });

  // An orphan cash half holds no securities, so a portfolio report has no id
  // to submit for it and does not pretend otherwise.
  it('omits an account with no ledger for the mode', async () => {
    render(
      <Picker
        accounts={accounts}
        choice={every()}
        onChange={() => {}}
        mode="portfolio"
      />,
    );
    await open();
    expect(screen.queryByText('RRSP')).not.toBeInTheDocument();
  });
});
