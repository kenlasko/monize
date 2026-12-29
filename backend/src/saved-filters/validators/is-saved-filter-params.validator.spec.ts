import { IsSavedFilterParamsConstraint } from "./is-saved-filter-params.validator";

describe("IsSavedFilterParamsConstraint", () => {
  const validator = new IsSavedFilterParamsConstraint();
  const ok = (value: unknown) => validator.validate(value);

  it("accepts text and lists of text", () => {
    expect(
      ok({
        timePeriod: "THIS_MONTH",
        search: "groceries, 50% off",
        excludePayeeIds: "",
        categoryIds: ["uncategorized"],
        tagIds: [],
      }),
    ).toBe(true);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a list", [["payeeIds"]]],
    ["text", "payeeIds=a"],
    ["no parameter at all", {}],
    ["a number", { amountFrom: 5 }],
    ["a boolean", { hasAttachments: true }],
    ["null as a value", { search: null }],
    ["an object as a value", { search: { text: "x" } }],
    ["a number in a list", { payeeIds: ["a", 1] }],
    ["a list in a list", { payeeIds: [["a"]] }],
  ])("refuses %s", (_label, value) => {
    expect(ok(value)).toBe(false);
  });

  it.each([
    // JSON.parse builds a real own key; the literal would set the prototype.
    ["__proto__", JSON.parse('{"search": "a", "__proto__": "b"}')],
    ["constructor", { search: "a", constructor: "b" }],
    ["prototype", { search: "a", prototype: "b" }],
    ["a key starting with a digit", { "1st": "a" }],
    ["a key with a dot", { "a.b": "a" }],
    ["an empty key", { "": "a" }],
    ["a key over 40 characters", { ["k".repeat(41)]: "a" }],
  ])("refuses %s as a parameter name", (_label, value) => {
    expect(ok(value)).toBe(false);
  });

  it("holds each bound at its edge", () => {
    const keys = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, "a"]));
    const list = (n: number) => ({ ids: Array.from({ length: n }, () => "a") });

    expect(ok(keys(40))).toBe(true);
    expect(ok(keys(41))).toBe(false);
    expect(ok({ ["k".repeat(40)]: "a" })).toBe(true);
    expect(ok({ search: "a".repeat(500) })).toBe(true);
    expect(ok({ search: "a".repeat(501) })).toBe(false);
    expect(ok(list(1000))).toBe(true);
    expect(ok(list(1001))).toBe(false);
    expect(ok({ ids: ["a".repeat(100)] })).toBe(true);
    expect(ok({ ids: ["a".repeat(101)] })).toBe(false);
  });

  it("holds the whole document to 64 KB, though every part is within its own bound", () => {
    const ids = (n: number) => Array.from({ length: n }, () => "a".repeat(36));
    expect(ok({ payeeIds: ids(1000), categoryIds: ids(600) })).toBe(true);
    expect(ok({ payeeIds: ids(1000), categoryIds: ids(1000) })).toBe(false);
  });

  it("refuses text JSONB cannot store, and keeps a whole surrogate pair", () => {
    expect(ok({ search: "a\u0000b" })).toBe(false);
    expect(ok({ tagIds: ["\ud83d"] })).toBe(false);
    expect(ok({ search: "café 😀" })).toBe(true);
  });

  it("says what it wants", () => {
    expect(validator.defaultMessage()).toContain("1 to 40 parameters");
  });
});
