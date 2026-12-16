import { isRecurrenceTemplate } from "../model/mny-model";
import { MnyBill } from "../model/mny-rows";
import { toDate, toHandle, toInteger, toNumber } from "../model/mny-values";
import { MnyDatabase } from "../msisam/open-mny";
import type { MnyBillData } from "./read-bills";
import { RowSpec, TableAvailability, readTableByName } from "./table-reader";

/**
 * Scheduled bills of a Money file with no `BILL` table: Money 97-99 (Jet 3)
 * and the Money 2000 / 2001 MSISAM files that predate the table.
 *
 * Those versions keep a series as a recurrence template in `TRN`
 * (`frq != -1`) plus one pending instance, and the template's `htrnSrc` names
 * that instance. A scheduled transfer is two templates, one per leg, and only
 * the paying leg names an instance, so "has a pending instance" is also "is
 * the series' own template" -- the receiving leg, a split template's legs and
 * their counterparts never qualify.
 *
 * Measured on two Money 99 files and on a German Money 2000 (v8.0) file
 * (issue #2975): eleven templates across the three, each naming one
 * `frq = -1` instance that sits in `TRN` beside the postings, in the same
 * account, dated at the next due date, absent from Money's register, and whose
 * own `htrnSrc` names the template back. A posted occurrence names nothing. The
 * instance's `grftt` bits differ between the two formats (Money 99 0x600,
 * Money 2000 0x9800), which is why the link, not a bit, is what this reads,
 * and why a row is treated as pending only when the link runs both ways.
 *
 * Each series becomes the one `BILL` row the mappers would have read from a
 * Money 2002+ file: the template is both the series and its row, dated at the
 * template's own `dt` (the pending instance's date). These versions store no
 * end date or series status, and `cpmtsRemaining` was -1 on every template
 * observed, so the series is unbounded and its status unknown (-1), which
 * nothing filters on.
 */

interface TrnLink {
  readonly handle: number | null;
  readonly frequency: number;
  readonly occurrencesPerUnit: number;
  readonly date: string | null;
  readonly pendingInstance: number | null;
}

const TEMPLATE_SPEC: RowSpec<TrnLink> = {
  handle: { from: "htrn", as: toHandle },
  frequency: { from: "frq", as: (value) => toInteger(value, -1) },
  occurrencesPerUnit: { from: "cFrqInst", as: (value) => toNumber(value, 1) },
  date: { from: "dt", as: toDate },
  pendingInstance: { from: "htrnSrc", as: toHandle },
};

/** These versions record no series status; nothing reads one either way. */
const UNKNOWN_STATUS = -1;

/**
 * True when the file keeps its scheduled series as `TRN` templates rather
 * than in `BILL`: every Jet 3 file, and an MSISAM file without the table.
 */
export function keepsSeriesInTransactions(db: MnyDatabase): boolean {
  return db.format === "jet3" || !db.hasTable("BILL");
}

interface TemplateRead {
  readonly availability: TableAvailability;
  /**
   * The series' templates: a recurrence whose named instance names it back.
   * One whose instance does not (a stale link) is no series: that row imports
   * as the posting it is, and a series dated on it would book the same
   * occurrence a second time when it posts.
   */
  readonly templates: readonly TrnLink[];
  /** The instances whose own `htrnSrc` names their template back. */
  readonly pending: ReadonlySet<number>;
}

/**
 * One decode of `TRN`'s link columns per opened file, shared by the bills
 * reader and the transactions reader, which both need it.
 */
const templateReads = new WeakMap<MnyDatabase, TemplateRead>();

function readTemplates(db: MnyDatabase): TemplateRead {
  const cached = templateReads.get(db);
  if (cached !== undefined) {
    return cached;
  }
  const read = readTableByName(db, "TRN", TEMPLATE_SPEC);
  const byHandle = new Map<number, TrnLink>();
  for (const row of read.rows) {
    if (row.handle !== null) {
      byHandle.set(row.handle, row);
    }
  }
  const templates: TrnLink[] = [];
  const pending = new Set<number>();
  for (const row of read.rows) {
    if (
      row.handle === null ||
      !isRecurrenceTemplate(row.frequency) ||
      row.pendingInstance === null
    ) {
      continue;
    }
    const instance = byHandle.get(row.pendingInstance);
    if (
      instance !== undefined &&
      !isRecurrenceTemplate(instance.frequency) &&
      instance.pendingInstance === row.handle
    ) {
      templates.push(row);
      pending.add(row.pendingInstance);
    }
  }
  const result = { availability: read.availability, templates, pending };
  templateReads.set(db, result);
  return result;
}

export function readTemplateBills(db: MnyDatabase): MnyBillData {
  const templates = readTemplates(db);

  const bills = templates.templates.map((row): MnyBill => ({
    handle: row.handle,
    status: UNKNOWN_STATUS,
    frequency: row.frequency,
    occurrencesPerUnit: row.occurrencesPerUnit,
    nextDue: row.date,
    templateTransaction: row.handle,
    series: row.handle,
    instance: 0,
    endsOn: null,
    maxInstances: -1,
    nextUnpaidInstance: -1,
  }));

  return {
    bills,
    supported: templates.availability.present,
    availability: templates.availability,
  };
}

/**
 * The `TRN` handles of every series' pending instance: the rows Money holds
 * for the next occurrence but has not posted. They are not in Money's
 * register or its balance, and importing them books each series' next
 * occurrence as a real transaction (issue #2975). A row a template names
 * that does not name the template back is left alone: hiding a real posting
 * would short the account's balance with nothing to say so.
 */
export function pendingInstanceHandles(db: MnyDatabase): ReadonlySet<number> {
  return readTemplates(db).pending;
}
