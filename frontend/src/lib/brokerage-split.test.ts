import { describe, it, expect } from 'vitest';
import {
  accountTakesBrokerageLines,
  brokerageLineProblem,
  firstBrokerageLineProblem,
  linkedBrokerageId,
} from './brokerage-split';
import type { Account } from '@/types/account';
import type { InvestmentSplitDetails } from '@/types/transaction';

const account = (over: Partial<Account>) =>
  ({ accountType: 'CHEQUING', accountSubType: null, linkedAccountId: null, ...over }) as Account;
const cash = account({ accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'brk-1' });

const line = (over: Partial<InvestmentSplitDetails> = {}, amount = -120) => ({
  splitType: 'investment',
  amount,
  investment: {
    action: 'BUY' as const,
    brokerageAccountId: 'brk-1',
    securityId: 'sec-1',
    quantity: 3,
    price: 40,
    commission: 0,
    exchangeRate: 1,
    ...over,
  },
});

describe('accountTakesBrokerageLines', () => {
  it('takes any account that pays for a trade', () => {
    expect(accountTakesBrokerageLines(account({}))).toBe(true);
    expect(accountTakesBrokerageLines(cash)).toBe(true);
    expect(accountTakesBrokerageLines(account({ accountSubType: 'INVESTMENT_BROKERAGE' }))).toBe(false);
    expect(accountTakesBrokerageLines(account({ accountType: 'CRYPTO' }))).toBe(false);
    expect(accountTakesBrokerageLines(undefined)).toBe(false);
  });
});

describe('linkedBrokerageId', () => {
  it('is only the brokerage half of an investment cash account', () => {
    expect(linkedBrokerageId(cash)).toBe('brk-1');
    expect(linkedBrokerageId(account({ linkedAccountId: 'loan-1' }))).toBeNull();
    expect(linkedBrokerageId(null)).toBeNull();
  });
});

describe('brokerageLineProblem', () => {
  it('passes a complete line', () => {
    expect(brokerageLineProblem(line(), account({}))).toBeNull();
  });

  it('asks for the brokerage account unless one is linked', () => {
    const unnamed = line({ brokerageAccountId: undefined });
    expect(brokerageLineProblem(unnamed, account({}))).toBe('account');
    expect(brokerageLineProblem(unnamed, cash)).toBeNull();
    // An account the reader's list does not hold is the server's to judge.
    expect(brokerageLineProblem(unnamed, undefined)).toBeNull();
  });

  it.each([
    ['security', line({ securityId: undefined })],
    ['shares', line({ quantity: 0 })],
    ['rate', line({ quantity: 0, exchangeRate: undefined })],
    ['gross', line({ action: 'DIVIDEND', quantity: 0, price: 0 }, 10)],
    ['charges', line({ action: 'MISC_EXPENSE', securityId: undefined, commission: 0 })],
  ])('names a missing %s', (problem, incomplete) => {
    expect(brokerageLineProblem(incomplete, cash)).toBe(problem);
  });

  it('does not require a security where the server does not', () => {
    expect(
      brokerageLineProblem(line({ action: 'INTEREST', securityId: undefined, price: 5 }, 5), cash),
    ).toBeNull();
    expect(
      brokerageLineProblem(line({ action: 'MISC_EXPENSE', securityId: undefined, commission: 5 }, -5), cash),
    ).toBeNull();
  });
});

describe('firstBrokerageLineProblem', () => {
  it('numbers the line as the editor does and reads only investment lines', () => {
    expect(
      firstBrokerageLineProblem(
        [{ splitType: 'category', amount: -5 }, line(), line({ quantity: 0 })],
        cash,
      ),
    ).toEqual({ number: 3, problem: 'shares' });
    expect(firstBrokerageLineProblem([line()], cash)).toBeNull();
  });
});
