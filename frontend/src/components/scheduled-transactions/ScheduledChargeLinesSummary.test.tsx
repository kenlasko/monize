import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@/test/render';
import {
  ScheduledChargeLinesSummary,
  ScheduledSplitChargeLinesSummary,
} from './ScheduledChargeLinesSummary';
import type { ScheduledInvestmentCharge } from '@/types/scheduled-transaction';

const line = (over: Partial<ScheduledInvestmentCharge>): ScheduledInvestmentCharge => ({
  id: `l-${String(over.amount)}`,
  kind: 'FEE',
  amount: 0,
  categoryId: null,
  category: null,
  memo: null,
  sortOrder: 0,
  ...over,
});

describe('ScheduledChargeLinesSummary (docs/specs/investment-charges.md 2.4)', () => {
  it('lists the template lines in order with their names, their total and the income category', () => {
    render(
      <ScheduledChargeLinesSummary
        schedule={{
          currencyCode: 'USD',
          investmentCharges: [
            line({ kind: 'TAX', amount: 0.94, sortOrder: 1 }),
            line({
              kind: 'TAX',
              amount: 1.5,
              sortOrder: 0,
              categoryId: 'cat-wht',
              category: { id: 'cat-wht', name: 'Withholding' },
            }),
            line({ amount: 0.06, sortOrder: 2, memo: 'Bank fee' }),
          ],
          investmentIncomeCategory: { id: 'cat-div', name: 'Dividends' },
        }}
      />,
    );
    const summary = screen.getByTestId('scheduled-charges-summary');
    const items = within(summary).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^TaxWithholding.*1\.50/),
      expect.stringMatching(/^Tax.*0\.94/),
      expect.stringMatching(/^FeeBank fee.*0\.06/),
    ]);
    expect(summary.textContent).toContain('2.50');
    expect(summary.textContent).toContain('Dividends');
    expect(summary.textContent).toContain('Edit the schedule to change them.');
  });

  it('shows the income category alone when the schedule holds no lines', () => {
    render(
      <ScheduledChargeLinesSummary
        schedule={{
          currencyCode: 'USD',
          investmentCharges: [],
          investmentIncomeCategory: { id: 'cat-div', name: 'Dividends' },
        }}
      />,
    );
    const summary = screen.getByTestId('scheduled-charges-summary');
    expect(within(summary).queryAllByRole('listitem')).toHaveLength(0);
    expect(summary.textContent).toContain('Dividends');
  });

  it('renders nothing for a schedule with neither', () => {
    render(
      <ScheduledChargeLinesSummary
        schedule={{ currencyCode: 'USD', investmentCharges: undefined, investmentIncomeCategory: null }}
      />,
    );
    expect(screen.queryByTestId('scheduled-charges-summary')).not.toBeInTheDocument();
  });
});

describe('ScheduledSplitChargeLinesSummary', () => {
  const split = (over: Record<string, unknown>) =>
    ({
      id: 'sp',
      scheduledTransactionId: 's1',
      categoryId: null,
      category: null,
      transferAccountId: null,
      transferAccount: null,
      amount: 0,
      memo: null,
      createdAt: '',
      ...over,
    }) as never;

  it("shows each investment line's template under its security, in that security's currency", () => {
    render(
      <ScheduledSplitChargeLinesSummary
        schedule={{
          currencyCode: 'EUR',
          splits: [
            split({ id: 'cat', categoryId: 'cat-1' }),
            split({
              id: 'inv',
              investmentAction: 'DIVIDEND',
              investmentSecurity: { symbol: 'GEV', name: 'GE Vernova', currencyCode: 'USD' },
              investmentCharges: [line({ kind: 'TAX', amount: 1.5 })],
              investmentIncomeCategory: { id: 'cat-div', name: 'Dividends' },
            }),
          ],
        }}
      />,
    );
    const summaries = screen.getAllByTestId('scheduled-charges-summary');
    expect(summaries).toHaveLength(1);
    expect(within(summaries[0]).getByText('GEV')).toBeInTheDocument();
    expect(within(summaries[0]).getByText('Dividends')).toBeInTheDocument();
    // In the security's US dollars, not the schedule's euros.
    const amount = within(summaries[0]).getByRole('listitem').textContent;
    expect(amount).toContain('$1.50');
    expect(amount).not.toContain('€');
  });

  it('shows nothing for a split with no investment line, or one holding neither', () => {
    const { container } = render(
      <ScheduledSplitChargeLinesSummary
        schedule={{
          currencyCode: 'CAD',
          splits: [
            split({ id: 'cat', categoryId: 'cat-1' }),
            split({ id: 'inv', investmentAction: 'BUY', investmentCharges: [] }),
          ],
        }}
      />,
    );
    expect(container.querySelector('[data-testid="scheduled-charges-summary"]')).toBeNull();
  });
});
