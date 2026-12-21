import {
  isLoanPaymentTemplate,
  isRecurrenceTemplate,
  isUnpostedRow,
  isVoided,
} from "../model/mny-model";
import { MnyBill, MnyTransaction } from "../model/mny-rows";

/**
 * Which `BILL` row answers which question about a series.
 *
 * Money Plus keeps one head row per series (`hbill == hbillHead`, `iinst` 0)
 * and adds a row whenever the series changes from some occurrence on: a moved
 * date, a new estimate, a new frequency. Each row's `dt` is the date of its own
 * occurrence `iinst`. So the rows are segments of one schedule, not a list of
 * occurrences:
 *
 * - the head holds the start and the count paid (`iinstNextUnpaid`);
 * - the latest row (highest `iinst`) holds the current frequency, end markers
 *   (`cInstMax`, `dtMax`) and template;
 * - the next due date is the row with the greatest `iinst` not above the
 *   head's `iinstNextUnpaid`, advanced by the occurrences between the two.
 *
 * These were measured on a real Money Plus file by the money-redux importer
 * (https://github.com/seud0nym/money-redux, its Money notes, "Scheduled
 * bills"): the rule gave Money's own next date for 32 of its 33 bills, where
 * projecting from the head row got 24. Under the earlier rule here, "the
 * earliest row on or after the cut-off", issue #3167 reported a bill due 16
 * March imported as due 25 December.
 */

/** Groups rows into series; a row with no `hbillHead` is its own. */
export function groupBySeries(
  bills: readonly MnyBill[],
): Map<number, MnyBill[]> {
  const bySeries = new Map<number, MnyBill[]>();
  for (const bill of bills) {
    if (bill.handle === null) {
      continue;
    }
    const key = bill.series ?? bill.handle;
    bySeries.set(key, [...(bySeries.get(key) ?? []), bill]);
  }
  return bySeries;
}

/**
 * The row that dates a series Money does not say the paid count of: the
 * earliest one still due on or after the cut-off, else the most recently due.
 * A series whose rows all lack a date has no schedule to import.
 */
export function representativeOf(
  instances: readonly MnyBill[],
  asOf: string,
): MnyBill | null {
  const dated = instances
    .filter((bill) => bill.nextDue !== null)
    .sort((a, b) =>
      (a.nextDue as string) < (b.nextDue as string)
        ? -1
        : a.nextDue === b.nextDue
          ? 0
          : 1,
    );
  if (dated.length === 0) {
    return null;
  }
  return (
    dated.find((bill) => (bill.nextDue as string) >= asOf) ??
    dated[dated.length - 1]
  );
}

/** The series' head row (`hbill == hbillHead`), or null when none is its own. */
export function seriesHead(instances: readonly MnyBill[]): MnyBill | null {
  return (
    instances.find(
      (bill) => bill.series !== null && bill.handle === bill.series,
    ) ?? null
  );
}

/**
 * Whether `bill` comes after `other` in the series: a higher `iinst`, and on a
 * tie the higher `hbill`, so two rows for one occurrence resolve the same way
 * in every function and in any file order.
 */
function isLaterRow(bill: MnyBill, other: MnyBill): boolean {
  return (
    bill.instance > other.instance ||
    (bill.instance === other.instance &&
      (bill.handle ?? -1) > (other.handle ?? -1))
  );
}

/**
 * The row holding the series' current settings: the highest `iinst`, else
 * `fallback` when no row numbers itself above it.
 */
export function seriesLatest(
  instances: readonly MnyBill[],
  fallback: MnyBill,
): MnyBill {
  return instances.reduce<MnyBill>(
    (latest, bill) => (isLaterRow(bill, latest) ? bill : latest),
    fallback,
  );
}

/**
 * The dated row whose segment occurrence `instance` falls in: the greatest
 * `iinst` not above it. Null when no dated row starts on or before it.
 */
export function segmentRow(
  instances: readonly MnyBill[],
  instance: number,
): MnyBill | null {
  return instances.reduce<MnyBill | null>(
    (segment, bill) =>
      bill.nextDue !== null &&
      bill.instance >= 0 &&
      bill.instance <= instance &&
      (segment === null || isLaterRow(bill, segment))
        ? bill
        : segment,
    null,
  );
}

/**
 * Whether a bounded series has posted every instance it runs for.
 *
 * Money hides a series with a set number of payments once the last one is
 * made, but keeps its rows: the count paid (`iinstNextUnpaid`, zero-based) has
 * reached the limit (`cInstMax`). Issue #3080 imported those as active bills.
 * The count is the head's and the limit the latest row's, since a series'
 * end is one of the settings a later row changes; a series with no head reads
 * both from `representative`. A series with no limit carries `cInstMax` -1,
 * and a file without the columns reads 0 and -1, so only a positive limit can
 * end a series here.
 */
export function isFinished(
  instances: readonly MnyBill[],
  representative: MnyBill,
): boolean {
  const head = seriesHead(instances);
  const count = head ?? representative;
  const limit = head === null ? representative : seriesLatest(instances, head);
  return (
    limit.maxInstances > 0 && count.nextUnpaidInstance >= limit.maxInstances
  );
}

/**
 * The newest payment date of each series, keyed by `hbillHead`: Money's "Last
 * paid". A payment is a posted row whose `TRN.hbillHead` names the series,
 * judged by the transaction importer's own rules: `templateHandles` is
 * `billTemplateHandles`, which keeps a `frq = -1` row a bill points at (an
 * entered bill's posting), and loan-payment templates, unposted instances and
 * voided rows paid nothing. Money 2001 and earlier have no such column, so
 * their series have no entry.
 */
export function lastPaidBySeries(
  transactions: readonly MnyTransaction[],
  templateHandles: ReadonlySet<number>,
): Map<number, string> {
  const lastPaid = new Map<number, string>();
  for (const row of transactions) {
    if (
      row.billSeries === null ||
      row.date === null ||
      isRecurrenceTemplate(row.frequency) ||
      isLoanPaymentTemplate(row.flags) ||
      isUnpostedRow(row.flags) ||
      isVoided(row.flags) ||
      (row.handle !== null && templateHandles.has(row.handle))
    ) {
      continue;
    }
    const known = lastPaid.get(row.billSeries);
    if (known === undefined || row.date > known) {
      lastPaid.set(row.billSeries, row.date);
    }
  }
  return lastPaid;
}
