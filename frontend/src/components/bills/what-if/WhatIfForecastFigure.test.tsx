import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/render';
import type { WhatIfPoint } from '@/lib/what-if/compare';
import { WhatIfTooltip } from './WhatIfForecastFigure';

const point = (transactions: object[]) =>
  ({ date: '2031-01-05', baseline: 200, scenario: -150, difference: -350, transactions }) as unknown as WhatIfPoint;

function renderTooltip(transactions: object[], accountNames?: ReadonlyMap<string, string>) {
  render(
    <WhatIfTooltip
      active
      payload={[{ payload: point(transactions) }]}
      formatValue={(value) => `$${value}`}
      formatChange={(value) => `$${value}`}
      accountNames={accountNames}
    />,
  );
}

describe('WhatIfTooltip', () => {
  it('names the account of each payment where several are added up', () => {
    renderTooltip(
      [{ name: 'Savings plan', amount: -500, accountId: 'a' }, { name: 'Savings plan', amount: 500, accountId: 'b' }],
      new Map([['a', 'Chequing'], ['b', 'Savings']]),
    );
    expect(screen.getByText(/Savings plan.*Chequing/)).toBeInTheDocument();
    expect(screen.getByText(/Savings plan.*Savings\b/)).toBeInTheDocument();
  });

  it('says that an overdue payment is on the first day', () => {
    renderTooltip([{ name: 'Rent', amount: -800, accountId: 'a', scheduledTransactionId: 's', overdueOriginalDate: '2030-12-30' }]);
    expect(screen.getByText(/overdue/i)).toBeInTheDocument();
  });
});
