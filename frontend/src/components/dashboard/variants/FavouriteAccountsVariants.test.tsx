import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { FavouriteAccountsFolio } from './FavouriteAccountsFolio';
import { FavouriteAccountsPebble } from './FavouriteAccountsPebble';
import { FavouriteAccountsStandard } from './FavouriteAccountsStandard';
import type { FavouriteAccountRow, FavouriteAccountsViewProps } from './favourite-accounts-view';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/dashboard' }));

const row = (over: Partial<FavouriteAccountRow>): FavouriteAccountRow => ({
  id: 'visa',
  name: 'Visa Rewards',
  institution: 'TD Canada Trust',
  value: { known: true, amount: -637.54, currencyCode: 'USD', foreign: false, text: '-$637.54', breakdown: null },
  statementDueDay: 15,
  statementSettlementDay: 25,
  open: vi.fn(),
  ...over,
});

const props = (over: Partial<FavouriteAccountsViewProps> = {}): FavouriteAccountsViewProps => ({
  rows: [
    row({}),
    row({ id: 'brk', name: 'Brokerage', institution: null, value: { known: false }, statementDueDay: null }),
    row({
      id: 'eur',
      name: 'Euro Savings',
      institution: 'N26',
      value: { known: true, amount: 100, currencyCode: 'EUR', foreign: true, text: '€100.00 EUR', breakdown: null },
      statementDueDay: null,
    }),
  ],
  reordering: false,
  onToggleReorder: vi.fn(),
  onMove: vi.fn(),
  drag: { dragIndex: null, rowProps: () => ({}) as never, dropIndicator: () => null },
  ...over,
});

describe.each([
  ['Folio', FavouriteAccountsFolio],
  ['Pebble', FavouriteAccountsPebble],
])('FavouriteAccounts%s', (_name, Variant) => {
  it('draws each account as one button that opens it, with its institution and due day', () => {
    const p = props();
    render(<Variant {...p} />);
    const visa = screen.getByRole('button', { name: /Visa Rewards/ });
    expect(visa).toHaveTextContent('TD Canada Trust · due 15th');
    expect(visa).toHaveTextContent('-$637.54');
    fireEvent.click(visa);
    expect(p.rows[0].open).toHaveBeenCalled();
  });

  it('says a holdings value it cannot work out is unknown, and names a foreign currency', () => {
    render(<Variant {...props()} />);
    expect(screen.getByRole('button', { name: /Brokerage/ })).not.toHaveTextContent('$');
    expect(screen.getByRole('button', { name: /Euro Savings/ })).toHaveTextContent('€100.00 EUR');
  });

  it('switches to the Standard tiles, with their arrows, while reordering', () => {
    const onToggleReorder = vi.fn();
    const { rerender } = render(<Variant {...props({ onToggleReorder })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reorder' }));
    expect(onToggleReorder).toHaveBeenCalled();
    rerender(<Variant {...props({ reordering: true })} />);
    expect(screen.getAllByTitle('Move up')).toHaveLength(3);
  });

  it("shows the institution's logo beside the account it belongs to", () => {
    const p = props({
      rows: [row({ institutionLogo: { id: 'inst-1', name: 'TD Bank', hasLogo: true } })],
    });
    render(<Variant {...p} />);
    expect(screen.getByRole('img', { name: 'TD Bank' })).toBeInTheDocument();
  });

  it("draws the account's own icon in place of its institution's logo", () => {
    const p = props({
      rows: [row({ icon: 'piggy-bank', institutionLogo: { id: 'inst-1', name: 'TD Bank', hasLogo: true } })],
    });
    render(<Variant {...p} />);
    expect(screen.getByTestId('account-icon')).toHaveAttribute('data-icon', 'piggy-bank');
    expect(screen.queryByRole('img', { name: 'TD Bank' })).not.toBeInTheDocument();
  });
});

it('Folio stays the star when there is no institution logo, as Standard does', () => {
  render(<FavouriteAccountsFolio {...props({ rows: [row({})] })} />);
  expect(screen.getByTestId('favourite-account-star')).toBeInTheDocument();
});

it("Pebble keeps the account's letter disc when there is no institution logo", () => {
  render(<FavouriteAccountsPebble {...props({ rows: [row({})] })} />);
  expect(screen.getByText('V')).toBeInTheDocument();
});

/**
 * A long account name is cut short inside its card, never widening the card
 * past the widget (#3042). jsdom has no layout, so this pins the mechanism:
 * the name truncates, and every box between it and the row that is a flex
 * item carries `min-w-0`, without which a flex item cannot shrink below its
 * content and `truncate` never takes effect.
 */
describe.each([
  ['Standard', FavouriteAccountsStandard],
  ['Folio', FavouriteAccountsFolio],
  ['Pebble', FavouriteAccountsPebble],
])('FavouriteAccounts%s with a long account name', (_name, Variant) => {
  it('lets the name truncate rather than overflow the widget', () => {
    const longName = 'Joint Chequing Account With A Very Long Name That Does Not Fit On A Phone';
    render(<Variant {...props({ rows: [row({ name: longName })] })} />);
    const nameEl = screen.getByText(longName);
    expect(nameEl.className).toContain('truncate');
    const rowEl = screen.getByTestId('favourite-account-row-visa');
    for (let el: HTMLElement = nameEl; el !== rowEl; el = el.parentElement!) {
      const parent = el.parentElement!;
      if (/(^|\s)flex(\s|$)/.test(parent.className)) {
        expect(el.className, `<${el.tagName.toLowerCase()} class="${el.className}">`).toMatch(/(^|\s)min-w-0(\s|$)/);
      }
    }
  });
});
