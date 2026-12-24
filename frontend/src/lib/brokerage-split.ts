import type { Account } from '@/types/account';
import type { InvestmentAction } from '@/types/investment';
import type { InvestmentSplitDetails } from '@/types/transaction';
import { baseInvestmentAction } from '@/lib/investment-actions';

/**
 * Where a split's Brokerage lines may trade, and what one still lacks before a
 * save. Mirrors the backend's `transactions/split-line-brokerage.ts`.
 */

/**
 * Whether a split on `parent` can hold a Brokerage line: on any account that
 * pays for a trade, so not on a brokerage account (its cash half pays) nor on
 * a cryptocurrency account (a trade settles in a fiat currency).
 */
export function accountTakesBrokerageLines(
  parent: Pick<Account, 'accountType' | 'accountSubType'> | undefined,
): boolean {
  return (
    !!parent &&
    parent.accountSubType !== 'INVESTMENT_BROKERAGE' &&
    parent.accountType !== 'CRYPTO'
  );
}

/** The brokerage account linked to an investment cash account, else null. */
export function linkedBrokerageId(
  parent: Pick<Account, 'accountSubType' | 'linkedAccountId'> | null | undefined,
): string | null {
  return parent?.accountSubType === 'INVESTMENT_CASH' ? (parent.linkedAccountId ?? null) : null;
}

/** The actions the server refuses without a security, by their exact names. */
const SECURITY_REQUIRED_ACTIONS: ReadonlySet<InvestmentAction> = new Set<InvestmentAction>([
  'BUY',
  'SELL',
  'REINVEST',
  'DIVIDEND',
  'CAPITAL_GAIN',
  'RETURN_OF_CAPITAL',
  'SHORT_SELL',
  'BUY_TO_COVER',
  'BUY_TO_OPEN',
  'SELL_TO_CLOSE',
  'SELL_TO_OPEN',
  'BUY_TO_CLOSE',
]);

export type BrokerageLineProblem = 'account' | 'security' | 'rate' | 'shares' | 'gross' | 'charges';

/** What keeps a Brokerage line from being saved, or null when nothing does. */
export function brokerageLineProblem(
  line: { investment?: InvestmentSplitDetails; amount: number },
  parent: Pick<Account, 'accountSubType' | 'linkedAccountId'> | undefined,
): BrokerageLineProblem | null {
  const { investment } = line;
  if (!investment) return null;
  // An unlisted parent (closed, or not shared) cannot be judged here; the
  // server does.
  if (parent && !investment.brokerageAccountId && !linkedBrokerageId(parent)) return 'account';
  if (SECURITY_REQUIRED_ACTIONS.has(investment.action) && !investment.securityId) return 'security';
  const base = baseInvestmentAction(investment.action);
  if (base === 'MISC_EXPENSE') return Number(investment.commission) > 0 ? null : 'charges';
  const trades = base === 'BUY' || base === 'SELL' || base === 'REINVEST';
  const missing = trades
    ? !(Number(investment.quantity) > 0)
    : !(Number(investment.price) > 0) && Number(line.amount) !== 0;
  if (!missing) return null;
  // The amount stands while its rate is unknown, and the figures behind it do not.
  if (Number(line.amount) !== 0 && !(Number(investment.exchangeRate) > 0)) return 'rate';
  return trades ? 'shares' : 'gross';
}

/** The first line that cannot be saved, numbered as the editor numbers it. */
export function firstBrokerageLineProblem(
  lines: readonly {
    splitType: string;
    investment?: InvestmentSplitDetails;
    amount: number;
  }[],
  parent: Pick<Account, 'accountSubType' | 'linkedAccountId'> | undefined,
): { number: number; problem: BrokerageLineProblem } | null {
  for (const [index, line] of lines.entries()) {
    const problem = line.splitType === 'investment' ? brokerageLineProblem(line, parent) : null;
    if (problem) return { number: index + 1, problem };
  }
  return null;
}
