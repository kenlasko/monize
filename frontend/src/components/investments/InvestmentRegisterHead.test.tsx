import { describe, it, expect } from 'vitest';
import { render } from '@/test/render';
import { InvestmentTransactionList } from './InvestmentTransactionList';
import { BROKERAGE_COLUMN_CLASS, BROKERAGE_TABLE_CONTAINER } from './InvestmentRegisterHead';
import type { InvestmentTransaction } from '@/types/investment';

const tx = {
  id: 't1',
  accountId: 'a1',
  securityId: 's1',
  action: 'BUY',
  transactionDate: '2024-01-15',
  quantity: 10,
  price: 150,
  commission: 0,
  totalAmount: 1500,
  status: 'UNRECONCILED',
  security: { id: 's1', symbol: 'AAPL', name: 'Apple Inc.', currencyCode: 'USD' },
} as unknown as InvestmentTransaction;

describe('the brokerage register measures its columns on the table', () => {
  // The filter panel takes 375px of the window. Columns chosen by the window's
  // width stayed on then, and the pinned Actions cell covered the total.
  it('names no window width in any column', () => {
    for (const className of Object.values(BROKERAGE_COLUMN_CLASS)) {
      expect(className).toMatch(/^$|^hidden @min-\[\d+px\]\/brokerage:table-cell$/);
    }
  });

  it('gives each cell the width its header has, inside the container measured', () => {
    const { container } = render(
      <InvestmentTransactionList transactions={[tx]} isLoading={false} onEdit={() => {}} onDelete={() => {}} />,
    );
    const table = container.querySelector('table')!;
    expect(table.closest(`[class~="${BROKERAGE_TABLE_CONTAINER}"]`)).not.toBeNull();

    const width = (cell: Element) => cell.className.match(/@min-\[\d+px\]\/brokerage/)?.[0];
    const heads = [...table.querySelectorAll('thead th')].slice(0, 9).map(width);
    const cells = [...table.querySelectorAll('tbody tr:first-child td')].slice(0, 9).map(width);
    expect(cells).toEqual(heads);
    expect(heads.filter(Boolean)).toHaveLength(5);
  });
});
