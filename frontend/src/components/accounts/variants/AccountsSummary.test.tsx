import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { render } from '@/test/render';
import { AccountsSummaryFolio, AccountsSummaryPebble, AccountsSummaryStandard } from './AccountsSummary';
import type { AccountsSummaryViewProps } from './accounts-summary-view';

const props = (over: Partial<AccountsSummaryViewProps> = {}): AccountsSummaryViewProps => ({
  accountCount: 15,
  netWorth: <span>NW-FIGURE</span>,
  assets: <span>ASSETS-FIGURE</span>,
  liabilities: <span>LIAB-FIGURE</span>,
  netWorthNegative: false,
  labels: { accounts: 'Accounts', netWorth: 'Net Worth', assets: 'Assets', liabilities: 'Liabilities' },
  children: <div>standard grid</div>,
  ...over,
});

describe('AccountsSummary variants', () => {
  it('Standard draws the card grid it is given', () => {
    render(<AccountsSummaryStandard {...props()} />);
    expect(screen.getByText('standard grid')).toBeInTheDocument();
    expect(screen.queryByText('NW-FIGURE')).not.toBeInTheDocument();
  });

  it('Folio sets a statement: net worth over ruled assets, liabilities and count', () => {
    render(<AccountsSummaryFolio {...props()} />);
    const block = screen.getByTestId('accounts-summary-statement');
    expect(block).toHaveTextContent('NW-FIGURE');
    expect(block).toHaveTextContent('Assets');
    expect(block).toHaveTextContent('ASSETS-FIGURE');
    expect(block).toHaveTextContent('LIAB-FIGURE');
    expect(block).toHaveTextContent('15');
    expect(screen.queryByText('standard grid')).not.toBeInTheDocument();
  });

  it('Pebble sets net worth in the ink block and the sides as blocks', () => {
    render(<AccountsSummaryPebble {...props()} />);
    const block = screen.getByTestId('accounts-summary-blocks');
    expect(block.querySelector('.ui-invert')).toHaveTextContent('NW-FIGURE');
    expect(block.querySelector('.ui-block-accent')).toHaveTextContent('ASSETS-FIGURE');
    expect(block).toHaveTextContent('LIAB-FIGURE');
    expect(block).toHaveTextContent('Accounts: 15');
  });

  it('Folio and Pebble draw the net worth history behind the Net Worth; Standard leaves it out', () => {
    const netWorthBackdrop = <div data-testid="backdrop" />;
    const folio = render(<AccountsSummaryFolio {...props({ netWorthBackdrop })} />);
    const folioBlock = screen.getByTestId('accounts-summary-net-worth');
    expect(folioBlock).toHaveClass('relative', 'isolate');
    expect(folioBlock.firstElementChild).toBe(screen.getByTestId('backdrop'));
    expect(folioBlock).toHaveTextContent('NW-FIGURE');
    folio.unmount();

    const pebble = render(<AccountsSummaryPebble {...props({ netWorthBackdrop })} />);
    const pebbleBlock = screen.getByTestId('accounts-summary-net-worth');
    expect(pebbleBlock).toHaveClass('ui-invert', 'ui-backdrop-host', 'relative', 'isolate');
    expect(pebbleBlock.firstElementChild).toBe(screen.getByTestId('backdrop'));
    pebble.unmount();

    render(<AccountsSummaryStandard {...props({ netWorthBackdrop })} />);
    expect(screen.queryByTestId('backdrop')).not.toBeInTheDocument();
  });

  it('Pebble keeps the words over the backdrop legible', () => {
    render(<AccountsSummaryPebble {...props({ netWorthBackdrop: <div data-testid="backdrop" /> })} />);
    const words = screen.getByText('NW-FIGURE').closest('.ui-backdrop-legible');
    expect(words).not.toBeNull();
    expect(words).toHaveTextContent('Net Worth');
    expect(words).toHaveTextContent('Accounts: 15');
  });
});
