import { computeInvestmentCashImpact } from '@/lib/investmentCashImpact';
import { baseInvestmentAction } from '@/lib/investment-actions';
import { priceFromTotal, quantityFromTotal } from '@/lib/investmentFold';
import { roundToDecimals } from '@/lib/format';
import type { InvestmentAction } from '@/types/investment';
import type { InvestmentSplitDetails } from '@/types/transaction';
import { distributeRemainderProportionally } from './split-remainder';
import type { SplitRow } from './split-rows';

/**
 * A Brokerage split line's cash amount and the figures behind it, worked out
 * in either direction: from the shares, or from an amount the person entered,
 * which re-works the shares from the price after fees and the exchange rate
 * (`docs/specs/money-investment-activities.md`, "Brokerage lines of a split").
 */

/** Every fiat amount is stored, and checked by the server, at four places. */
const AMOUNT_DECIMALS = 4;
const SHARE_DECIMALS = 8;
const SHARE_UNIT = 10 ** -SHARE_DECIMALS;
/** How many share units either side are tried to reach an amount exactly. */
const SHARE_UNIT_SEARCH = 50;

type LineFigures = Pick<
  InvestmentSplitDetails,
  'action' | 'quantity' | 'price' | 'commission' | 'exchangeRate'
>;

/** Whether the line's shares and price make its amount (a buy, a sale). */
export function lineTradesShares(action: InvestmentAction): boolean {
  const base = baseInvestmentAction(action);
  return base === 'BUY' || base === 'SELL';
}

/**
 * Which way the line's cash runs: -1 out, 1 in. 0 for one whose amount is not
 * the person's to enter: a reinvestment moves no cash, and an other expense is
 * the sum of its charges.
 */
export function investmentLineDirection(action: InvestmentAction): -1 | 0 | 1 {
  switch (baseInvestmentAction(action)) {
    case 'BUY':
      return -1;
    case 'SELL':
    case 'DIVIDEND':
    case 'INTEREST':
    case 'CAPITAL_GAIN':
    case 'RETURN_OF_CAPITAL':
      return 1;
    default:
      return 0;
  }
}

/**
 * The line's cash in the split's currency. No rate means the figure is
 * unknown, not unconverted: 0, so the split cannot balance silently. At four
 * places, not cents: the server checks the amount against the same product at
 * four, and cents disagreed with it for essentially every real rate.
 */
export function investmentLineAmount(line: LineFigures): number {
  const rate = Number(line.exchangeRate);
  if (!(rate > 0)) return 0;
  const cash = computeInvestmentCashImpact(
    line.action,
    Number(line.quantity ?? 0),
    Number(line.price ?? 0),
    Number(line.commission ?? 0),
  );
  return roundToDecimals(cash * rate, AMOUNT_DECIMALS);
}

/**
 * The figures that make the line come to `amount` (its sign is the action's,
 * so only the magnitude is read), or null while they cannot be worked out: no
 * price, no rate, or fees that leave nothing to buy with. A trade keeps its
 * price and takes the shares; when no whole share unit reaches the amount at
 * that price, the price gives way in its last places, because the money is
 * the fact (INV-TRADE-001). The rest take the gross.
 */
export function figuresForAmount(
  line: InvestmentSplitDetails,
  amount: number,
): InvestmentSplitDetails | null {
  const direction = investmentLineDirection(line.action);
  const rate = Number(line.exchangeRate);
  const target = direction * Math.abs(Number(amount) || 0);
  if (target === 0 || !(rate > 0)) return null;
  const commission = Number(line.commission ?? 0);
  // The line's cash in the currency of its price; a purchase's holds its
  // charges, everything else is short of them.
  const total = Math.abs(target) / rate;
  const sign = -direction;
  if (!(total - sign * commission > 0)) return null;
  const reaches = (figures: InvestmentSplitDetails) => investmentLineAmount(figures) === target;

  if (!lineTradesShares(line.action)) {
    const units = Number(line.quantity) || 1;
    return { ...line, price: priceFromTotal(total, units, sign, commission) };
  }
  const nearest = quantityFromTotal(total, Number(line.price), sign, commission);
  if (nearest <= 0) return null;
  if (reaches({ ...line, quantity: nearest })) return { ...line, quantity: nearest };
  for (let step = 0; step <= SHARE_UNIT_SEARCH; step += 1) {
    for (const units of step === 0 ? [0] : [-step, step]) {
      const quantity = roundToDecimals(nearest + units * SHARE_UNIT, SHARE_DECIMALS);
      if (quantity <= 0) continue;
      const price = priceFromTotal(total, quantity, sign, commission);
      const candidate = { ...line, quantity, price };
      if (reaches(candidate)) return candidate;
    }
  }
  return { ...line, quantity: nearest };
}

/** The line without the figure its amount decides, until it can be worked out. */
function withoutFigures(line: InvestmentSplitDetails): InvestmentSplitDetails {
  return lineTradesShares(line.action) ? { ...line, quantity: 0 } : { ...line, price: 0 };
}

type LineAmount = Pick<SplitRow, 'investment' | 'amount' | 'amountHeld'>;

/**
 * The line once `amount` is entered on it: the amount as entered, with the
 * action's sign, and the figures that make it. While they cannot be worked out
 * the amount stands without them and the save is refused with the reason
 * (`brokerageLineProblem`). An action that takes no entered amount keeps its own.
 */
export function withEnteredAmount(line: InvestmentSplitDetails, amount: number): LineAmount {
  const direction = investmentLineDirection(line.action);
  if (direction === 0) {
    return { investment: line, amount: investmentLineAmount(line), amountHeld: undefined };
  }
  const entered = roundToDecimals(direction * Math.abs(Number(amount) || 0), AMOUNT_DECIMALS);
  const figures = figuresForAmount(line, entered);
  return figures
    ? { investment: figures, amount: investmentLineAmount(figures), amountHeld: 'stated' }
    : { investment: withoutFigures(line), amount: entered || 0, amountHeld: 'stated' };
}

/** What an edit of an investment line's fields changed. */
export interface InvestmentLineEdit {
  field: keyof InvestmentSplitDetails;
  /** The exchange rate was looked up for the date, not entered. */
  prefill: boolean;
  /** The edit moved the line to another currency pair. */
  pairChanged: boolean;
}

/** Fields that say nothing about the money. */
const NEUTRAL_FIELDS: ReadonlySet<keyof InvestmentSplitDetails> = new Set([
  'brokerageAccountId',
  'incomeCategoryId',
  'description',
]);

/**
 * The line after one of its fields changed to `next`. Entered shares (or a
 * distribution's gross) make the amount. Any other change re-works the shares
 * while the row holds its amount, and the amount otherwise.
 */
export function afterInvestmentEdit(
  row: Pick<SplitRow, 'amount' | 'amountHeld'>,
  next: InvestmentSplitDetails,
  edit: InvestmentLineEdit,
): LineAmount {
  const fromShares: LineAmount = {
    investment: next,
    amount: investmentLineAmount(next),
    amountHeld: undefined,
  };
  const statesShares =
    edit.field === 'quantity' || (edit.field === 'price' && !lineTradesShares(next.action));
  if (!row.amountHeld || statesShares) return fromShares;
  if (NEUTRAL_FIELDS.has(edit.field) && !edit.pairChanged) {
    return { investment: next, amount: row.amount, amountHeld: row.amountHeld };
  }
  // A line that opened held and that nobody edited follows a looked-up rate
  // with its amount, as the posting converts it: its shares are not re-worked
  // by a rate the person never entered.
  if (row.amountHeld === 'opened' && edit.prefill) return { ...fromShares, amountHeld: 'opened' };
  // An unknown amount (0) holds nothing.
  if (!Number(row.amount) || investmentLineDirection(next.action) === 0) return fromShares;
  return withEnteredAmount(next, row.amount);
}

/**
 * The investment a line starts with when its type becomes Brokerage: a
 * purchase, or a sale when the line's money comes in, holding the amount the
 * line already had.
 */
export function newInvestmentLine(amount: number): LineAmount {
  const action: InvestmentAction = Number(amount) > 0 ? 'SELL' : 'BUY';
  return {
    investment: { action },
    amount: Number(amount) || 0,
    amountHeld: Number(amount) ? 'stated' : undefined,
  };
}

/** Whether `amount` can be entered on the row: always, but for an investment
 * line whose action moves its cash the other way or takes none. */
export function rowTakesAmount(row: SplitRow, amount: number): boolean {
  if (row.splitType !== 'investment') return true;
  const direction = investmentLineDirection(row.investment?.action ?? 'BUY');
  return direction !== 0 && (amount === 0 || Math.sign(amount) === direction);
}

/** The row with `amount` entered on it, an investment line's shares re-worked. */
export function rowWithAmount(row: SplitRow, amount: number): SplitRow {
  if (row.splitType !== 'investment' || !row.investment) return { ...row, amount };
  if (amount === row.amount) return row;
  return { ...row, ...withEnteredAmount(row.investment, amount) };
}

/**
 * `distributeRemainderProportionally` over a split that may hold investment
 * lines: a line that cannot take its share (`rowTakesAmount`) keeps its amount
 * and the rest take it between them.
 */
export function spreadRemainder(
  rows: SplitRow[],
  remaining: number,
  places: number,
  money: number,
): SplitRow[] {
  let open = rows.filter((row) => rowTakesAmount(row, 0));
  while (open.length > 0) {
    const shares = new Map(
      distributeRemainderProportionally(open, remaining, places, money).map((row) => [
        row.id,
        row.amount,
      ]),
    );
    const refused = new Set(
      open.filter((row) => !rowTakesAmount(row, shares.get(row.id)!)).map((row) => row.id),
    );
    if (refused.size === 0) {
      return rows.map((row) =>
        shares.has(row.id) ? rowWithAmount(row, shares.get(row.id)!) : row,
      );
    }
    open = open.filter((row) => !refused.has(row.id));
  }
  return rows;
}
