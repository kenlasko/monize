import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import {
  FilterConditionDto,
  PivotAxisDto,
  PivotConfigDto,
} from "./create-custom-report.dto";

const P1 = "11111111-1111-4111-8111-111111111111";

describe("FilterConditionDto exclude", () => {
  const errorsFor = async (plain: Record<string, unknown>) =>
    (await validate(plainToInstance(FilterConditionDto, plain))).map(
      (e) => e.property,
    );

  it("accepts exclude on a payee condition", async () => {
    expect(
      await errorsFor({ field: "payee", value: [P1], exclude: true }),
    ).toEqual([]);
  });

  it("accepts a condition without exclude, or with exclude false", async () => {
    expect(await errorsFor({ field: "category", value: ["c1"] })).toEqual([]);
    expect(
      await errorsFor({ field: "account", value: ["a1"], exclude: false }),
    ).toEqual([]);
  });

  it("refuses exclude on any field but payee, rather than ignoring it", async () => {
    expect(
      await errorsFor({ field: "category", value: ["c1"], exclude: true }),
    ).toEqual(["exclude"]);
  });

  it("refuses an excluded payee value that is not a payee id", async () => {
    expect(
      await errorsFor({ field: "payee", value: ["x"], exclude: true }),
    ).toEqual(["value"]);
  });

  it("accepts any UUID version as an excluded payee", async () => {
    expect(
      await errorsFor({
        field: "payee",
        value: ["6ba7b810-9dad-11d1-80b4-00c04fd430c8"],
        exclude: true,
      }),
    ).toEqual([]);
  });

  // A report saved before the check must still save when only its name changes.
  it("leaves an include condition's values as they were accepted before", async () => {
    expect(await errorsFor({ field: "payee", value: "x" })).toEqual([]);
    expect(await errorsFor({ field: "payee", value: [P1] })).toEqual([]);
  });

  it("refuses a non-boolean exclude", async () => {
    expect(
      await errorsFor({ field: "payee", value: [P1], exclude: "yes" }),
    ).toEqual(["exclude"]);
  });
});

describe("FilterConditionDto tagRules", () => {
  const errorsFor = async (plain: Record<string, unknown>) =>
    (await validate(plainToInstance(FilterConditionDto, plain))).map(
      (e) => e.property,
    );
  const rule = { part: "value", op: "wildcard", term: "*/??" };

  it("accepts a tagPattern condition with its rules, finished or not", async () => {
    expect(
      await errorsFor({ field: "tagPattern", value: "", tagRules: [rule] }),
    ).toEqual([]);
    expect(
      await errorsFor({ field: "tagPattern", value: "", tagRules: [] }),
    ).toEqual([]);
    expect(
      await errorsFor({
        field: "tagPattern",
        value: "",
        tagRules: [{ part: "name", op: "contains", term: "" }],
      }),
    ).toEqual([]);
  });

  it("refuses a tagPattern condition without rules", async () => {
    expect(await errorsFor({ field: "tagPattern", value: "" })).toEqual([
      "tagRules",
    ]);
  });

  it("refuses a value on a tagPattern condition", async () => {
    expect(
      await errorsFor({ field: "tagPattern", value: [P1], tagRules: [rule] }),
    ).toEqual(["value"]);
    expect(
      await errorsFor({ field: "tagPattern", value: "x", tagRules: [rule] }),
    ).toEqual(["value"]);
    expect(
      await errorsFor({ field: "tagPattern", value: [], tagRules: [rule] }),
    ).toEqual([]);
  });

  it("refuses rules on any other field, rather than ignoring them", async () => {
    expect(
      await errorsFor({ field: "tag", value: [P1], tagRules: [rule] }),
    ).toEqual(["tagRules"]);
  });

  it("refuses an unknown part or op (no regular expressions)", async () => {
    expect(
      await errorsFor({
        field: "tagPattern",
        value: "",
        tagRules: [{ part: "name", op: "regex", term: "^a" }],
      }),
    ).toEqual(["tagRules"]);
    expect(
      await errorsFor({
        field: "tagPattern",
        value: "",
        tagRules: [{ part: "color", op: "equals", term: "a" }],
      }),
    ).toEqual(["tagRules"]);
  });

  it("bounds the rule count and the term length", async () => {
    expect(
      await errorsFor({
        field: "tagPattern",
        value: "",
        tagRules: [rule, rule, rule, rule],
      }),
    ).toEqual(["tagRules"]);
    expect(
      await errorsFor({
        field: "tagPattern",
        value: "",
        tagRules: [{ part: "name", op: "contains", term: "x".repeat(101) }],
      }),
    ).toEqual(["tagRules"]);
  });

  it("strips angle brackets from a term, as from a tag name", () => {
    const dto = plainToInstance(FilterConditionDto, {
      field: "tagPattern",
      value: "",
      tagRules: [{ part: "name", op: "contains", term: "<b>x</b>" }],
    });
    expect(dto.tagRules?.[0].term).toBe("bx/b");
  });
});

describe("PivotAxisDto tagKey", () => {
  const errorsFor = async (plain: Record<string, unknown>) =>
    (await validate(plainToInstance(PivotAxisDto, plain))).map(
      (e) => e.property,
    );

  it("requires a key on a TAG_KEY axis", async () => {
    expect(await errorsFor({ field: "TAG_KEY", tagKey: "project" })).toEqual(
      [],
    );
    expect(await errorsFor({ field: "TAG_KEY" })).toEqual(["tagKey"]);
    expect(await errorsFor({ field: "TAG_KEY", tagKey: "  " })).toEqual([
      "tagKey",
    ]);
  });

  it("refuses a key on any other axis", async () => {
    expect(await errorsFor({ field: "MONTH" })).toEqual([]);
    expect(await errorsFor({ field: "MONTH", tagKey: "project" })).toEqual([
      "tagKey",
    ]);
  });

  it("refuses an unknown field and sort", async () => {
    expect(await errorsFor({ field: "SECURITY" })).toEqual(["field"]);
    expect(await errorsFor({ field: "YEAR", sortBy: "VALUE" })).toEqual([
      "sortBy",
    ]);
  });
});

describe("PivotConfigDto reconcileAccounts", () => {
  const errorsFor = async (reconcileAccounts?: unknown) =>
    (
      await validate(
        plainToInstance(PivotConfigDto, {
          rows: { field: "MONTH" },
          columns: { field: "TAG_KEY", tagKey: "Bucket" },
          ...(reconcileAccounts === undefined ? {} : { reconcileAccounts }),
        }),
        { whitelist: true, forbidNonWhitelisted: true },
      )
    ).map((e) => e.property);

  it("is an optional flag", async () => {
    expect(await errorsFor()).toEqual([]);
    expect(await errorsFor(true)).toEqual([]);
    expect(await errorsFor(false)).toEqual([]);
    expect(await errorsFor("yes")).toEqual(["reconcileAccounts"]);
  });
});
