import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildLineMarks,
  fieldForInput,
  ITEMS_FIELD,
  MAPPED_INPUT_IDS,
  SECTION_FIELD,
  segmentLine,
  senderMark,
  subjectMarks,
} from './email-receipt-marks';
import type { ReceiptTrace, ReceiptTradeTrace } from '@/types/email-receipts';

const emptyTrace = (over: Partial<ReceiptTrace> = {}): ReceiptTrace => ({
  orderId: null,
  reference: null,
  total: null,
  paid: null,
  shipping: null,
  discount: null,
  payee: null,
  requireLine: null,
  skipIfLine: null,
  waitIfLine: null,
  items: [],
  ...over,
});

describe('buildLineMarks', () => {
  it('marks a hit’s line and its value span', () => {
    const marks = buildLineMarks(
      emptyTrace({
        total: { entry: 0, pattern: 'Total {amount}', line: { line: 4, text: 'Total 9.99' }, value: { line: 4, start: 6, end: 10 } },
      }),
    );
    expect(marks.get(4)).toEqual([
      { kind: 'line', field: 'total' },
      { kind: 'value', field: 'total', start: 6, end: 10 },
    ]);
  });

  it('marks a labelled hit’s label line, and every line of a multi-line hit', () => {
    const marks = buildLineMarks(
      emptyTrace({
        total: {
          entry: 0,
          pattern: '{amount}',
          label: 'Total',
          labelLine: { line: 2, text: 'Total' },
          line: { line: 3, text: 'a' },
          lines: [
            { line: 3, text: 'a' },
            { line: 4, text: 'b' },
          ],
        },
      }),
    );
    expect(marks.get(2)).toEqual([{ kind: 'label', field: 'total' }]);
    expect(marks.get(3)).toEqual([{ kind: 'line', field: 'total' }]);
    expect(marks.get(4)).toEqual([{ kind: 'line', field: 'total' }]);
  });

  it('marks only the line when a server sends no value span (an older server)', () => {
    const marks = buildLineMarks(emptyTrace({ orderId: { entry: 0, pattern: '*', line: { line: 0, text: 'Order 1' } } }));
    expect(marks.get(0)).toEqual([{ kind: 'line', field: 'orderId' }]);
  });

  it('draws guards as guards, every fee, items with alternating tints and the section markers', () => {
    const marks = buildLineMarks(
      emptyTrace({
        requireLine: { entry: 0, pattern: 'Receipt', line: { line: 1, text: 'Receipt' } },
        fees: [
          { entry: 0, pattern: 'Fee {amount}', line: { line: 7, text: 'Fee 1' }, value: { line: 7, start: 4, end: 5 } },
          { entry: 1, pattern: 'Tip {amount}', line: { line: 8, text: 'Tip 2' } },
        ],
        items: [
          { mode: 'patterns', patterns: ['{name} {amount}'], lines: [{ line: 3, text: 'Pen 1' }] },
          { mode: 'patterns', patterns: ['{name} {amount}'], lines: [{ line: 4, text: 'Ink 2' }] },
        ],
        itemSection: { startLine: 2, stopLine: 5, first: 3, last: 4 },
      }),
    );
    expect(marks.get(1)).toEqual([{ kind: 'guard', field: 'requireLine' }]);
    expect(marks.get(7)).toContainEqual({ kind: 'value', field: 'fees', start: 4, end: 5 });
    expect(marks.get(8)).toEqual([{ kind: 'line', field: 'fees' }]);
    expect(marks.get(3)).toEqual([{ kind: 'item', field: ITEMS_FIELD, tint: 0 }]);
    expect(marks.get(4)).toEqual([{ kind: 'item', field: ITEMS_FIELD, tint: 1 }]);
    expect(marks.get(2)).toEqual([{ kind: 'section', field: SECTION_FIELD }]);
    expect(marks.get(5)).toEqual([{ kind: 'section', field: SECTION_FIELD }]);
  });

  it('marks nothing for a missing section or an absent trace', () => {
    expect(buildLineMarks(emptyTrace({ itemSection: null })).size).toBe(0);
    expect(buildLineMarks(undefined).size).toBe(0);
  });

  it('reads a trade trace by the same rules', () => {
    const trade = {
      action: null,
      symbol: { entry: 0, pattern: '*of {symbol}', line: { line: 1, text: 'Bought 3 of VFV' }, value: { line: 1, start: 12, end: 15 } },
      quantity: null,
      total: null,
      price: null,
      commission: null,
      date: null,
      account: null,
    } as ReceiptTradeTrace;
    expect(buildLineMarks(trade).get(1)).toContainEqual({ kind: 'value', field: 'symbol', start: 12, end: 15 });
  });
});

describe('the header marks', () => {
  it('marks every occurrence of each subject word, ignoring case', () => {
    expect(subjectMarks('Your Order: order 5', ['order', '  '])).toEqual([
      { kind: 'value', field: 'subject', start: 5, end: 10 },
      { kind: 'value', field: 'subject', start: 12, end: 17 },
    ]);
  });

  it('marks nothing in a subject whose length lower-casing changes, rather than marking the wrong letters', () => {
    expect(subjectMarks('\u0130ade Order 123', ['order'])).toEqual([]);
  });

  it('compares domains as the server does, trailing dots dropped', () => {
    expect(senderMark('a@shop.example', ['shop.example.'])).not.toBeNull();
    expect(senderMark('a@shop.example.', ['shop.example'])).not.toBeNull();
  });

  it('marks the sender’s domain when a profile domain or its parent covers it', () => {
    expect(senderMark('a@mail.shop.example', ['shop.example'])).toEqual({ kind: 'value', field: 'sender', start: 2, end: 19 });
    expect(senderMark('a@shop.example', ['SHOP.example'])).not.toBeNull();
    expect(senderMark('a@notshop.example', ['shop.example'])).toBeNull();
    expect(senderMark('no-at-sign', ['shop.example'])).toBeNull();
  });
});

describe('segmentLine', () => {
  it('cuts a line at each value’s edges and names the values over each piece', () => {
    const total = { kind: 'value' as const, field: 'total', start: 6, end: 10 };
    expect(segmentLine('Total 9.99 USD', [{ kind: 'line', field: 'total' }, total])).toEqual([
      { text: 'Total ', values: [] },
      { text: '9.99', values: [total] },
      { text: ' USD', values: [] },
    ]);
  });

  it('handles overlapping values and spans past the end', () => {
    const a = { kind: 'value' as const, field: 'a', start: 0, end: 4 };
    const b = { kind: 'value' as const, field: 'b', start: 2, end: 99 };
    expect(segmentLine('abcdef', [a, b])).toEqual([
      { text: 'ab', values: [a] },
      { text: 'cd', values: [a, b] },
      { text: 'ef', values: [b] },
    ]);
  });

  it('is one plain piece with no values', () => {
    expect(segmentLine('plain', [{ kind: 'line', field: 'x' }])).toEqual([{ text: 'plain', values: [] }]);
  });
});

describe('fieldForInput', () => {
  it('names the field each pattern box edits, rows of the trade lists included', () => {
    expect(fieldForInput('parser-total')).toBe('total');
    expect(fieldForInput('parser-stop-at')).toBe(SECTION_FIELD);
    expect(fieldForInput('parser-trade-rule-abc-match')).toBe('account');
    expect(fieldForInput('parser-trade-marker-abc-currency')).toBe('currency');
    expect(fieldForInput('parser-name')).toBeNull();
  });

  /** Every pattern box of the profile form: a new one the map does not know would mark nothing as it is typed. */
  it('knows every pattern input of the profile form', () => {
    const dir = join(__dirname, '..', 'components', 'email-receipts');
    const files = readdirSync(dir).filter((name) => /^(Parser|Trade).*Fields\.tsx$/.test(name));
    const ids = new Set<string>();
    for (const name of files) {
      const source = readFileSync(join(dir, name), 'utf8');
      // A PatternArea's id, written inline or in a field table.
      for (const match of source.matchAll(/<PatternArea[\s\S]*?id=\{?["'`]?([a-z-]+)/g)) ids.add(match[1]);
      for (const match of source.matchAll(/id: '(parser-[a-z-]+)'/g)) ids.add(match[1]);
      for (const match of source.matchAll(/: '(parser-(?:require|skip-if|wait-if)-line)'/g)) ids.add(match[1]);
    }
    // Fields that hold no pattern: matching and the profile's tag.
    const notPatterns = new Set(['parser-json']);
    const unmapped = [...ids].filter((id) => id.startsWith('parser-') && !notPatterns.has(id) && fieldForInput(id) === null);
    expect(unmapped).toEqual([]);
    expect(ids.size).toBeGreaterThan(10);
    expect(MAPPED_INPUT_IDS).toContain('parser-item-patterns');
  });
});
