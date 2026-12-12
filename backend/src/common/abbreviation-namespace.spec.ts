import { ConflictException } from "@nestjs/common";
import { EntityManager, QueryFailedError } from "typeorm";
import {
  ABBREVIATION_NAMESPACE_CONSTRAINT,
  abbreviationTaken,
  findAbbreviationHolder,
  isAbbreviationNamespaceViolation,
  normalizePayeeAbbreviations,
} from "./abbreviation-namespace";

const violation = (code: string, constraint: string) =>
  new QueryFailedError(
    "UPDATE",
    [],
    Object.assign(new Error("x"), { code, constraint }),
  );

describe("normalizePayeeAbbreviations", () => {
  it("splits a value on commas, as the payee form's field does", () => {
    expect(normalizePayeeAbbreviations(["h,d", "home , depot"])).toEqual([
      "h",
      "d",
      "home",
      "depot",
    ]);
  });

  it("trims, drops blanks and case-insensitive repeats, keeping the first spelling", () => {
    expect(
      normalizePayeeAbbreviations([" hd ", "", "HD", "Depot", "  "]),
    ).toEqual(["hd", "Depot"]);
  });

  it("strips HTML angle brackets", () => {
    const [only] = normalizePayeeAbbreviations(["<b>hd</b>"]) as string[];
    expect(only).not.toMatch(/[<>]/);
  });

  it("returns a non-array or a non-string member untouched for the validator", () => {
    expect(normalizePayeeAbbreviations("hd")).toBe("hd");
    const mixed = ["hd", 5];
    expect(normalizePayeeAbbreviations(mixed)).toBe(mixed);
  });
});

describe("isAbbreviationNamespaceViolation", () => {
  it("is the trigger's unique violation and nothing else", () => {
    expect(
      isAbbreviationNamespaceViolation(
        violation("23505", ABBREVIATION_NAMESPACE_CONSTRAINT),
      ),
    ).toBe(true);
    expect(
      isAbbreviationNamespaceViolation(
        violation("23505", "uq_categories_user_abbreviation"),
      ),
    ).toBe(false);
    expect(
      isAbbreviationNamespaceViolation(
        violation("23514", ABBREVIATION_NAMESPACE_CONSTRAINT),
      ),
    ).toBe(false);
    expect(isAbbreviationNamespaceViolation(new Error("x"))).toBe(false);
  });
});

describe("abbreviationTaken", () => {
  const body = (e: ConflictException) =>
    e.getResponse() as { message: string; errorCode: string };

  it("names a payee holder", () => {
    const e = abbreviationTaken("CODE", null, {
      kind: "payee",
      name: "Home Depot",
      abbreviation: "HD",
    });
    expect(body(e)).toEqual({
      message: expect.stringContaining("Home Depot"),
      errorCode: "CODE",
    });
    expect(body(e).message).toContain("HD");
  });

  it("names a category holder", () => {
    const e = abbreviationTaken("CODE", null, {
      kind: "category",
      name: "Groceries",
      abbreviation: "gr",
    });
    expect(body(e).message).toContain("Groceries");
  });

  it("falls back to the code, then to a generic refusal", () => {
    expect(body(abbreviationTaken("CODE", "hd", null)).message).toContain(
      '"hd"',
    );
    expect(body(abbreviationTaken("CODE", null, null)).message).toMatch(
      /payee or category/,
    );
  });
});

describe("findAbbreviationHolder", () => {
  it("asks nothing for an empty list", async () => {
    const query = jest.fn();
    await expect(
      findAbbreviationHolder({ query } as unknown as EntityManager, "u", []),
    ).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("answers a payee holder first, lower-casing the codes and excluding the row", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ name: "Home Depot", abbreviation: "hd" }]);
    const holder = await findAbbreviationHolder(
      { query } as unknown as EntityManager,
      "u",
      ["HD"],
      { payeeId: "p1" },
    );
    expect(holder).toEqual({
      kind: "payee",
      name: "Home Depot",
      abbreviation: "hd",
    });
    expect(query).toHaveBeenCalledTimes(1);
    // Passed as typed and folded in SQL, where the trigger folds too.
    expect(query.mock.calls[0][1]).toEqual(["u", ["HD"], "p1"]);
    expect(query.mock.calls[0][0]).toContain(
      "lower(a) IN (SELECT lower(c) FROM unnest($2::text[]) AS c)",
    );
  });

  it("then a category holder, excluding the category being saved", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ name: "Groceries", abbreviation: "GR" }]);
    const holder = await findAbbreviationHolder(
      { query } as unknown as EntityManager,
      "u",
      ["gr"],
      { categoryId: "c1" },
    );
    expect(holder).toEqual({
      kind: "category",
      name: "Groceries",
      abbreviation: "GR",
    });
    expect(query.mock.calls[0][1]).toEqual(["u", ["gr"], null]);
    expect(query.mock.calls[1][1]).toEqual(["u", ["gr"], "c1"]);
  });

  it("answers null when nobody holds it", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await expect(
      findAbbreviationHolder({ query } as unknown as EntityManager, "u", [
        "zz",
      ]),
    ).resolves.toBeNull();
  });
});
