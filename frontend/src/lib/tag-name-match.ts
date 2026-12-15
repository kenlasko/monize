import { parseTag } from "@/lib/tag-key-value";

/**
 * Matching tags by their name instead of by id (issue #3059): a custom report
 * filter condition that names a pattern keeps up with tags created after the
 * report was saved. This is the frontend mirror of
 * `backend/src/tags/tag-name-match.util.ts`; the two must agree, so the report
 * builder's preview lists exactly the tags the report reads.
 *
 * A rule compares one part of the tag's name with a term:
 * - `name`  -- the whole name, trimmed;
 * - `key`   -- the KEY of a `key:value` tag (`lib/tag-key-value.ts`);
 * - `value` -- the VALUE of a `key:value` tag.
 * A tag that is not `key:value` has no key and no value, so a key or a value
 * rule never matches it; nor does a value rule match a `key:` tag (no value).
 *
 * Every comparison is case-insensitive, the way tag names are unique. A
 * `wildcard` term matches the whole part, `*` standing for any run of
 * characters (none included) and `?` for exactly one; every other character
 * is literal. Regular expressions are deliberately not offered.
 *
 * A rule whose term is blank is unfinished and ignored. A condition is the AND
 * of its finished rules; one with none is no condition at all.
 */
export const TAG_MATCH_PARTS = ["name", "key", "value"] as const;
export type TagMatchPart = (typeof TAG_MATCH_PARTS)[number];

export const TAG_MATCH_OPS = [
  "equals",
  "startsWith",
  "endsWith",
  "contains",
  "wildcard",
] as const;
export type TagMatchOp = (typeof TAG_MATCH_OPS)[number];

export interface TagMatchRule {
  part: TagMatchPart;
  op: TagMatchOp;
  term: string;
}

/** The most rules one condition may hold. */
export const MAX_TAG_MATCH_RULES = 3;
/** A term is at most a tag name long. */
export const MAX_TAG_MATCH_TERM_LENGTH = 100;

/** The rules that say something: a known part and op and a non-blank term. */
export function activeTagMatchRules(
  rules: ReadonlyArray<TagMatchRule> | null | undefined,
): TagMatchRule[] {
  if (!Array.isArray(rules)) return [];
  return rules.filter(
    (rule) =>
      rule !== null &&
      typeof rule === "object" &&
      (TAG_MATCH_PARTS as readonly string[]).includes(rule.part) &&
      (TAG_MATCH_OPS as readonly string[]).includes(rule.op) &&
      typeof rule.term === "string" &&
      rule.term.trim() !== "",
  );
}

/**
 * Whole-text glob match: `*` any run (possibly empty), `?` one character.
 * Linear backtracking over code points, no regular expression, so a term can
 * neither be misread as one nor make the match run away.
 */
export function wildcardMatches(text: string, pattern: string): boolean {
  const s = Array.from(text);
  const p = Array.from(pattern);
  let si = 0;
  let pi = 0;
  let star = -1;
  let mark = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === "?" || p[pi] === s[si])) {
      si++;
      pi++;
    } else if (pi < p.length && p[pi] === "*") {
      star = pi++;
      mark = si;
    } else if (star !== -1) {
      pi = star + 1;
      si = ++mark;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === "*") pi++;
  return pi === p.length;
}

function partOf(name: string, part: TagMatchPart): string | null {
  if (part === "name") return (name ?? "").trim();
  const parsed = parseTag(name);
  return part === "key" ? parsed.key : parsed.value;
}

function ruleMatches(name: string, rule: TagMatchRule): boolean {
  const raw = partOf(name, rule.part);
  if (raw === null) return false;
  const text = raw.toLowerCase();
  const term = rule.term.trim().toLowerCase();
  switch (rule.op) {
    case "equals":
      return text === term;
    case "startsWith":
      return text.startsWith(term);
    case "endsWith":
      return text.endsWith(term);
    case "contains":
      return text.includes(term);
    case "wildcard":
      return wildcardMatches(text, term);
  }
}

/**
 * Whether a tag name satisfies every finished rule. False when no rule is
 * finished: an unfinished condition selects no tag (callers skip it before
 * asking, see {@link activeTagMatchRules}).
 */
export function tagMatchesRules(
  name: string,
  rules: ReadonlyArray<TagMatchRule> | null | undefined,
): boolean {
  const active = activeTagMatchRules(rules);
  if (active.length === 0) return false;
  return active.every((rule) => ruleMatches(name, rule));
}

/** The ids of the tags whose names satisfy every finished rule. */
export function matchingTagIds(
  tags: ReadonlyArray<{ id: string; name: string }>,
  rules: ReadonlyArray<TagMatchRule> | null | undefined,
): string[] {
  return tags
    .filter((tag) => tagMatchesRules(tag.name, rules))
    .map((tag) => tag.id);
}
