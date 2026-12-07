import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import type { SuperFundYear } from '@/types/superannuation';
import { SuperannuationFundsTable } from './SuperannuationFundsTable';

const fund = (overrides: Partial<SuperFundYear> = {}): SuperFundYear => ({
  fundId: 'fund-1',
  accountId: 'acc-1',
  accountName: 'Industry Super',
  currencyCode: 'AUD',
  preservationDate: '2045-07-01',
  preserved: true,
  amounts: {
    employer: 18000,
    salarySacrifice: 6000,
    personalConcessional: 0,
    nonConcessional: 0,
    fees: 120,
    insurance: 480,
    tax: 0,
  },
  concessionalTotal: 24000,
  nonConcessionalTotal: 0,
  deductionsTotal: 600,
  uncategorisedTransfersIn: { count: 0, amount: 0 },
  ...overrides,
});

describe('SuperannuationFundsTable', () => {
  it('lists each role for each fund and its preservation', () => {
    render(<SuperannuationFundsTable funds={[fund()]} />);
    expect(screen.getByText('Industry Super')).toBeInTheDocument();
    expect(screen.getByText('Employer (SG)')).toBeInTheDocument();
    expect(screen.getByText(/18,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Preserved until/)).toBeInTheDocument();
  });

  it('says when no access date is set, or the fund is accessible', () => {
    render(
      <SuperannuationFundsTable
        funds={[
          fund({ preserved: null, preservationDate: null }),
          fund({ fundId: 'fund-2', preserved: false, preservationDate: '2020-01-01' }),
        ]}
      />,
    );
    expect(screen.getByText('Access date not set')).toBeInTheDocument();
    expect(screen.getByText(/Accessible since/)).toBeInTheDocument();
  });

  it('reports uncategorised transfers in rather than counting them', () => {
    render(<SuperannuationFundsTable funds={[fund({ uncategorisedTransfersIn: { count: 2, amount: 5000 } })]} />);
    expect(screen.getByText(/2 transfers in totalling .*5,000\.00 have no category/)).toBeInTheDocument();
  });
});
