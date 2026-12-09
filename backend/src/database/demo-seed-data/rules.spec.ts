import { evaluateRuleCondition } from "../../transaction-rules/rule-condition.evaluator";
import { buildRuleFacts } from "../../transaction-rules/rule-facts";
import { validateRuleDefinition } from "../../transaction-rules/rule-validation";
import { demoAccounts } from "./accounts";
import { demoCategories } from "./categories";
import { demoPayees } from "./payees";
import {
  demoRuleApplications,
  demoRules,
  lastSummer,
  type DemoRuleRefs,
} from "./rules";
import { demoTags } from "./tags";
import { generateTransactions, type DemoTransaction } from "./transactions";

/** A stable UUID per name, so a condition's ids can be read back. */
const ids = new Map<string, string>();
const uuidFor = (key: string): string => {
  const existing = ids.get(key);
  if (existing) return existing;
  const n = ids.size + 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  ids.set(key, id);
  return id;
};

const categoryPaths = new Set(
  demoCategories.flatMap((c) => [
    c.name,
    ...c.subs.map((s) => `${c.name} > ${s.name}`),
  ]),
);
const payeeNames = new Set([...demoPayees.map((p) => p.name), "Transfer"]);

/** Refs that resolve only names the seed writes, as the seed's own do. */
const refs: DemoRuleRefs = {
  payee: (n) => {
    expect(payeeNames.has(n)).toBe(true);
    return uuidFor(`payee:${n}`);
  },
  category: (p) => {
    expect(categoryPaths.has(p)).toBe(true);
    return uuidFor(`category:${p}`);
  },
  tag: (n) => {
    expect(demoTags.map((t) => t.name)).toContain(n);
    return uuidFor(`tag:${n}`);
  },
  account: (k) => {
    expect(demoAccounts.map((a) => a.key)).toContain(k);
    return uuidFor(`account:${k}`);
  },
};

/** The facts the applier would build for the row the seed writes. */
function factsOf(tx: DemoTransaction) {
  const category =
    tx.isSplit || !tx.categoryPath
      ? null
      : uuidFor(`category:${tx.categoryPath}`);
  const parent = tx.categoryPath.includes(" > ")
    ? tx.categoryPath.split(" > ")[0]
    : null;
  const out = tx.amount < 0;
  return buildRuleFacts({
    accountId: uuidFor(`account:${tx.accountKey}`),
    currencyCode: "CAD",
    amount: tx.amount,
    isTransfer: !!tx.isTransfer,
    fromAccountId: uuidFor(
      `account:${out ? tx.accountKey : tx.transferAccountKey}`,
    ),
    toAccountId: uuidFor(
      `account:${out ? tx.transferAccountKey : tx.accountKey}`,
    ),
    payeeId: uuidFor(`payee:${tx.payeeName}`),
    payeeText: tx.payeeName,
    categoryId: category,
    categoryAncestorIds:
      category === null
        ? undefined
        : [category, ...(parent ? [uuidFor(`category:${parent}`)] : [])],
    description: tx.description,
    tagIds: [],
    hasSplits: !!tx.isSplit,
    transactionDate: tx.date,
    status: tx.status,
  });
}

describe("demo transaction rules", () => {
  const reference = new Date(2026, 11, 8, 12);
  const ledger = generateTransactions(reference);

  it.each(demoRules.map((r) => [r.name, r] as const))(
    "%s is a rule every save path accepts",
    (_name, rule) => {
      const definition = rule.definition(refs);
      expect(validateRuleDefinition(definition, { authoring: true })).toEqual(
        [],
      );
      expect(rule.triggers.length).toBeGreaterThan(0);
    },
  );

  it("names each rule once", () => {
    const names = demoRules.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(100);
  });

  it.each(demoRules.map((r) => [r.name, r] as const))(
    "%s matches exactly the ledger rows the evaluator matches",
    (_name, rule) => {
      const { condition } = rule.definition(refs);
      const disagree = ledger.filter(
        (tx) =>
          rule.matches(tx) !== evaluateRuleCondition(condition, factsOf(tx)),
      );
      expect(disagree.map((t) => `${t.date} ${t.payeeName}`)).toEqual([]);
    },
  );

  it("adds the tags its add_tags action names", () => {
    for (const rule of demoRules) {
      const tagActions = rule
        .definition(refs)
        .actions.filter((a) => a.type === "add_tags");
      const named = tagActions.flatMap((a) =>
        a.type === "add_tags" ? a.tagIds : [],
      );
      expect(named).toEqual(
        (rule.addsTags ?? []).map((n) => uuidFor(`tag:${n}`)),
      );
    }
  });

  it("applies every enabled tagging rule to at least one ledger row", () => {
    const applied = new Set(
      ledger.flatMap((tx) =>
        demoRuleApplications(tx, reference).map((a) => a.rule.name),
      ),
    );
    for (const rule of demoRules) {
      if (rule.enabled && rule.addsTags && rule.triggers.includes("create")) {
        expect(applied).toContain(rule.name);
      }
    }
  });

  it("shows an enabled and a disabled rule, and one with an active window", () => {
    expect(demoRules.some((r) => !r.enabled)).toBe(true);
    expect(demoRules.some((r) => r.activeWindow)).toBe(true);
  });

  it("chains each row's trace: a rule starts from the tags the one before it left", () => {
    for (const tx of ledger) {
      let tags: string[] = [];
      for (const a of demoRuleApplications(tx, reference)) {
        expect(a.tagsBefore).toEqual(tags);
        expect(a.tagsAfter.length).toBeGreaterThan(a.tagsBefore.length);
        tags = a.tagsAfter;
      }
    }
  });

  it.each([
    [new Date(2026, 11, 8, 12), "2026-06-01", "2026-08-31"],
    [new Date(2026, 6, 20, 12), "2025-06-01", "2025-08-31"],
    [new Date(2026, 7, 1, 12), "2026-06-01", "2026-08-31"],
  ])(
    "dates the summer rule to the last summer whose July is over (%s)",
    (ref, from, to) => {
      expect(lastSummer(ref)).toEqual({ from, to });
      // That July's trip is inside the ledger, so the rule has rows to show.
      const trip = generateTransactions(ref).filter(
        (t) => t.categoryPath === "Travel" && t.date >= from && t.date <= to,
      );
      expect(trip.length).toBeGreaterThan(0);
    },
  );
});
