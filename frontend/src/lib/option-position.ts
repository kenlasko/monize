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

/**
 * The two actions that close option units and write a linked stock row: an
 * exercise of a long option and an assignment of a written one.
 */
export const OPTION_STOCK_LEG_ACTIONS: readonly InvestmentAction[] = ['EXERCISE', 'ASSIGNMENT'];

/**
 * Every action offered only on a traded option: the four trades, the expiry,
 * the exercise and the assignment.
 */
export const TRADED_OPTION_ONLY_ACTIONS: readonly InvestmentAction[] = [
  ...TRADED_OPTION_TRADE_ACTIONS,
  'EXPIRATION',
  ...OPTION_STOCK_LEG_ACTIONS,
];

export function isOptionStockLegAction(action: InvestmentAction | string): boolean {
  return (OPTION_STOCK_LEG_ACTIONS as readonly string[]).includes(action);
}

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

/** The right an option gives; the strings the server stores on the security. */
export type OptionRightLike = 'CALL' | 'PUT';

/**
 * The stock row an exercise or assignment writes (spec 6.3): exercising a long
 * call and being assigned a written put both BUY the underlying at the strike;
 * exercising a long put and being assigned a written call both SELL it. Null
 * where the option states no right, which the server refuses anyway.
 */
export function optionStockLegAction(
  action: InvestmentAction | string,
  right: string | null | undefined,
): 'BUY' | 'SELL' | null {
  if (!isOptionStockLegAction(action)) return null;
  if (right !== 'CALL' && right !== 'PUT') return null;
  const buys = (action === 'EXERCISE') === (right === 'CALL');
  return buys ? 'BUY' : 'SELL';
}

export interface OptionStockLegSummary {
  stockAction: 'BUY' | 'SELL' | null;
  /** Units of the underlying that change hands. */
  units: number;
  /** Per unit; null when the option states none. */
  strike: number | null;
  /**
   * The cash the stock leg moves, signed (a purchase is negative): the strike
   * times the units, less the commission on a sale and plus it on a purchase.
   * Null when the strike or the right is unknown, never a figure built on a
   * guess.
   */
  cash: number | null;
}

/** What an exercise or assignment will do, from what the form holds. */
export function optionStockLegSummary(input: {
  action: InvestmentAction | string;
  right: string | null | undefined;
  units: number;
  strike: number | string | null | undefined;
  commission: number;
}): OptionStockLegSummary {
  const stockAction = optionStockLegAction(input.action, input.right);
  const strike =
    input.strike === null || input.strike === undefined || input.strike === ''
      ? null
      : Number(input.strike);
  const knownStrike = strike !== null && Number.isFinite(strike) ? strike : null;
  let cash: number | null = null;
  if (stockAction !== null && knownStrike !== null) {
    const gross = roundToDecimals(knownStrike * input.units, 4);
    cash =
      stockAction === 'BUY'
        ? -roundToDecimals(gross + input.commission, 4)
        : roundToDecimals(gross - input.commission, 4);
  }
  return { stockAction, units: input.units, strike: knownStrike, cash };
}

/**
 * Whether a row is a leg an exercise or assignment wrote: a plain BUY or SELL,
 * or the MISC_EXPENSE an employee option's sell-to-cover withholds (spec 8),
 * that the server marks `exerciseLeg` and that still points at its option
 * row. The mark decides, never the link alone: an imported BUY or SELL is also
 * linked to its accrued-interest INTEREST row, and stays an ordinary,
 * editable trade.
 */
export function isOptionStockLegRow(
  tx:
    | {
        action: InvestmentAction | string;
        linkedTransactionId?: string | null;
        exerciseLeg?: boolean;
      }
    | null
    | undefined,
): boolean {
  return (
    !!tx &&
    tx.exerciseLeg === true &&
    (tx.action === 'BUY' || tx.action === 'SELL' || tx.action === 'MISC_EXPENSE') &&
    !!tx.linkedTransactionId
  );
}
