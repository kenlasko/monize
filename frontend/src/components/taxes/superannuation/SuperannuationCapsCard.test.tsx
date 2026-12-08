import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import type { SuperannuationSummary } from '@/types/superannuation';
import { SuperannuationCapsCard } from './SuperannuationCapsCard';

const summary = (overrides: Partial<SuperannuationSummary> = {}): SuperannuationSummary => ({
  financialYear: 2027,
  startDate: '2026-07-01',
  endDate: '2027-06-30',
  currencyCode: 'AUD',
  unconfiguredRoles: [],
  funds: [],
  concessional: { cap: 32500, total: 24000, knownSubtotal: 24000, remaining: 8500, excludedAccountIds: [] },
  nonConcessional: { cap: 130000, total: 0, knownSubtotal: 0, remaining: 130000, excludedAccountIds: [] },
  ...overrides,
});

describe('SuperannuationCapsCard', () => {
  it('shows each cap with the room left', () => {
    render(<SuperannuationCapsCard summary={summary()} />);
    expect(screen.getByText('Concessional contributions')).toBeInTheDocument();
    expect(screen.getByText(/8,500\.00 left under the cap/)).toBeInTheDocument();
    expect(screen.getByText(/130,000\.00 left under the cap/)).toBeInTheDocument();
  });

  it('says how far over a cap the year is', () => {
    render(
      <SuperannuationCapsCard
        summary={summary({
          concessional: { cap: 32500, total: 33000, knownSubtotal: 33000, remaining: -500, excludedAccountIds: [] },
        })}
      />,
    );
    expect(screen.getByText(/500\.00 over the cap/)).toBeInTheDocument();
  });

  it('withholds a total a foreign fund holds part of, and shows the part counted', () => {
    render(
      <SuperannuationCapsCard
        summary={summary({
          concessional: { cap: 32500, total: null, knownSubtotal: 10000, remaining: null, excludedAccountIds: ['acc-nz'] },
        })}
      />,
    );
    expect(screen.getByText(/10,000\.00 counted so far/)).toBeInTheDocument();
    expect(screen.queryByText(/left under the cap/)).toHaveTextContent('130,000.00');
  });
});
