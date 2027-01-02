import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { render } from '@/test/render';
import { SecurityAboutCard } from './SecurityAboutCard';
import type { Security } from '@/types/investment';

function security(overrides: Partial<Security> = {}): Security {
  return {
    id: 'sec-1',
    symbol: 'IUSQ',
    name: 'All World',
    securityType: 'ETF',
    exchange: 'XETRA',
    currencyCode: 'EUR',
    description: null,
    tags: [],
    isActive: true,
    isFavourite: false,
    skipPriceUpdates: false,
    sector: null,
    industry: null,
    sectorWeightings: null,
    countryWeightings: null,
    assetWeightings: null,
    website: null,
    irWebsite: null,
    quoteProvider: 'yahoo',
    msnInstrumentId: null,
    lastPriceSource: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SecurityAboutCard', () => {
  it('shows the stored description', () => {
    render(
      <SecurityAboutCard
        security={security({ description: 'Tracks developed and emerging markets.' })}
      />,
    );
    expect(
      screen.getByText('Tracks developed and emerging markets.'),
    ).toBeInTheDocument();
  });

  it('says there is no description rather than leaving a gap', () => {
    render(<SecurityAboutCard security={security()} />);
    expect(
      screen.getByText('No description has been saved for this security.'),
    ).toBeInTheDocument();
  });

  it('drops the classification rows a security has no values for', () => {
    render(<SecurityAboutCard security={security()} />);
    // A thinly-filled security should read as a short list, not a column of
    // dashes -- KeyValueList drops empty rows for exactly this reason.
    expect(screen.queryByText('Sector')).not.toBeInTheDocument();
    expect(screen.queryByText('Industry')).not.toBeInTheDocument();
    expect(screen.queryByText('Country')).not.toBeInTheDocument();
  });

  it('lists the sector and industry when the provider supplied them', () => {
    render(
      <SecurityAboutCard
        security={security({ sector: 'Technology', industry: 'Semiconductors' })}
      />,
    );
    expect(screen.getByText('Technology')).toBeInTheDocument();
    expect(screen.getByText('Semiconductors')).toBeInTheDocument();
  });

  describe('countries', () => {
    it('joins the stored country weightings into one line', () => {
      render(
        <SecurityAboutCard
          security={security({
            countryWeightings: [
              { name: 'United States', weight: 0.6 },
              { name: 'Japan', weight: 0.4 },
            ],
          })}
        />,
      );
      expect(screen.getByText('United States, Japan')).toBeInTheDocument();
    });

    it('drops the row when the weightings carry no names', () => {
      render(
        <SecurityAboutCard
          security={security({ countryWeightings: [{ name: '', weight: 1 }] })}
        />,
      );
      expect(screen.queryByText('Country')).not.toBeInTheDocument();
    });
  });

  describe('tags', () => {
    it('renders each tag in its own colour', () => {
      render(
        <SecurityAboutCard
          security={security({
            tags: [
              { id: 't1', name: 'core', color: '#ff0000' },
              { id: 't2', name: 'accumulating', color: null },
            ],
          } as Partial<Security>)}
        />,
      );
      expect(screen.getByText('core')).toBeInTheDocument();
      // A tag with no colour of its own still renders, in the neutral fallback:
      // a user-chosen entity colour is never themed, and never required either.
      expect(screen.getByText('accumulating')).toBeInTheDocument();
    });

    it('drops the row for an untagged security', () => {
      render(<SecurityAboutCard security={security({ tags: [] })} />);
      expect(screen.queryByText('Tags')).not.toBeInTheDocument();
    });
  });

  describe('the two addresses', () => {
    it('links to each one, showing the host', () => {
      render(
        <SecurityAboutCard
          security={security({
            website: 'https://www.apple.com',
            irWebsite: 'https://investor.apple.com',
          })}
        />,
      );

      const site = screen.getByRole('link', { name: 'apple.com' });
      expect(site).toHaveAttribute('href', 'https://www.apple.com');
      // Opens away from the app, and the destination has no business learning
      // which page the reader came from.
      expect(site).toHaveAttribute('target', '_blank');
      expect(site).toHaveAttribute('rel', 'noopener noreferrer');
      expect(
        screen.getByRole('link', { name: 'investor.apple.com' }),
      ).toBeInTheDocument();
    });

    it('drops the row when an address is not stored', () => {
      // These used to read "Not stored yet" because there was no column. There
      // is one now, so an unset field behaves like every other empty row.
      render(<SecurityAboutCard security={security()} />);
      expect(screen.queryByText('Website')).not.toBeInTheDocument();
      expect(screen.queryByText('IR Website')).not.toBeInTheDocument();
    });

    it('refuses to build a link from an address that is not http(s)', () => {
      // The value reaches here from the database; the backend normalises what it
      // stores, but a link built from an unchecked string is a link that can run
      // something.
      render(
        <SecurityAboutCard
          security={security({ website: 'javascript:alert(1)' })}
        />,
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByText('Website')).not.toBeInTheDocument();
    });

    it('shows one address without implying the other exists', () => {
      render(
        <SecurityAboutCard security={security({ website: 'https://vanguard.co.uk' })} />,
      );
      expect(screen.getByRole('link', { name: 'vanguard.co.uk' })).toBeInTheDocument();
      expect(screen.queryByText('IR Website')).not.toBeInTheDocument();
    });
  });
});

describe('SecurityAboutCard option details', () => {
  it('shows a traded option with a link to its underlying', () => {
    render(
      <SecurityAboutCard
        security={security({
          securityType: 'OPTION',
          currencyCode: 'USD',
          optionRight: 'CALL',
          strikePrice: 300,
          expirationDate: '2027-12-17',
          contractSize: 100,
          underlyingSecurityId: 'u1',
        })}
        underlying={{ id: 'u1', symbol: 'AVGO', name: 'Broadcom Inc.' }}
      />,
    );
    expect(screen.getByRole('link', { name: 'AVGO' })).toHaveAttribute('href', '/securities/u1');
    expect(screen.getByText('Call')).toBeInTheDocument();
    expect(screen.getByText('Strike price')).toBeInTheDocument();
    expect(screen.getByText('Expiration date')).toBeInTheDocument();
    expect(screen.getByText('Contract size')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.queryByText('Grant date')).not.toBeInTheDocument();
    expect(screen.queryByText('Tax treatment')).not.toBeInTheDocument();
  });

  it('shows the grant date and tax treatment of an employee option', () => {
    render(
      <SecurityAboutCard
        security={security({
          securityType: 'EMPLOYEE_OPTION',
          optionRight: 'CALL',
          strikePrice: 350,
          expirationDate: '2030-01-15',
          contractSize: 1,
          grantDate: '2024-01-15',
          optionTaxKind: 'ISO',
        })}
      />,
    );
    expect(screen.getByText('Grant date')).toBeInTheDocument();
    expect(screen.getByText('Incentive (ISO)')).toBeInTheDocument();
    // No underlying was resolved: the row is dropped, not shown as an id.
    expect(screen.queryByText('Underlying')).not.toBeInTheDocument();
  });

  it('shows no option rows for a stock', () => {
    render(<SecurityAboutCard security={security({ securityType: 'STOCK' })} />);
    expect(screen.queryByText('Strike price')).not.toBeInTheDocument();
    expect(screen.queryByText('Underlying')).not.toBeInTheDocument();
  });

  describe('GIC terms', () => {
    const terms = {
      id: 'term-1',
      previousId: null,
      nextIds: [],
      contractNumber: 'EXAMPLE-001',
      annualRate: 3.5,
      issueDate: '2025-09-24',
      maturityDate: '2026-09-24',
      paymentFrequency: 'MONTHLY',
      paymentDay: 'MONTH_END',
      compounding: null,
      dayCount: null,
    } as const;
    const show = (overrides: Partial<Security>) =>
      render(<SecurityAboutCard security={security({ securityType: 'GIC', ...overrides })} />);

    it('shows each term the contract states and drops the rest', () => {
      show({ termDeposit: { ...terms, nextIds: [] } });
      expect(screen.getByText('Annual rate').nextElementSibling).toHaveTextContent('3.5%');
      expect(screen.getByText('Issue date')).toBeInTheDocument();
      expect(screen.getByText('Maturity date')).toBeInTheDocument();
      expect(screen.getByText('Monthly')).toBeInTheDocument();
      expect(screen.getByText('Last day of the month')).toBeInTheDocument();
      expect(screen.getByText('EXAMPLE-001')).toBeInTheDocument();
      expect(screen.queryByText('Compounding')).not.toBeInTheDocument();
      expect(screen.queryByText('Day count')).not.toBeInTheDocument();
    });

    it('shows a rate of zero as a rate', () => {
      show({ termDeposit: { ...terms, nextIds: [], annualRate: 0 } });
      expect(screen.getByText('Annual rate').nextElementSibling).toHaveTextContent('0%');
    });

    it('shows no term rows for a GIC without terms', () => {
      show({ termDeposit: null });
      expect(screen.queryByText('Annual rate')).not.toBeInTheDocument();
    });
  });
});
