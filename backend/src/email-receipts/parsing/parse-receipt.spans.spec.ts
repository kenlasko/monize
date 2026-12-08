import { parseReceiptTraced } from "./parse-receipt";
import { parseTradeLinesTraced } from "./parse-trade";
import {
  captureSpan,
  matchReceiptLines,
  matchReceiptPattern,
} from "./receipt-glob";
import { normalizeReceiptLines } from "./receipt-lines";
import type {
  ReceiptParserDefinition,
  ReceiptTraceSpan,
} from "./receipt-parser.types";

/**
 * Where a value lies in its line (`ReceiptTraceHit.value`) and the item
 * section's bounds (`ReceiptTrace.itemSection`): what the profile editor marks
 * in the email as a pattern is typed. The offsets are into the line's full text
 * as the email's lines give it.
 */

const def = (over: Partial<ReceiptParserDefinition>): ReceiptParserDefinition =>
  ({ version: 2, ...over }) as ReceiptParserDefinition;

const traced = (d: ReceiptParserDefinition, lines: string[], subject = "") =>
  parseReceiptTraced(d, subject, lines.join("\n"), null).trace;

/** The text a span covers, read back from the line it names (1-based; 0 is the subject). */
const covered = (
  span: ReceiptTraceSpan | undefined,
  lines: string[],
  subject = "",
): string | undefined =>
  span === undefined
    ? undefined
    : (span.line === 0 ? subject : lines[span.line - 1]).slice(
        span.start,
        span.end,
      );

describe("capture spans", () => {
  it("places the lazy reading's value", () => {
    const captures = matchReceiptPattern(
      "Total: {amount}",
      "Total: $12.34",
      () => true,
    );
    expect(captures).not.toBeNull();
    expect(captureSpan(captures!, "amount")).toEqual({
      part: 0,
      start: 7,
      end: 13,
    });
  });

  it("places the greedy reading's value when the lazy one is refused", () => {
    // Lazy reads name "USB-C" and amount "cable 19.98"; the caller wants a number.
    const captures = matchReceiptPattern(
      "{name} {amount}",
      "USB-C cable 19.98",
      (c) => /^[\d.]+$/.test(c.amount ?? ""),
    );
    expect(captures?.name).toBe("USB-C cable");
    expect(captureSpan(captures!, "name")).toEqual({
      part: 0,
      start: 0,
      end: 11,
    });
    expect(captureSpan(captures!, "amount")).toEqual({
      part: 0,
      start: 12,
      end: 17,
    });
  });

  it("covers the trimmed value, not the bold markers around it", () => {
    const lines = ["Total: **$12.34**"];
    const trace = traced(def({ total: ["Total:{amount}"] }), lines);
    expect(covered(trace.total?.value, lines)).toBe("$12.34");
  });

  it("is not thrown off by a literal asterisk in the pattern", () => {
    const lines = ["*Total* 9.99"];
    const trace = traced(def({ total: ["{*}Total{*} {amount}"] }), lines);
    expect(covered(trace.total?.value, lines)).toBe("9.99");
  });

  it("names the line of the part that holds the capture in a multi-line pattern", () => {
    const captures = matchReceiptLines(
      "Amount due\\n{amount}",
      ["Header", "Amount due", "€ 5,00"],
      1,
      () => true,
    );
    expect(captureSpan(captures!.captures, "amount")).toEqual({
      part: 1,
      start: 0,
      end: 6,
    });
  });

  it("places a labelled entry's value on its value line", () => {
    const lines = ["Order total", "", "", "CA$ 45.67"];
    const trace = traced(
      def({ total: [{ label: "Order total", value: "CA$ {amount}" }] }),
      lines,
    );
    const shown = normalizeReceiptLines(lines.join("\n"));
    expect(trace.total?.value).toEqual({ line: 2, start: 4, end: 9 });
    expect(covered(trace.total?.value, shown)).toBe("45.67");
  });

  it("places an order number read from the subject on line 0, narrowed to the kept token", () => {
    const subject = "Your order 112-334 has shipped";
    const trace = traced(def({ orderId: ["*order {orderid}*"] }), [], subject);
    expect(trace.orderId?.value?.line).toBe(0);
    expect(covered(trace.orderId?.value, [], subject)).toBe("112-334");
  });

  it("places the payee and every fee", () => {
    const lines = ["Sold by ACME Ltd", "Deposit 0.10", "Packing 1.50"];
    const trace = traced(
      def({
        payee: ["Sold by {payee}"],
        fees: ["Deposit {amount}", "Packing {amount}"],
      }),
      lines,
    );
    expect(covered(trace.payee?.value, lines)).toBe("ACME Ltd");
    expect(trace.fees?.map((fee) => covered(fee.value, lines))).toEqual([
      "0.10",
      "1.50",
    ]);
  });

  it("leaves a guard hit without a value: a guard keeps no capture", () => {
    const trace = traced(def({ requireLine: ["Receipt*"] }), ["Receipt 1"]);
    expect(trace.requireLine).not.toBeNull();
    expect(trace.requireLine?.value).toBeUndefined();
  });

  it("places a trade's fields", () => {
    const lines = [
      "Bought 10 shares of VFV",
      "Total $1,234.50",
      "Price $123.45",
    ];
    const { trace } = parseTradeLinesTraced(
      {
        action: ["{action} {*}"],
        symbol: ["*shares of {symbol}"],
        quantity: ["Bought {quantity} shares*"],
        total: ["Total {amount}"],
        price: ["Price {amount}"],
      } as never,
      lines,
    );
    expect(covered(trace.symbol?.value, lines)).toBe("VFV");
    expect(covered(trace.quantity?.value, lines)).toBe("10");
    expect(covered(trace.total?.value, lines)).toBe("$1,234.50");
    expect(covered(trace.price?.value, lines)).toBe("$123.45");
  });
});

describe("the item section", () => {
  const lines = [
    "Header",
    "Items",
    "Pen 1.00",
    "Ink 2.00",
    "Subtotal 3.00",
    "Footer",
  ];

  it("gives both markers and the lines between them", () => {
    const trace = traced(
      def({
        items: {
          startAfter: "Items",
          stopAt: "Subtotal",
          patterns: ["{name} {amount}"],
        },
      }),
      lines,
    );
    expect(trace.itemSection).toEqual({
      startLine: 2,
      stopLine: 5,
      first: 3,
      last: 4,
    });
  });

  it("runs to the end of the email with only a start marker", () => {
    const trace = traced(
      def({ items: { startAfter: "Items", patterns: ["{name} {amount}"] } }),
      lines,
    );
    expect(trace.itemSection).toEqual({
      startLine: 2,
      stopLine: null,
      first: 3,
      last: 6,
    });
  });

  it("starts at the top with only a stop marker", () => {
    const trace = traced(
      def({ items: { stopAt: "Subtotal", patterns: ["{name} {amount}"] } }),
      lines,
    );
    expect(trace.itemSection).toEqual({
      startLine: null,
      stopLine: 5,
      first: 1,
      last: 4,
    });
  });

  it("is null when the start marker is not in the email", () => {
    const trace = traced(
      def({
        items: { startAfter: "Your basket", patterns: ["{name} {amount}"] },
      }),
      lines,
    );
    expect(trace.itemSection).toBeNull();
  });

  it("is absent when the profile reads no items", () => {
    expect(
      traced(def({ total: ["Subtotal {amount}"] }), lines),
    ).not.toHaveProperty("itemSection");
  });
});
