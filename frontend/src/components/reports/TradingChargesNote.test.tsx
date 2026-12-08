import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { InvestmentGainNote, TradingChargesNote } from './TradingChargesNote';

describe('TradingChargesNote (INV-CHARGE-006)', () => {
  it('says how much of the figure is also inside a cost basis or a realized gain', () => {
    render(<TradingChargesNote amount={25.25} currency="USD" />);
    expect(screen.getByRole('note')).toHaveTextContent(
      'Of this, $25.25 is investment trading fees and taxes, which are also inside your investment cost basis and realized gains.',
    );
  });

  it.each([0, null, undefined])(
    'renders nothing for %s: a known zero needs no note, an unknown part has none',
    (amount) => {
      render(<TradingChargesNote amount={amount} currency="USD" />);
      expect(screen.queryByTestId('trading-charges-note')).not.toBeInTheDocument();
    },
  );

  it("uses the caller's formatter and renders as a span inside phrasing content", () => {
    render(
      <button type="button">
        <TradingChargesNote amount={4.95} format={(n) => 'CA$' + n} as="span" compact />
      </button>,
    );
    const note = screen.getByTestId('trading-charges-note');
    expect(note.tagName).toBe('SPAN');
    expect(note).toHaveClass('text-xs');
    expect(note).toHaveTextContent('Of this, CA$4.95 is investment trading fees and taxes');
  });
});

describe('InvestmentGainNote (INV-CHARGE-006)', () => {
  it('says a gain is after fees and taxes and a categorized one is also in category reports', () => {
    render(<InvestmentGainNote />);
    expect(screen.getByRole('note')).toHaveTextContent(
      'Gains and cost basis are after investment fees and taxes. A fee or tax you give a category also appears in your category reports.',
    );
  });
});
