import type { InvestmentAction } from '@/types/investment';
import { roundToDecimals } from '@/lib/format';

/**
 * Traded options as the screens read them (docs/specs/stock-options.md,
 * sections 3.1 and 7).
 *
 * A traded option position is stored in units of the underlying: two contracts
 * of 100 are a quantity of 200, and the price is the premium per share. The
 * contract size is used only to show and enter contracts, so every figure that
 * is `quantity x price` stays as it is.
 */

/** The size a traded option's contract has when the security states none. */
export const DEFAULT_OPTION_CONTRACT_SIZE = 100;

/** The four trades that refine BUY, SELL, SHORT_SELL and BUY_TO_COVER. */
export const TRADED_OPTION_TRADE_ACTIONS: readonly InvestmentAction[] = [
  'BUY_TO_OPEN',
  'SELL_TO_CLOSE',
  'SELL_TO_OPEN',
  'BUY_TO_CLOSE',
];

/** Every action offered only on a traded option: the four trades and the expiry. */
export const TRADED_OPTION_ONLY_ACTIONS: readonly InvestmentAction[] = [
  ...TRADED_OPTION_TRADE_ACTIONS,
  'EXPIRATION',
];

export function isTradedOptionTrade(action: InvestmentAction | string): boolean {
  return (TRADED_OPTION_TRADE_ACTIONS as readonly string[]).includes(action);
}

export function isTradedOptionOnlyAction(action: InvestmentAction | string): boolean {
  return (TRADED_OPTION_ONLY_ACTIONS as readonly string[]).includes(action);
}

interface OptionTyped {
  securityType?: string | null;
  contractSize?: number | null;
}

/** A listed call or put, as opposed to an employee option (which is not traded). */
export function isTradedOption(security: OptionTyped | null | undefined): boolean {
  return security?.securityType === 'OPTION';
}

/** Units of the underlying in one contract: the security's, else 100. */
export function optionContractSize(security: OptionTyped | null | undefined): number {
  const size = Number(security?.contractSize);
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_OPTION_CONTRACT_SIZE;
}

/** Stored units to the contracts a person reads. */
export function unitsToContracts(units: number, contractSize: number): number {
  return roundToDecimals(units / contractSize, 8);
}

/** Entered contracts to the units that are stored. */
export function contractsToUnits(contracts: number, contractSize: number): number {
  return roundToDecimals(contracts * contractSize, 8);
}
