/**
 * Which edited occurrences a schedule save would leave different from the
 * schedule, so the form can ask about those and only those.
 *
 * An edited occurrence (an override) keeps what it states and follows the
 * schedule for the rest: a new amount passes by an occurrence with its own
 * amount, and reaches one that was only moved to another day. A save is about
 * an override when it changes a part that override states.
 */
import { offScheduleOverrideDates, type EditedSchedule, type StoredSchedule } from './custom-recurrence-edit';
import { roundToEntryPlaces } from './format';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import type { CreateSplitData } from '@/types/transaction';

/** The parts of a schedule an occurrence can restate, as one save or the stored row holds them. */
export interface OccurrenceTemplate {
  isTransfer?: boolean;
  isInvestment?: boolean;
  amount: number;
  currencyCode: string;
  /** Set while the amount follows the payment history: the figure itself is then the server's. */
  amountIsEstimated?: boolean;
  /** A foreign bill's own figure; its account amount moves with the rate, unedited. */
  originalAmount?: number | null;
  originalCurrencyCode?: string | null;
  categoryId?: string | null;
  description?: string | null;
  autoPost?: boolean;
  investmentAction?: string | null;
  investmentSecurityId?: string | null;
  investmentQuantity?: number | null;
  investmentPrice?: number | null;
  investmentTotalAmount?: number | null;
  /** The lines as the form sends them; empty or absent when it is not split. */
  splits?: readonly CreateSplitData[] | null;
}

type TemplatePart = 'kind' | 'amount' | 'category' | 'note' | 'autoPost' | 'lines' | 'trade';

function kindOf(t: OccurrenceTemplate): string {
  if (t.isInvestment) return 'investment';
  if (t.isTransfer) return 'transfer';
  return t.splits && t.splits.length > 0 ? 'split' : 'single';
}

const number = (value: number | null | undefined) => (value == null ? null : Number(value));

function amountOf(t: OccurrenceTemplate): unknown {
  if (t.amountIsEstimated) return 'estimate';
  if (t.originalCurrencyCode) {
    return [t.originalCurrencyCode, Math.abs(roundToEntryPlaces(Number(t.originalAmount ?? 0), t.originalCurrencyCode))];
  }
  return roundToEntryPlaces(Number(t.amount), t.currencyCode);
}

/** A priced investment line by its trade: its cash amount moves with the rate, unedited. */
function lineOf(line: CreateSplitData): unknown {
  const trade = line.investment;
  const priced = trade?.quantity != null && trade.price != null;
  return [
    line.splitKind ?? 'category',
    line.categoryId || null,
    line.transferAccountId || null,
    priced ? null : Number(line.amount),
    line.memo || null,
    trade ? [trade.action, trade.securityId || null, number(trade.quantity), number(trade.price)] : null,
  ];
}

/** Each part as one comparable value; `null` where the kind does not have it. */
function partsOf(t: OccurrenceTemplate): Record<TemplatePart, string> {
  const kind = kindOf(t);
  const parts: Record<TemplatePart, unknown> = {
    kind: [kind, t.currencyCode],
    // A split's amount is its lines, a trade's its own fields.
    amount: kind === 'single' || kind === 'transfer' ? amountOf(t) : null,
    category: kind === 'single' || kind === 'transfer' ? t.categoryId || null : null,
    note: t.description || null,
    autoPost: t.autoPost === true,
    lines: kind === 'split' ? (t.splits ?? []).map(lineOf) : null,
    trade:
      kind === 'investment'
        ? [
            t.investmentAction ?? null,
            t.investmentSecurityId || null,
            number(t.investmentQuantity),
            number(t.investmentPrice),
            number(t.investmentTotalAmount),
          ]
        : null,
  };
  return Object.fromEntries(
    Object.entries(parts).map(([part, value]) => [part, JSON.stringify(value)]),
  ) as Record<TemplatePart, string>;
}

/** The fields a save may leave out, which leaves them as they are stored. */
const KEPT_WHEN_OMITTED = [
  'categoryId',
  'description',
  'investmentSecurityId',
  'investmentQuantity',
  'investmentPrice',
  'investmentTotalAmount',
] as const satisfies readonly (keyof OccurrenceTemplate)[];

/** What the save leaves stored: its own fields, and the stored ones it does not send. */
function savedTemplate(before: OccurrenceTemplate, after: OccurrenceTemplate): OccurrenceTemplate {
  const kept = KEPT_WHEN_OMITTED.filter((field) => after[field] === undefined);
  return { ...after, ...Object.fromEntries(kept.map((field) => [field, before[field]])) };
}

/** Whether the occurrence states `part` for itself, rather than following the schedule. */
function states(override: ScheduledTransactionOverride, part: TemplatePart): boolean {
  const ownLines = override.isSplit === true;
  switch (part) {
    case 'kind':
      return true;
    case 'amount':
      return ownLines || override.amount != null;
    case 'category':
      return ownLines || override.categoryId != null;
    case 'note':
      return override.description != null;
    case 'autoPost':
      return override.autoPost != null;
    case 'lines':
      return ownLines || override.amount != null || override.categoryId != null;
    case 'trade':
      return (
        override.investmentQuantity != null ||
        override.investmentPrice != null ||
        override.investmentTotalAmount != null
      );
  }
}

export interface ScheduleEditImpact {
  /** Still on the schedule, stating something this save changes: kept or replaced, the reader's choice. */
  differing: ScheduledTransactionOverride[];
  /**
   * Left on no occurrence by this save, whatever is chosen, in date order. One
   * an earlier save left there was reported then, and is not reported again.
   */
  offSchedule: ScheduledTransactionOverride[];
}

export function scheduleEditImpact({
  before,
  after,
  stored,
  edited,
  overrides,
}: {
  before: OccurrenceTemplate;
  after: OccurrenceTemplate;
  stored: StoredSchedule;
  edited: EditedSchedule;
  /** The schedule's overrides; one before its due date is spent and ignored. */
  overrides: readonly ScheduledTransactionOverride[];
}): ScheduleEditImpact {
  const pending = overrides
    .filter((o) => o.originalDate.slice(0, 10) >= stored.nextDueDate.slice(0, 10))
    .sort((a, b) => a.originalDate.localeCompare(b.originalDate));
  if (pending.length === 0) return { differing: [], offSchedule: [] };

  const off = new Set(offScheduleOverrideDates(edited, stored, pending));
  const wasOff = new Set(offScheduleOverrideDates(stored, stored, pending));
  const from = partsOf(before);
  const to = partsOf(savedTemplate(before, after));
  const changed = (Object.keys(from) as TemplatePart[]).filter((part) => from[part] !== to[part]);
  const isOff = (o: ScheduledTransactionOverride) => off.has(o.originalDate.slice(0, 10));
  return {
    differing: pending.filter((o) => !isOff(o) && changed.some((part) => states(o, part))),
    offSchedule: pending.filter((o) => isOff(o) && !wasOff.has(o.originalDate.slice(0, 10))),
  };
}

/** The stored row as `scheduleEditImpact` compares it, its lines as the form opened them. */
export function storedOccurrenceTemplate(
  schedule: ScheduledTransaction,
  opened: { amount: number; splits: readonly CreateSplitData[] },
): OccurrenceTemplate {
  return {
    isTransfer: schedule.isTransfer,
    isInvestment: schedule.isInvestment,
    amount: opened.amount,
    currencyCode: schedule.currencyCode,
    amountIsEstimated: schedule.amountIsEstimated,
    originalAmount: schedule.originalAmount,
    originalCurrencyCode: schedule.originalCurrencyCode,
    categoryId: schedule.categoryId,
    description: schedule.description,
    autoPost: schedule.autoPost,
    investmentAction: schedule.investmentAction,
    investmentSecurityId: schedule.investmentSecurityId,
    investmentQuantity: schedule.investmentQuantity,
    investmentPrice: schedule.investmentPrice,
    investmentTotalAmount: schedule.investmentTotalAmount,
    splits: opened.splits,
  };
}
