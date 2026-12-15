import { describe, it, expect } from "vitest";
import {
  activeTagMatchRules,
  matchingTagIds,
  tagMatchesRules,
  TagMatchRule,
  wildcardMatches,
} from "./tag-name-match";

const rule = (
  part: TagMatchRule["part"],
  op: TagMatchRule["op"],
  term: string,
): TagMatchRule => ({ part, op, term });

describe("wildcardMatches", () => {
  it.each([
    ["rome/23", "*/??", true],
    ["rome/2023", "*/??", false],
    ["rome/23", "*", true],
    ["", "*", true],
    ["", "?", false],
    ["abc", "a?c", true],
    ["abc", "a*", true],
    ["abc", "*c", true],
    ["abc", "*b*", true],
    ["abc", "*d*", false],
    ["abc", "abc", true],
    ["abcd", "abc", false],
    ["a.c", "a.c", true],
    ["abc", "a.c", false],
    ["a(b)c", "a(b)c", true],
    ["aaab", "*a*b", true],
    ["mississippi", "m*iss*pi", true],
    ["mississippi", "m*iss*px", false],
    ["café/24", "caf?/24", true],
    ["\u{1F600}x", "?x", true],
  ])("%j against %j is %s", (text, pattern, expected) => {
    expect(wildcardMatches(text, pattern)).toBe(expected);
  });

  it("does not run away on a pathological pattern", () => {
    const text = "a".repeat(5000);
    const start = Date.now();
    expect(wildcardMatches(text, "*a*a*a*a*a*a*a*b")).toBe(false);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("activeTagMatchRules", () => {
  it("drops blank terms and unknown parts or ops", () => {
    expect(
      activeTagMatchRules([
        rule("name", "contains", "  "),
        rule("name", "contains", "x"),
        { part: "other", op: "contains", term: "x" } as never,
        { part: "name", op: "regex", term: "x" } as never,
        null as never,
      ]),
    ).toEqual([rule("name", "contains", "x")]);
    expect(activeTagMatchRules(undefined)).toEqual([]);
    expect(activeTagMatchRules("x" as never)).toEqual([]);
  });
});

describe("tagMatchesRules", () => {
  it.each([
    ["Projects:Rome/23", rule("name", "startsWith", "projects:"), true],
    ["Projects:Rome/23", rule("name", "endsWith", "/23"), true],
    ["Projects:Rome/23", rule("name", "contains", "ROME"), true],
    ["Projects:Rome/23", rule("name", "equals", "projects:rome/23"), true],
    ["Projects:Rome/23", rule("name", "equals", "projects:rome"), false],
    ["Projects:Rome/23", rule("name", "wildcard", "projects:*/??"), true],
    ["Projects:Rome/23", rule("key", "equals", "Projects"), true],
    ["Projects : Rome/23", rule("key", "equals", "projects"), true],
    ["Projects:Rome/23", rule("key", "equals", "Project"), false],
    ["Projects:Rome/23", rule("value", "wildcard", "*/??"), true],
    ["Projects:Rome/23", rule("value", "startsWith", "rome"), true],
    ["Projects:Rome/23", rule("value", "startsWith", "projects"), false],
    // A plain label has no key and no value.
    ["Rome/23", rule("key", "contains", "rome"), false],
    ["Rome/23", rule("value", "wildcard", "*"), false],
    // A `key:` tag has a key but no value.
    ["Projects:", rule("key", "equals", "projects"), true],
    ["Projects:", rule("value", "wildcard", "*"), false],
    // The value keeps any later colon.
    ["a:b:c", rule("value", "equals", "b:c"), true],
  ])("%j with %j is %s", (name, r, expected) => {
    expect(tagMatchesRules(name, [r])).toBe(expected);
  });

  it("requires every finished rule and ignores unfinished ones", () => {
    const rules = [
      rule("key", "equals", "projects"),
      rule("value", "wildcard", "*/??"),
      rule("name", "contains", ""),
    ];
    expect(tagMatchesRules("Projects:Paris/25", rules)).toBe(true);
    expect(tagMatchesRules("Projects:Paris", rules)).toBe(false);
    expect(tagMatchesRules("Vehicles:Car/25", rules)).toBe(false);
  });

  it("matches nothing when no rule is finished", () => {
    expect(tagMatchesRules("anything", [])).toBe(false);
    expect(tagMatchesRules("anything", [rule("name", "contains", " ")])).toBe(
      false,
    );
  });
});

describe("matchingTagIds", () => {
  it("returns the ids of the matching tags, in order", () => {
    const tags = [
      { id: "1", name: "Projects:Rome/23" },
      { id: "2", name: "Projects:London/24" },
      { id: "3", name: "Vehicles:Car" },
      { id: "4", name: "Projects:Draft" },
    ];
    expect(
      matchingTagIds(tags, [
        rule("key", "equals", "projects"),
        rule("value", "wildcard", "*/??"),
      ]),
    ).toEqual(["1", "2"]);
    expect(matchingTagIds(tags, [rule("name", "contains", "zzz")])).toEqual([]);
  });
});
