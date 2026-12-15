import { readFileSync } from "fs";
import { join } from "path";
import {
  activeTagMatchRules,
  matchingTagIds,
  tagMatchesRules,
  TagMatchRule,
  wildcardMatches,
} from "./tag-name-match.util";

interface Named {
  name: string;
}

// The parity fixture: frontend/src/lib/tag-name-match.test.ts runs the same
// cases against the client's copy, whose preview in the report builder must
// list exactly the tags the server reads when the report runs.
const cases = JSON.parse(
  readFileSync(join(__dirname, "tag-name-match-cases.json"), "utf8"),
) as {
  wildcard: Array<{ text: string; pattern: string; expected: boolean }>;
  activeRules: Array<Named & { rules: unknown; expected: TagMatchRule[] }>;
  tagMatches: Array<
    Named & { tag: string; rules: TagMatchRule[]; expected: boolean }
  >;
  matchingTagIds: Array<
    Named & {
      tags: Array<{ id: string; name: string }>;
      rules: TagMatchRule[];
      expected: string[];
    }
  >;
};

describe("wildcardMatches (tag-name-match-cases.json)", () => {
  it.each(cases.wildcard.map((c) => [c.text, c.pattern, c.expected] as const))(
    "%j against %j is %s",
    (text, pattern, expected) => {
      expect(wildcardMatches(text, pattern)).toBe(expected);
    },
  );
});

describe("activeTagMatchRules (tag-name-match-cases.json)", () => {
  it.each(cases.activeRules.map((c) => [c.name, c] as const))(
    "%s",
    (_name, c) => {
      expect(activeTagMatchRules(c.rules as TagMatchRule[])).toEqual(
        c.expected,
      );
    },
  );
});

describe("tagMatchesRules (tag-name-match-cases.json)", () => {
  it.each(cases.tagMatches.map((c) => [c.name, c] as const))(
    "%s",
    (_name, c) => {
      expect(tagMatchesRules(c.tag, c.rules)).toBe(c.expected);
    },
  );
});

describe("matchingTagIds (tag-name-match-cases.json)", () => {
  it.each(cases.matchingTagIds.map((c) => [c.name, c] as const))(
    "%s",
    (_name, c) => {
      expect(matchingTagIds(c.tags, c.rules)).toEqual(c.expected);
    },
  );
});

describe("wildcardMatches without a regular expression", () => {
  it("does not run away on a pathological pattern", () => {
    const text = "a".repeat(5000);
    const start = Date.now();
    expect(wildcardMatches(text, "*a*a*a*a*a*a*a*b")).toBe(false);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
