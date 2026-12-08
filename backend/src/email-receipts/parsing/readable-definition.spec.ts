import { readableDefinition } from "./readable-definition";
import { validateReceiptParserDefinition } from "./receipt-parser.validation";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";

describe("readableDefinition", () => {
  it("returns a valid draft as it is, with nothing set aside", () => {
    const draft = { version: 2, total: ["Total: {amount}"] };
    expect(readableDefinition(draft)).toEqual({
      definition: { version: 2, total: ["Total: {amount}"] },
      setAside: [],
    });
  });

  it("sets aside a pattern line still being typed and keeps the finished lines", () => {
    const draft = {
      version: 2,
      orderId: ["Order #{orderid}"],
      total: ["Total: {amount}", "Grand total"],
    };
    const result = readableDefinition(draft);
    expect(result?.definition).toEqual({
      version: 2,
      orderId: ["Order #{orderid}"],
      total: ["Total: {amount}"],
    });
    expect(result?.setAside).toEqual([
      { path: "total[1]", code: "capture_missing" },
    ]);
  });

  it("drops a field whose only line is unfinished, rather than leaving an empty list", () => {
    const result = readableDefinition({
      version: 2,
      orderId: ["Order #{orderid}"],
      total: ["Grand total"],
    });
    expect(result?.definition).toEqual({
      version: 2,
      orderId: ["Order #{orderid}"],
    });
  });

  it("removes later entries of one list first so an earlier removal does not shift them", () => {
    const result = readableDefinition({
      version: 2,
      total: ["Total", "Total: {amount}", "Sum", "Paid {amount}"],
    });
    expect(result?.definition.total).toEqual([
      "Total: {amount}",
      "Paid {amount}",
    ]);
  });

  it("sets aside an item section left without its shape", () => {
    const result = readableDefinition({
      version: 2,
      total: ["Total: {amount}"],
      items: {},
    });
    expect(result?.definition).toEqual({
      version: 2,
      total: ["Total: {amount}"],
    });
    expect(result?.setAside).toEqual([
      { path: "items", code: "items_shape_missing" },
    ]);
  });

  it("reads a trade section before its amount and account are entered", () => {
    const draft = { version: 2, trade: { symbol: ["Symbol: {symbol}"] } };
    // A save of the same draft is refused for the booking checks.
    expect(validateReceiptParserDefinition(draft).ok).toBe(false);
    expect(readableDefinition(draft)).toEqual({
      definition: {
        version: 2,
        trade: { symbol: ["Symbol: {symbol}"] },
      },
      setAside: [],
    });
  });

  it("keeps the finished fields of a trade and sets aside an unfinished line", () => {
    const result = readableDefinition({
      version: 2,
      trade: {
        action: ["You {action}"],
        symbol: ["Symbol"],
        defaultAccountId: ACCOUNT,
      },
    });
    expect(result?.definition.trade).toEqual({
      action: ["You {action}"],
      defaultAccountId: ACCOUNT,
    });
    expect(result?.setAside).toEqual([
      { path: "trade.symbol[0]", code: "capture_missing" },
    ]);
  });

  it("reads a component profile before its link key is entered", () => {
    const result = readableDefinition({
      version: 2,
      role: "component",
      total: ["Total: {amount}"],
    });
    expect(result?.definition.role).toBe("component");
    expect(result?.setAside).toEqual([]);
  });

  it("does not change the draft it was given", () => {
    const draft = { version: 2, total: ["Total"] };
    readableDefinition(draft);
    expect(draft).toEqual({ version: 2, total: ["Total"] });
  });

  it.each([
    ["not an object", "definition"],
    ["an array", []],
    ["another version", { version: 1, total: ["Total: {amount}"] }],
    ["no version", { total: ["Total: {amount}"] }],
  ])("returns null for %s", (_label, input) => {
    expect(readableDefinition(input)).toBeNull();
  });
});
