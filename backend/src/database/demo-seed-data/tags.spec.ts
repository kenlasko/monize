import { isKeyValueTag } from "../../tags/tag-key-value.util";
import { demoTags, demoTagsFor } from "./tags";
import { generateTransactions } from "./transactions";

describe("demo tags", () => {
  const reference = new Date(2026, 11, 8, 12);
  const ledger = generateTransactions(reference);
  const names = demoTags.map((t) => t.name);

  it("names each tag once, case-insensitively, as the tags table requires", () => {
    const folded = names.map((n) => n.toLowerCase());
    expect(new Set(folded).size).toBe(folded.length);
  });

  it("carries a colour and an icon on every tag", () => {
    for (const tag of demoTags) {
      expect(tag.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(tag.icon).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("includes key:value tags, so the tag reports have a key to group by", () => {
    expect(names.filter((n) => isKeyValueTag(n)).length).toBeGreaterThan(0);
  });

  it("names only tags the seed writes", () => {
    for (const tx of ledger) {
      for (const tag of demoTagsFor(tx, reference))
        expect(names).toContain(tag);
    }
  });

  it("puts every tag on at least one ledger row", () => {
    const used = new Set(ledger.flatMap((tx) => demoTagsFor(tx, reference)));
    expect(names.filter((n) => !used.has(n))).toEqual([]);
  });

  it("never names the same tag twice on one row (the link's primary key)", () => {
    for (const tx of ledger) {
      const tags = demoTagsFor(tx, reference);
      expect(new Set(tags).size).toBe(tags.length);
    }
  });
});
