import { bindTagFilter, tagValueMatchSql } from "./tag-values-sql";

describe("bindTagFilter", () => {
  it("binds the key and the value as the next two parameters", () => {
    const params: unknown[] = ["user", "2026-03-31", "USD"];

    const placeholders = bindTagFilter(params, {
      tagKey: "cc",
      tagValue: "home",
    });

    expect(placeholders).toEqual({ keyParam: "$4", valueParam: "$5" });
    expect(params).toEqual(["user", "2026-03-31", "USD", "cc", "home"]);
  });
});

describe("tagValueMatchSql", () => {
  it("casts the value and reads a row with no tag as an empty array", () => {
    expect(tagValueMatchSql("(SELECT 1)", "$5")).toBe(
      "$5::text = ANY(COALESCE((SELECT 1), ARRAY[]::text[]))",
    );
  });
});
