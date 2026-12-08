import { Account } from '@/types/account';
import { buildLogicalAccounts } from '@/lib/logical-accounts';
import { moneyDecimalsForCurrency, roundMoney, sumMoney } from '@/lib/format';

/** One bar of the Accounts page's Account Balances chart. */
export interface AccountBalanceBar {
  /** The id a click opens: the brokerage half of an investment pair. */
  accountId: string;
  /** The row the bar stands for, so a click opens it the way the list does. */
  account: Account;
  accountName: string;
  /** In the reporting currency. */
  balance: number;
}

/**
 * The bars of the Accounts page's balance chart: one per open account as the
 * list shows it (an investment pair folded into one), each in the reporting
 * currency, largest first.
 *
 * An account whose balance is unknown (`contributedBalance` answers `null`,
 * e.g. a brokerage whose valuation failed) or that has no exchange rate is left
 * out rather than drawn at an arbitrary length, and a zero balance adds nothing
 * to the chart, so it is left out too. Compared at the reporting currency's
 * money precision, so a small coin balance converted is not dropped as zero.
 */
export function accountBalanceBars(
  accounts: Account[],
  stripName: (name: string) => string,
  contributedBalance: (account: Account) => number | null,
  convertToDefault: (amount: number, currency: string) => number | null,
  defaultCurrency: string,
): AccountBalanceBar[] {
  const decimals = moneyDecimalsForCurrency(defaultCurrency);
  const bars: AccountBalanceBar[] = [];
  for (const logical of buildLogicalAccounts(accounts, stripName)) {
    if (logical.primary.isClosed) continue;
    const parts = logical.cash ? [logical.primary, logical.cash] : [logical.primary];
    const converted: number[] = [];
    for (const part of parts) {
      const own = contributedBalance(part);
      const value = own === null ? null : convertToDefault(own, part.currencyCode);
      if (value === null || !Number.isFinite(value)) break;
      converted.push(value);
    }
    if (converted.length !== parts.length) continue;
    const balance = sumMoney(converted, decimals);
    if (roundMoney(balance, decimals) === 0) continue;
    bars.push({
      accountId: logical.id,
      account: logical.primary,
      accountName: logical.displayName,
      balance,
    });
  }
  return bars.sort((a, b) => b.balance - a.balance);
}
