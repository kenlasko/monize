import type { ReceiptTrace, ReceiptTraceHit, ReceiptTradeTrace } from '@/types/email-receipts';

/**
 * What the profile editor marks in an email as a profile is typed: a pure
 * reading of a test's trace (`POST /email-receipt-parsers/read`) into marks per
 * line, which the numbered-lines view (`MarkedEmailLines`) and the HTML view
 * (`email-html-marks.ts`) both draw. Which field is focused is applied where a
 * mark is drawn, so moving between fields never rebuilds the marks.
 */

/** How a mark is drawn. `value` carries the `[start, end)` of the captured value in its line. */
export type MarkKind = 'value' | 'line' | 'label' | 'item' | 'section' | 'guard';

export interface LineMark {
  kind: MarkKind;
  /** The trace field the mark belongs to (`total`, `items`, `section`, `symbol`, ...), the key focus is compared with. */
  field: string;
  start?: number;
  end?: number;
  /** An item's tint, alternating so two items on adjacent lines stay apart. */
  tint?: 0 | 1;
}

/** Marks by line: 1-based line numbers, 0 the subject. */
export type LineMarks = ReadonlyMap<number, readonly LineMark[]>;

/** The field holding the item section's markers, and the one holding the items. */
export const SECTION_FIELD = 'section';
export const ITEMS_FIELD = 'items';
/** The two header fields a profile matches before it reads anything; marked outside the trace. */
export const SUBJECT_FIELD = 'subject';
export const SENDER_FIELD = 'sender';

const GUARD_FIELDS: ReadonlySet<string> = new Set(['requireLine', 'skipIfLine', 'waitIfLine']);

function add(out: Map<number, LineMark[]>, line: number, mark: LineMark): void {
  const list = out.get(line);
  if (list === undefined) out.set(line, [mark]);
  else list.push(mark);
}

function addHit(out: Map<number, LineMark[]>, field: string, hit: ReceiptTraceHit): void {
  const kind: MarkKind = GUARD_FIELDS.has(field) ? 'guard' : 'line';
  if (hit.labelLine !== undefined) add(out, hit.labelLine.line, { kind: 'label', field });
  for (const line of hit.lines ?? [hit.line]) add(out, line.line, { kind, field });
  if (hit.value !== undefined && hit.value.end > hit.value.start) {
    add(out, hit.value.line, { kind: 'value', field, start: hit.value.start, end: hit.value.end });
  }
}

/**
 * Every mark a trace gives, by line: each field's line (every line of a
 * multi-line pattern), its label line, its value, each item's lines and the
 * item section's two marker lines. A trace from a server that predates the
 * value spans marks lines only; an absent trace marks nothing.
 */
export function buildLineMarks(trace: ReceiptTrace | ReceiptTradeTrace | undefined): Map<number, LineMark[]> {
  const out = new Map<number, LineMark[]>();
  if (trace === undefined) return out;
  for (const [field, value] of Object.entries(trace)) {
    if (field === 'items' || field === 'itemSection' || field === 'fees') continue;
    if (value !== null && typeof value === 'object' && 'line' in value) addHit(out, field, value as ReceiptTraceHit);
  }
  if ('fees' in trace) for (const hit of trace.fees ?? []) addHit(out, 'fees', hit);
  if ('items' in trace) {
    trace.items.forEach((item, index) => {
      for (const line of item.lines) add(out, line.line, { kind: 'item', field: ITEMS_FIELD, tint: (index % 2) as 0 | 1 });
    });
    const section = trace.itemSection;
    if (section) {
      if (section.startLine !== null) add(out, section.startLine, { kind: 'section', field: SECTION_FIELD });
      if (section.stopLine !== null) add(out, section.stopLine, { kind: 'section', field: SECTION_FIELD });
    }
  }
  return out;
}

/**
 * The subject words a profile matches, marked in the subject (line 0) as
 * values of the `subject` field: each entry, case-insensitively, everywhere it
 * occurs. The server matches the same way (`subjectContains`, a substring).
 */
export function subjectMarks(subject: string, words: readonly string[]): LineMark[] {
  const haystack = subject.toLowerCase();
  // Lower-casing can change a string's length (a Turkish "İ"); offsets into the
  // folded copy would then miss the subject as shown, so nothing is marked
  // (the server's capture offsets are withheld by the same rule).
  if (haystack.length !== subject.length) return [];
  const out: LineMark[] = [];
  for (const word of words) {
    const needle = word.trim().toLowerCase();
    if (needle === '' || needle.length !== word.trim().length) continue;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
      out.push({ kind: 'value', field: SUBJECT_FIELD, start: at, end: at + needle.length });
    }
  }
  return out;
}

/**
 * The sender domain a profile covers, as a span of the sender's address: the
 * address's domain when it is one of `domains` or a sub-domain of one, as the
 * server decides (`fromDomains`). Null when none covers it.
 */
export function senderMark(address: string, domains: readonly string[]): LineMark | null {
  const at = address.lastIndexOf('@');
  if (at === -1) return null;
  // As the server compares them (`normalizeDomain`): trimmed, lower-cased, no trailing dot.
  const domain = address.slice(at + 1).trim().toLowerCase().replace(/\.+$/, '');
  const covered = domains.some((entry) => {
    const wanted = entry.trim().toLowerCase().replace(/\.+$/, '');
    return wanted !== '' && (domain === wanted || domain.endsWith(`.${wanted}`));
  });
  return covered ? { kind: 'value', field: SENDER_FIELD, start: at + 1, end: address.length } : null;
}

/** A piece of a line as it is drawn: its text and the value marks over it (empty: plain). */
export interface LineSegment {
  text: string;
  values: readonly LineMark[];
}

/**
 * A line cut at every value mark's edges, so each piece is drawn with the
 * values over it. Spans past the line's end are cut to it; a line with no
 * value marks is one plain piece.
 */
export function segmentLine(text: string, marks: readonly LineMark[]): LineSegment[] {
  const values = marks.filter((mark) => mark.kind === 'value' && mark.start !== undefined && mark.end !== undefined);
  if (values.length === 0) return [{ text, values: [] }];
  const edges = new Set<number>([0, text.length]);
  for (const mark of values) {
    edges.add(Math.min(Math.max(mark.start!, 0), text.length));
    edges.add(Math.min(Math.max(mark.end!, 0), text.length));
  }
  const cuts = [...edges].sort((a, b) => a - b);
  const out: LineSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    if (to <= from) continue;
    out.push({ text: text.slice(from, to), values: values.filter((mark) => mark.start! <= from && mark.end! >= to) });
  }
  return out;
}

/**
 * The field a form input edits, as the marks name it: what to draw strongly
 * while that input has focus. Null for an input that reads nothing in the
 * email (the name, matching windows, categories, the tag).
 */
const INPUT_FIELDS: Readonly<Record<string, string>> = {
  'parser-subject': SUBJECT_FIELD,
  'parser-domains': SENDER_FIELD,
  'parser-order-id': 'orderId',
  'parser-reference': 'reference',
  'parser-total': 'total',
  'parser-shipping': 'shipping',
  'parser-discount': 'discount',
  'parser-fees': 'fees',
  'parser-start-after': SECTION_FIELD,
  'parser-stop-at': SECTION_FIELD,
  'parser-item-patterns': ITEMS_FIELD,
  'parser-require-line': 'requireLine',
  'parser-skip-if-line': 'skipIfLine',
  'parser-wait-if-line': 'waitIfLine',
  'parser-trade-action': 'action',
  'parser-trade-symbol': 'symbol',
  'parser-trade-quantity': 'quantity',
  'parser-trade-total': 'total',
  'parser-trade-price': 'price',
  'parser-trade-commission': 'commission',
  'parser-trade-date': 'date',
  'parser-trade-account': 'account',
  'parser-trade-default-account': 'account',
};

export function fieldForInput(id: string): string | null {
  const direct = INPUT_FIELDS[id];
  if (direct !== undefined) return direct;
  // The rows of the account rules and the currency markers carry their row id.
  if (id.startsWith('parser-trade-rule-')) return 'account';
  if (id.startsWith('parser-trade-marker-')) return 'currency';
  return null;
}

/** The input ids `fieldForInput` knows by name, for the test that holds every pattern box to it. */
export const MAPPED_INPUT_IDS: readonly string[] = Object.keys(INPUT_FIELDS);
