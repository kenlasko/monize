import { BadRequestException } from "@nestjs/common";
import {
  buildTagKeyFilterClause,
  parseTagKeyFilter,
  tagFilterExistsSql,
  tagKeyOpNeedsValue,
} from "./tag-key-filter.util";

describe("parseTagKeyFilter", () => {
  it("returns undefined when no key is given", () => {
    expect(parseTagKeyFilter(undefined, "contains", "usa")).toBeUndefined();
    expect(parseTagKeyFilter("   ", "contains", "usa")).toBeUndefined();
  });

  it.each(["contains", "notContains"])(
    "treats %s with an empty or whitespace-only term as no condition",
    (op) => {
      // The register's term box appears only after the operator is picked,
      // and the list reloads on that pick, so the first request of every
      // contains / notContains filter arrives with no term. A LIKE '%%' would
      // match (or, negated, exclude) every row carrying the key.
      expect(parseTagKeyFilter("country", op, undefined)).toBeUndefined();
      expect(parseTagKeyFilter("country", op, "")).toBeUndefined();
      expect(parseTagKeyFilter("country", op, "   ")).toBeUndefined();
    },
  );

  it("keeps a finished contains / notContains condition, trimmed", () => {
    expect(parseTagKeyFilter(" country ", "contains", " usa ")).toEqual({
      key: "country",
      op: "contains",
      value: "usa",
    });
    expect(parseTagKeyFilter("country", "notContains", "usa")).toEqual({
      key: "country",
      op: "notContains",
      value: "usa",
    });
  });

  it("caps the term at 200 characters", () => {
    const filter = parseTagKeyFilter("country", "contains", "a".repeat(300));
    expect(filter?.value).toHaveLength(200);
  });

  it("measures the key in code points, as the column and the DTO caps do", () => {
    const key = "\u{1F600}".repeat(100);
    expect(parseTagKeyFilter(key, "hasValue")?.key).toBe(key);
    expect(() => parseTagKeyFilter(key + "a", "hasValue")).toThrow();
  });

  it("caps the term at 200 code points, never splitting a surrogate pair", () => {
    const term = "a".repeat(199) + "\u{1F600}" + "b";
    const filter = parseTagKeyFilter("country", "contains", term);
    expect(filter?.value).toBe("a".repeat(199) + "\u{1F600}");
    expect(Array.from(filter?.value ?? "")).toHaveLength(200);
  });

  it("ignores a term for hasValue / noValue and defaults the op to hasValue", () => {
    expect(parseTagKeyFilter("country", "noValue", "usa")).toEqual({
      key: "country",
      op: "noValue",
      value: undefined,
    });
    expect(parseTagKeyFilter("country", undefined, undefined)).toEqual({
      key: "country",
      op: "hasValue",
      value: undefined,
    });
  });

  it("rejects an over-long key and an unknown op", () => {
    expect(() => parseTagKeyFilter("k".repeat(101), "hasValue")).toThrow(
      BadRequestException,
    );
    expect(() => parseTagKeyFilter("country", "bogus")).toThrow(
      BadRequestException,
    );
  });
});

describe("buildTagKeyFilterClause", () => {
  it.each(["contains", "notContains"] as const)(
    "refuses to build %s with an empty term rather than bind LIKE '%%'",
    (op) => {
      for (const value of [undefined, "", "   "]) {
        expect(() =>
          buildTagKeyFilterClause("t", { key: "country", op, value }),
        ).toThrow(/term/);
      }
    },
  );

  it("binds the key (never interpolates) and matches transaction + split tags", () => {
    const { clause, params } = buildTagKeyFilterClause("t", {
      key: "country",
      op: "hasValue",
    });

    expect(params).toEqual({ tkfKey: "country" });
    // Key is bound, not inlined.
    expect(clause).not.toContain("country");
    expect(clause).toContain(":tkfKey");
    // Matches either the transaction's own tags or any split's tags.
    expect(clause).toContain("transaction_tags");
    expect(clause).toContain("transaction_split_tags");
    expect(clause).toContain("t.id");
    // hasValue is not negated and requires a non-empty value.
    expect(clause.startsWith("NOT")).toBe(false);
    expect(clause).toContain("<> ''");
  });

  it("negates for noValue", () => {
    const { clause } = buildTagKeyFilterClause("t", {
      key: "country",
      op: "noValue",
    });
    expect(clause.startsWith("NOT ")).toBe(true);
    expect(clause).toContain("<> ''");
  });

  it("binds an escaped LIKE term for contains", () => {
    const { clause, params } = buildTagKeyFilterClause("t", {
      key: "country",
      op: "contains",
      value: "us_a%",
    });
    // Wildcards in the term are escaped; wrapped in %...%.
    expect(params.tkfVal).toBe("%us\\_a\\%%");
    expect(clause).toContain("LIKE LOWER(:tkfVal)");
    expect(clause.startsWith("NOT")).toBe(false);
  });

  it("negates and binds the term for notContains", () => {
    const { clause, params } = buildTagKeyFilterClause("t", {
      key: "country",
      op: "notContains",
      value: "usa",
    });
    expect(clause.startsWith("NOT ")).toBe(true);
    expect(params.tkfVal).toBe("%usa%");
  });

  it("honours a custom param prefix", () => {
    const { clause, params } = buildTagKeyFilterClause(
      "bf",
      { key: "sector", op: "hasValue" },
      "sec",
    );
    expect(params).toEqual({ secKey: "sector" });
    expect(clause).toContain(":secKey");
    expect(clause).toContain("bf.id");
  });

  it("tagKeyOpNeedsValue reflects which ops take a term", () => {
    expect(tagKeyOpNeedsValue("contains")).toBe(true);
    expect(tagKeyOpNeedsValue("notContains")).toBe(true);
    expect(tagKeyOpNeedsValue("hasValue")).toBe(false);
    expect(tagKeyOpNeedsValue("noValue")).toBe(false);
  });
});

describe("tagFilterExistsSql", () => {
  const sql = tagFilterExistsSql("sa", "saSplits", "ids");

  it("tests the parent's tags and, only for a split line, the line's tags", () => {
    expect(sql).toContain(
      "FROM transaction_tags sa_ftt WHERE sa_ftt.transaction_id = sa.id",
    );
    expect(sql).toContain(
      "saSplits.id IS NOT NULL AND EXISTS (SELECT 1 FROM transaction_split_tags sa_fst",
    );
    expect(sql).toContain("sa_fst.transaction_split_id = saSplits.id");
  });

  it("binds the one id list for both tests and never joins", () => {
    expect(sql.match(/IN \(:\.\.\.ids\)/g)).toHaveLength(2);
    expect(sql).not.toMatch(/JOIN/i);
  });
});
