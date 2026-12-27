import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { UpcomingBillsListFolio } from './UpcomingBillsListFolio';
import { UpcomingBillsListPebble } from './UpcomingBillsListPebble';
import { UpcomingBillsListStandard } from './UpcomingBillsListStandard';
import type { UpcomingBillRow, UpcomingBillsListProps } from './upcoming-bills-view';

const row = (over: Partial<UpcomingBillRow>): UpcomingBillRow => ({
  id: 'a',
  name: 'Hydro Bill',
  payee: 'Hydro One',
  dueDate: '2026-11-21',
  overdue: false,
  dueLabel: 'Tomorrow',
  dueClass: '',
  kind: 'bill',
  typeBadge: null,
  amountText: '-$120.00',
  amountClass: 'text-red-600',
  manual: true,
  estimated: false,
  overdraftNotes: [],
  ...over,
});

const days = Array.from({ length: 14 }, (_, i) => ({
  date: `2026-11-${String(20 + i).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01'),
  isToday: i === 0,
  items: [] as UpcomingBillsListProps['strip']['days'][number]['items'],
}));
days[1].items = [{ id: 'a', name: 'Hydro Bill', kind: 'bill', payee: 'Hydro One', magnitude: 120, currencyCode: 'USD' }];
days[2].items = [{ id: 'b', name: 'Salary', kind: 'deposit', payee: null, magnitude: 2250, currencyCode: 'USD' }];

const base = (onOpen = vi.fn(), onShowAll = vi.fn()): UpcomingBillsListProps => ({
  rows: [
    row({}),
    row({ id: 'b', name: 'Salary', payee: null, kind: 'deposit', amountText: '+$2,250.00', manual: false, dueDate: '2026-11-22' }),
    row({ id: 'c', name: 'Gift', payee: null, kind: 'transfer', amountText: null, manual: false, dueDate: '2026-11-22' }),
  ],
  hiddenCount: 7,
  strip: { days, scaleMax: 2250 },
  onOpen,
  onShowAll,
});

/** The same list, its transfer overdrawing an account. */
const overdrawing = (): UpcomingBillsListProps => {
  const props = base();
  const rows = props.rows.map((r) =>
    r.id === 'c' ? { ...r, overdraftNotes: ['Would take Chequing to -$80.00 on Nov 22'] } : r,
  );
  return { ...props, rows };
};

describe.each([
  ['Folio', UpcomingBillsListFolio],
  ['Pebble', UpcomingBillsListPebble],
])('UpcomingBillsList%s', (_name, Variant) => {
  it('lists every occurrence as a button that posts it, an unknown amount said as one', () => {
    const onOpen = vi.fn();
    render(<Variant {...base(onOpen)} />);
    // The Pebble day chips' dots are tooltip triggers (aria-expanded), not rows.
    const buttons = screen
      .getAllByRole('button', { name: /Hydro Bill|Salary|Gift/ })
      .filter((button) => !button.hasAttribute('aria-expanded'));
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveTextContent('Hydro One');
    expect(buttons[0]).toHaveTextContent('-$120.00');
    fireEvent.click(buttons[1]);
    expect(onOpen).toHaveBeenCalledWith('b');
    expect(buttons[2]).not.toHaveTextContent('$');
  });

  it('says in the row itself which account an occurrence overdraws, and only there', () => {
    render(<Variant {...overdrawing()} />);
    // Part of the button's name, so it is read out with the row and not as a picture.
    expect(
      screen.getByRole('button', { name: /Gift.*Would take Chequing to -\$80\.00 on Nov 22/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('upcoming-bill-overdraft')).toHaveLength(1);
  });

  it('offers the occurrences beyond the list', () => {
    const onShowAll = vi.fn();
    render(<Variant {...base(vi.fn(), onShowAll)} />);
    fireEvent.click(screen.getByRole('button', { name: '+7 more' }));
    expect(onShowAll).toHaveBeenCalled();
  });

  it('says what a day-chip dot is on hover, closing when the pointer leaves', () => {
    if (_name === 'Folio') return;
    render(<Variant {...base()} />);
    const dot = screen.getByRole('button', { name: 'Hydro Bill · Hydro One · Bill · -$120.00' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerEnter(dot, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Hydro Bill · Hydro One · Bill · -$120.00');
    fireEvent.pointerLeave(dot, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('draws the two weeks under one accessible name', () => {
    render(<Variant {...base()} />);
    expect(screen.getByLabelText(/The next two weeks/)).toBeInTheDocument();
  });
});

describe('UpcomingBillsListStandard', () => {
  it('says in the row itself which account an occurrence overdraws', () => {
    render(<UpcomingBillsListStandard {...overdrawing()} />);
    expect(
      screen.getByRole('button', { name: /Gift.*Would take Chequing to -\$80\.00 on Nov 22/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('upcoming-bill-overdraft')).toHaveLength(1);
  });
});

describe('UpcomingBillsListFolio', () => {
  it('prints a day once, at the head of its occurrences', () => {
    render(<UpcomingBillsListFolio {...base()} />);
    const items = screen.getAllByRole('listitem');
    expect(items[1].querySelector('span')?.textContent).not.toBe('');
    expect(items[2].querySelector('span')?.textContent).toBe('');
  });
});

describe('UpcomingBillsListFolio day strip', () => {
  it("opens a day's bills and deposits when its column is clicked", () => {
    render(<UpcomingBillsListFolio {...base()} />);
    const columns = screen.getByLabelText(/The next two weeks/).querySelectorAll('button');
    expect(columns).toHaveLength(14);
    fireEvent.click(columns[1]);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Hydro Bill')).toBeInTheDocument();
    expect(dialog.getByText('Hydro One · Bill')).toBeInTheDocument();
    expect(dialog.getByText('-$120.00')).toBeInTheDocument();
  });

  it('says a day has nothing scheduled when it is empty', () => {
    render(<UpcomingBillsListFolio {...base()} />);
    fireEvent.click(screen.getByLabelText(/The next two weeks/).querySelectorAll('button')[0]);
    expect(
      within(screen.getByRole('dialog')).getByText('No bills or deposits are scheduled for this day.'),
    ).toBeInTheDocument();
  });
});

describe('UpcomingBillsListPebble', () => {
  it('marks today among the fourteen day chips', () => {
    render(<UpcomingBillsListPebble {...base()} />);
    const chips = screen.getByLabelText(/The next two weeks/).querySelectorAll('li');
    expect(chips).toHaveLength(14);
    expect(chips[0]).toHaveAttribute('aria-current', 'date');
  });

  it("opens a day's bills and deposits when its date is clicked", () => {
    render(<UpcomingBillsListPebble {...base()} />);
    const chips = screen.getByLabelText(/The next two weeks/).querySelectorAll('li');
    fireEvent.click(chips[1].querySelector('button')!);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Hydro Bill')).toBeInTheDocument();
    expect(dialog.getByText('Hydro One · Bill')).toBeInTheDocument();
    expect(dialog.getByText('-$120.00')).toBeInTheDocument();
  });

  it('says a day has nothing scheduled when it is empty', () => {
    render(<UpcomingBillsListPebble {...base()} />);
    const chips = screen.getByLabelText(/The next two weeks/).querySelectorAll('li');
    fireEvent.click(chips[0].querySelector('button')!);
    expect(
      within(screen.getByRole('dialog')).getByText('No bills or deposits are scheduled for this day.'),
    ).toBeInTheDocument();
  });
});
