import { describe, it, expect } from 'vitest';
import type { AccountStatement } from '@/types/account-statement';
import { previousStatementBefore } from './previous-statement';

const statement = (statementDate: string, statementBalance: number | null = 100): AccountStatement => ({
  id: `st-${statementDate}`,
  accountId: 'acc-1',
  statementDate,
  periodStart: null,
  statementBalance,
  currencyCode: 'USD',
  attachmentCount: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('previousStatementBefore', () => {
  it('picks the newest statement dated before the one being reconciled', () => {
    const rows = [statement('2026-11-30'), statement('2026-10-31'), statement('2026-09-30')];
    expect(previousStatementBefore(rows, '2026-12-31')?.statementDate).toBe('2026-11-30');
    expect(previousStatementBefore(rows, '2026-11-15')?.statementDate).toBe('2026-10-31');
  });

  it('never takes the statement on the same date: that is the one being reconciled', () => {
    const rows = [statement('2026-11-30'), statement('2026-10-31')];
    expect(previousStatementBefore(rows, '2026-11-30')?.statementDate).toBe('2026-10-31');
  });

  it('does not depend on the order the rows arrive in', () => {
    const rows = [statement('2026-09-30'), statement('2026-11-30'), statement('2026-10-31')];
    expect(previousStatementBefore(rows, '2026-12-01')?.statementDate).toBe('2026-11-30');
  });

  it('keeps a statement recorded without a balance as the previous one', () => {
    const rows = [statement('2026-11-30', null), statement('2026-10-31', 50)];
    expect(previousStatementBefore(rows, '2026-12-31')).toEqual(statement('2026-11-30', null));
  });

  it('is null when nothing came before', () => {
    expect(previousStatementBefore([], '2026-12-31')).toBeNull();
    expect(previousStatementBefore([statement('2026-12-31')], '2026-12-31')).toBeNull();
  });
});
