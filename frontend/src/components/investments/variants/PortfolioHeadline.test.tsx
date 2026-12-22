import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { render } from '@/test/render';
import {
  PortfolioHeadlineFolio,
  PortfolioHeadlinePebble,
  PortfolioHeadlineStandard,
  type PortfolioHeadlineViewProps,
} from './PortfolioHeadline';

const props: PortfolioHeadlineViewProps = {
  label: 'Total Portfolio Value',
  amount: 160433.56,
  foreignCurrency: null,
  valueText: '$160,433.56',
  approx: null,
  gain: { label: 'Gain/Loss', direction: 'up', text: '+$15,528.02 · +10.7%' },
};

describe('PortfolioHeadline', () => {
  it('Standard prints the plain string', () => {
    render(<PortfolioHeadlineStandard {...props} />);
    expect(screen.getByText('Total Portfolio Value')).toBeInTheDocument();
    expect(screen.getByText('$160,433.56')).toBeInTheDocument();
  });

  it('Folio sets the total as a statement figure with a label', () => {
    render(<PortfolioHeadlineFolio {...props} />);
    expect(screen.getByText('Total Portfolio Value')).toHaveClass('ui-figure-label');
    expect(screen.getByTestId('portfolio-headline')).toHaveTextContent('$160,433.56');
  });

  it('Pebble sets the total on the ink block with the gain as a pill', () => {
    render(<PortfolioHeadlinePebble {...props} />);
    expect(screen.getByTestId('portfolio-headline')).toHaveClass('ui-invert', 'ui-ink-block');
    expect(screen.getByTestId('portfolio-headline')).toHaveTextContent('$160,433.56');
    expect(screen.getByTestId('portfolio-headline-pill')).toHaveTextContent('+$15,528.02');
  });

  it('Pebble says the gain caption to a screen reader only, inside the pill', () => {
    render(<PortfolioHeadlinePebble {...props} />);
    const caption = screen.getByText('Gain/Loss');
    expect(caption).toHaveClass('sr-only');
    expect(screen.getByTestId('portfolio-headline-pill')).toContainElement(caption);
  });

  it('Pebble keeps the words over the backdrop legible', () => {
    render(<PortfolioHeadlinePebble {...props} approx={'≈ $1.00 USD'} />);
    const headline = screen.getByTestId('portfolio-headline');
    expect(headline).toHaveClass('ui-backdrop-host');
    const words = screen.getByText('Total Portfolio Value').closest('.ui-backdrop-legible');
    expect(words).not.toBeNull();
    expect(words).toHaveTextContent('≈ $1.00 USD');
    expect(words).toContainElement(screen.getByTestId('portfolio-headline-pill'));
    // The pill's translucent tint is laid on the block's own surface.
    expect(screen.getByTestId('portfolio-headline-pill').parentElement).toHaveClass(
      'bg-(--ui-backdrop-surface)',
    );
  });

  it('Folio and Pebble draw the value history behind the headline; Standard leaves it out', () => {
    const backdrop = <div data-testid="backdrop" />;
    const { unmount } = render(<PortfolioHeadlineFolio {...props} backdrop={backdrop} />);
    expect(screen.getByTestId('portfolio-headline')).toHaveClass('relative', 'isolate');
    expect(screen.getByTestId('portfolio-headline').firstElementChild).toBe(screen.getByTestId('backdrop'));
    unmount();

    const pebble = render(<PortfolioHeadlinePebble {...props} backdrop={backdrop} />);
    expect(screen.getByTestId('portfolio-headline')).toHaveClass('relative', 'isolate');
    expect(screen.getByTestId('portfolio-headline').firstElementChild).toBe(screen.getByTestId('backdrop'));
    pebble.unmount();

    render(<PortfolioHeadlineStandard {...props} backdrop={backdrop} />);
    expect(screen.queryByTestId('backdrop')).not.toBeInTheDocument();
  });

  it('Pebble fills the block with the chart and lays the figures over it', () => {
    render(<PortfolioHeadlinePebble {...props} chart={<div data-testid="chart" />} />);
    const headline = screen.getByTestId('portfolio-headline');
    const slot = screen.getByTestId('portfolio-headline-chart');
    // Placed against the block itself, not in a column beside the figures.
    expect(slot.parentElement).toBe(headline);
    expect(slot).toHaveClass('absolute', 'inset-x-3', 'top-0');
    expect(slot).toContainElement(screen.getByTestId('chart'));
    // After the chart in the block, so painted over it, and transparent to the
    // pointer so the chart under the words still answers it.
    const figures = slot.nextElementSibling;
    expect(figures).toHaveClass('relative', 'pointer-events-none');
    expect(figures).toHaveTextContent('$160,433.56');
    expect(figures).toContainElement(screen.getByTestId('portfolio-headline-pill'));
  });

  it('Pebble keeps no place for a chart the screen did not pass', () => {
    render(<PortfolioHeadlinePebble {...props} />);
    expect(screen.queryByTestId('portfolio-headline-chart')).not.toBeInTheDocument();
  });

  it('names a foreign currency beside the figure and keeps the approximation', () => {
    render(
      <PortfolioHeadlinePebble {...props} foreignCurrency="EUR" approx={'≈ $1.00 USD'} />,
    );
    expect(screen.getByText('EUR')).toBeInTheDocument();
    expect(screen.getByText('≈ $1.00 USD')).toBeInTheDocument();
  });
});
