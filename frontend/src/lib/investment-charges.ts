import type {
  CreateInvestmentTransactionData,
  InvestmentTransaction,
  InvestmentTransactionCharge,
} from '@/types/investment';
import { roundToDecimals, sumMoney } from '@/lib/format';
import { newClientId } from '@/lib/client-id';

/**
 * The fees and taxes of an investment transaction as the form edits them
 * (`docs/specs/investment-charges.md` sections 5.2, 7.1 and 13). Pure: the
 * editor component and the form read every figure from here, so the totals row,
 * the summary caption and the request cannot come to disagree.
 */

/** What a line is. A label for the reader; it never changes the arithmetic. */
export type ChargeKind = InvestmentTransactionCharge['kind'];

/**
 * The places a request states a charge at (`@IsMoneyAmount(4)` on the server).
 * A stored line may carry eight (an imported commission); it is sent back at
 * four only when the person restates the lines.
 */
export const CHARGE_ENTRY_DECIMALS = 4;

/** The server's limit (`MAX_INVESTMENT_CHARGE_LINES`). */
export const MAX_CHARGE_LINES = 20;

/** The server's memo limit (`INVESTMENT_CHARGE_MEMO_MAX_LENGTH`). */
export const CHARGE_MEMO_MAX_LENGTH = 255;

export interface ChargeLineDraft {
  /** A client id, a list key; never sent. */
  id: string;
  kind: ChargeKind;
  /** `undefined` while the amount box is empty; sent as 0. */
  amount: number | undefined;
  categoryId: string | null;
  /**
   * The stored category's name as the response carried it, for the picker to
   * show while the category list has not answered (or failed). Never sent.
   */
  categoryName?: string | null;
  memo: string;
  /**
   * The line the form wrote itself to hold the remainder of a typed price and
   * a typed total (spec 5.2). The form resizes and removes it; once the person
   * edits it, it is theirs and this is false.
   */
  auto: boolean;
  /** The stored line was marked for review by the migration (spec 11.3). */
  needsReview: boolean;
}

export function newChargeLine(
  kind: ChargeKind = 'FEE',
  amount: number | undefined = undefined,
  auto = false,
): ChargeLineDraft {
  return { id: newClientId(), kind, amount, categoryId: null, memo: '', auto, needsReview: false };
}

/**
 * The lines a stored row opens with, in line order. A row whose response names
 * no lines but carries a commission (a backend that predates charge lines, or a
 * row a previous-release pod wrote) opens as one uncategorized Fee line of that
 * commission, the shape the server gives it on its next write (spec 7.2). A
 * negative commission (a rebate an import recorded) is no line: a line is never
 * negative (spec 11.2).
 */
export function chargeLinesFromTransaction(
  tx: Pick<InvestmentTransaction, 'charges' | 'commission'>,
): ChargeLineDraft[] {
  if (tx.charges && tx.charges.length > 0) {
    return [...tx.charges]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((line) => ({
        id: newClientId(),
        kind: line.kind,
        amount: Number(line.amount),
        categoryId: line.categoryId ?? null,
        categoryName: line.category?.name ?? null,
        memo: line.memo ?? '',
        auto: false,
        needsReview: line.needsReview === true,
      }));
  }
  const commission = Number(tx.commission);
  if (Number.isFinite(commission) && commission > 0) {
    return [{ ...newChargeLine('FEE', commission) }];
  }
  return [];
}

/**
 * A copy of a row's lines for a NEW entry (Duplicate, the history quick-fill):
 * the same kinds, amounts, categories and memos, none of them marked for review
 * (a new row was never migrated).
 */
export function copiedChargeLines(
  tx: Pick<InvestmentTransaction, 'charges' | 'commission'>,
): ChargeLineDraft[] {
  return chargeLinesFromTransaction(tx).map((line) => ({ ...line, needsReview: false }));
}

const amountOf = (line: Pick<ChargeLineDraft, 'amount'>): number => Number(line.amount) || 0;

export interface ChargeTotals {
  fees: number;
  taxes: number;
  /** The commission: every line summed. */
  total: number;
  feeCount: number;
  taxCount: number;
}

/** Fees, taxes and their sum, at the places a request states. */
export function chargeTotals(
  lines: readonly Pick<ChargeLineDraft, 'kind' | 'amount'>[],
): ChargeTotals {
  const fees = lines.filter((l) => l.kind === 'FEE');
  const taxes = lines.filter((l) => l.kind === 'TAX');
  return {
    fees: sumMoney(fees.map(amountOf), CHARGE_ENTRY_DECIMALS),
    taxes: sumMoney(taxes.map(amountOf), CHARGE_ENTRY_DECIMALS),
    total: sumMoney(lines.map(amountOf), CHARGE_ENTRY_DECIMALS),
    feeCount: fees.length,
    taxCount: taxes.length,
  };
}

/** The sum of the lines the person stated, the form's own remainder line left out. */
export function statedChargesTotal(lines: readonly ChargeLineDraft[]): number {
  return sumMoney(lines.filter((l) => !l.auto).map(amountOf), CHARGE_ENTRY_DECIMALS);
}

/**
 * The lines with the form's remainder line set to `remainder`: created at the
 * end when there is none, resized when there is, removed at zero. A line the
 * person typed is never touched (spec 5.2).
 */
export function withRemainderLine(
  lines: readonly ChargeLineDraft[],
  remainder: number,
): ChargeLineDraft[] {
  const amount = roundToDecimals(remainder, CHARGE_ENTRY_DECIMALS);
  const index = lines.findIndex((l) => l.auto);
  if (amount <= 0) return index === -1 ? [...lines] : lines.filter((l) => !l.auto);
  if (index === -1) return [...lines, newChargeLine('FEE', amount, true)];
  return lines.map((l, i) => (i === index ? { ...l, amount } : l));
}

/** The lines with the form's remainder line, if any, removed. */
export function withoutRemainderLine(lines: readonly ChargeLineDraft[]): ChargeLineDraft[] {
  return lines.some((l) => l.auto) ? lines.filter((l) => !l.auto) : [...lines];
}

/**
 * "Add remaining to this line": the form's remainder line is folded into the
 * person's line at `index` and removed, so the remainder is stated where they
 * say it belongs. Nothing changes when there is no remainder line.
 */
export function foldRemainderInto(
  lines: readonly ChargeLineDraft[],
  index: number,
): ChargeLineDraft[] {
  const remainderLine = lines.find((l) => l.auto);
  const target = lines[index];
  if (!remainderLine || !target || target.auto) return [...lines];
  const amount = sumMoney([amountOf(target), amountOf(remainderLine)], CHARGE_ENTRY_DECIMALS);
  return lines
    .map((l, i) => (i === index ? { ...l, amount } : l))
    .filter((l) => !l.auto);
}

/**
 * Whether the lines on screen state something other than what the row opened
 * with: a line added, removed or reordered, or a kind, amount, category or memo
 * changed. Compared by value, because a form resends every field and an
 * unedited save must send back what it loaded (spec 7.2).
 */
export function chargeLinesChanged(
  loaded: readonly ChargeLineDraft[],
  current: readonly ChargeLineDraft[],
): boolean {
  if (loaded.length !== current.length) return true;
  return loaded.some((a, i) => {
    const b = current[i];
    return (
      a.kind !== b.kind ||
      roundToDecimals(amountOf(a), CHARGE_ENTRY_DECIMALS) !==
        roundToDecimals(amountOf(b), CHARGE_ENTRY_DECIMALS) ||
      (a.categoryId ?? null) !== (b.categoryId ?? null) ||
      a.memo.trim() !== b.memo.trim()
    );
  });
}

/**
 * A line the person added and left empty: no amount, no category, no memo.
 * It states nothing, so a save neither sends it nor counts it as a change. A
 * line of zero that holds a category or a memo is a statement (spec 2.1) and
 * is kept.
 */
export function isBlankChargeLine(line: ChargeLineDraft): boolean {
  return (
    (line.amount === undefined || line.amount === null) &&
    !line.categoryId &&
    line.memo.trim() === ''
  );
}

/** The lines a save states: every line but the empty ones. */
export function statedChargeLines(lines: readonly ChargeLineDraft[]): ChargeLineDraft[] {
  return lines.filter((line) => !isBlankChargeLine(line));
}

/** Whether any line still carries the migration's review marker. */
export function chargeLinesNeedReview(lines: readonly ChargeLineDraft[]): boolean {
  return lines.some((l) => l.needsReview);
}

/** The lines as the request states them, in order (spec 7.1). */
export function chargesPayload(
  lines: readonly ChargeLineDraft[],
): NonNullable<CreateInvestmentTransactionData['charges']> {
  return lines.map((line) => ({
    kind: line.kind,
    amount: roundToDecimals(amountOf(line), CHARGE_ENTRY_DECIMALS),
    categoryId: line.categoryId || null,
    memo: line.memo.trim() || null,
  }));
}

/** Whether a stored row's lines carry the migration's review marker. */
export function transactionNeedsChargeReview(
  tx: Pick<InvestmentTransaction, 'charges'>,
): boolean {
  return (tx.charges ?? []).some((line) => line.needsReview === true);
}
