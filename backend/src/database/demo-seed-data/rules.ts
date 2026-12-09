import type { RuleAction } from "../../transaction-rules/rule-action.types";
import type { RuleConditionNode } from "../../transaction-rules/rule-condition.types";
import type { DemoTransaction } from "./transactions";

/**
 * Resolves a demo name to the id the seed wrote for it. Throws
 * `MissingDemoReference` for a name the seed did not write, so a rule whose
 * target is missing is skipped rather than written pointing at nothing.
 */
export interface DemoRuleRefs {
  payee(name: string): string;
  category(path: string): string;
  tag(name: string): string;
  account(key: string): string;
}

export class MissingDemoReference extends Error {}

export type DemoRuleTrigger = "create" | "import";

export interface DemoRule {
  name: string;
  enabled: boolean;
  triggers: readonly DemoRuleTrigger[];
  stopProcessing?: boolean;
  /** The tags the rule's `add_tags` action names, by name. */
  addsTags?: readonly string[];
  /** The rule's active window from the reference day, as `YYYY-MM-DD`; absent = open. */
  activeWindow?: (referenceDate: Date) => { from: string; to: string };
  /** The stored condition and actions, with the seed's ids. */
  definition(refs: DemoRuleRefs): {
    condition: RuleConditionNode;
    actions: RuleAction[];
  };
  /**
   * Whether the condition holds for a demo ledger row, said in the ledger's
   * own names. `rules.spec.ts` holds it equal to the rule evaluator over every
   * row, so the tags the seed writes are the ones the rule would have added.
   */
  matches(tx: DemoTransaction): boolean;
}

const addTags = (refs: DemoRuleRefs, names: readonly string[]): RuleAction => ({
  type: "add_tags",
  tagIds: names.map((n) => refs.tag(n)),
});

const STREAMING = ["Netflix", "Spotify", "Disney+"];
const MEDICAL = ["Health > Pharmacy", "Health > Doctor Visits"];
const COFFEE = ["Starbucks", "Tim Hortons"];

const ymd = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * The last summer whose July is over by `referenceDate`: June to August of
 * that year. The ledger's thirteen months always hold its July.
 */
export function lastSummer(referenceDate: Date): { from: string; to: string } {
  const year =
    referenceDate.getMonth() > 6
      ? referenceDate.getFullYear()
      : referenceDate.getFullYear() - 1;
  return { from: ymd(year, 6, 1), to: ymd(year, 8, 31) };
}

const SUMMER_TAGS = ["Vacation", "trip:Summer Vacation"];

/**
 * The demo's transaction rules, in position order: categorising, tagging, a
 * payee clean-up for imports, a dated rule and a disabled one, so the rules
 * page shows each kind of condition and action the editor offers.
 */
export const demoRules: DemoRule[] = [
  {
    name: "Streaming subscriptions",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: ["Subscription"],
    definition: (refs) => ({
      condition: {
        field: "payeeId",
        op: "in",
        value: STREAMING.map((p) => refs.payee(p)),
      },
      actions: [
        {
          type: "set_category",
          categoryId: refs.category("Entertainment > Streaming Services"),
          onlyIfEmpty: true,
        },
        addTags(refs, ["Subscription"]),
      ],
    }),
    matches: (tx) => STREAMING.includes(tx.payeeName),
  },
  {
    name: "Medical expenses",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: ["Medical"],
    definition: (refs) => ({
      condition: {
        field: "categoryId",
        op: "in",
        value: MEDICAL.map((c) => refs.category(c)),
      },
      actions: [addTags(refs, ["Medical"])],
    }),
    matches: (tx) => !tx.isSplit && MEDICAL.includes(tx.categoryPath),
  },
  {
    name: "Doctor visits are tax deductible",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: ["Tax Deductible"],
    definition: (refs) => ({
      condition: {
        field: "payeeId",
        op: "eq",
        value: refs.payee("Dr. Smith"),
      },
      actions: [
        {
          type: "set_category",
          categoryId: refs.category("Health > Doctor Visits"),
          onlyIfEmpty: true,
        },
        addTags(refs, ["Tax Deductible"]),
      ],
    }),
    matches: (tx) => tx.payeeName === "Dr. Smith",
  },
  {
    name: "Freelance income",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: ["Business", "Tax Deductible"],
    definition: (refs) => ({
      condition: {
        all: [
          { field: "type", op: "eq", value: "INCOME" },
          { field: "payeeText", op: "contains", value: "freelance" },
        ],
      },
      actions: [
        {
          type: "set_category",
          categoryId: refs.category("Freelance"),
          onlyIfEmpty: true,
        },
        addTags(refs, ["Business", "Tax Deductible"]),
      ],
    }),
    matches: (tx) =>
      !tx.isTransfer &&
      tx.amount > 0 &&
      tx.payeeName.toLowerCase().includes("freelance"),
  },
  {
    name: "Vehicle running costs",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: ["Vehicle"],
    definition: (refs) => ({
      condition: {
        all: [
          {
            field: "categoryId",
            op: "inSubtree",
            value: refs.category("Transportation"),
          },
          {
            field: "categoryId",
            op: "neq",
            value: refs.category("Transportation > Public Transit"),
          },
        ],
      },
      actions: [addTags(refs, ["Vehicle"])],
    }),
    matches: (tx) =>
      !tx.isSplit &&
      tx.categoryPath.startsWith("Transportation > ") &&
      tx.categoryPath !== "Transportation > Public Transit",
  },
  {
    name: "Client dinners are reimbursable",
    enabled: true,
    triggers: ["create"],
    addsTags: ["Reimbursable"],
    definition: (refs) => ({
      condition: {
        field: "payeeId",
        op: "eq",
        value: refs.payee("The Keg Steakhouse"),
      },
      actions: [addTags(refs, ["Reimbursable"])],
    }),
    matches: (tx) => tx.payeeName === "The Keg Steakhouse",
  },
  {
    name: "Vacation fund savings",
    enabled: true,
    triggers: ["create"],
    addsTags: ["Vacation"],
    definition: (refs) => ({
      condition: {
        all: [
          { field: "type", op: "eq", value: "TRANSFER" },
          { field: "toAccountId", op: "eq", value: refs.account("vacation") },
        ],
      },
      actions: [addTags(refs, ["Vacation"])],
    }),
    matches: (tx) =>
      !!tx.isTransfer && tx.amount < 0 && tx.transferAccountKey === "vacation",
  },
  {
    name: "Summer trip",
    enabled: true,
    triggers: ["create", "import"],
    addsTags: SUMMER_TAGS,
    activeWindow: lastSummer,
    definition: (refs) => ({
      condition: {
        field: "categoryId",
        op: "eq",
        value: refs.category("Travel"),
      },
      actions: [addTags(refs, SUMMER_TAGS)],
    }),
    matches: (tx) => !tx.isSplit && tx.categoryPath === "Travel",
  },
  {
    name: "Coffee shops",
    enabled: true,
    triggers: ["import"],
    definition: (refs) => ({
      condition: {
        any: COFFEE.map((name) => ({
          field: "payeeText" as const,
          op: "contains" as const,
          value: name.toLowerCase(),
        })),
      },
      actions: [
        {
          type: "set_category",
          categoryId: refs.category("Food > Coffee Shops"),
          onlyIfEmpty: true,
        },
      ],
    }),
    matches: (tx) =>
      COFFEE.some((c) => tx.payeeName.toLowerCase().includes(c.toLowerCase())),
  },
  {
    name: "Clean up Amazon payee names",
    enabled: true,
    triggers: ["import"],
    stopProcessing: false,
    definition: (refs) => ({
      condition: { field: "payeeText", op: "startsWith", value: "amazon" },
      actions: [
        {
          type: "set_payee",
          payeeId: refs.payee("Amazon.ca"),
          onlyIfEmpty: false,
        },
      ],
    }),
    matches: (tx) => tx.payeeName.toLowerCase().startsWith("amazon"),
  },
  {
    // Off: an AI review needs a provider, which the demo does not configure.
    name: "Review large purchases",
    enabled: false,
    triggers: ["create", "import"],
    definition: () => ({
      condition: {
        all: [
          { field: "type", op: "eq", value: "EXPENSE" },
          { field: "absAmount", op: "gte", value: 1000 },
        ],
      },
      actions: [
        {
          type: "request_ai_review",
          instruction:
            "Check whether this purchase needs a warranty recorded, and suggest a split if it covers several things.",
        },
      ],
    }),
    matches: (tx) => !tx.isTransfer && tx.amount <= -1000,
  },
];

/** Whether `date` is inside the rule's active window on `referenceDate`. */
function inWindow(rule: DemoRule, date: string, referenceDate: Date): boolean {
  if (!rule.activeWindow) return true;
  const { from, to } = rule.activeWindow(referenceDate);
  return date >= from && date <= to;
}

export interface DemoRuleApplication {
  rule: DemoRule;
  /** The row's tag names before and after the rule, sorted. */
  tagsBefore: string[];
  tagsAfter: string[];
}

/**
 * The tag changes the demo's rules made to one ledger row when it was
 * created, in rule order: what the trace records and what the row carries.
 * A rule that matched and added nothing new changed nothing and has no entry.
 */
export function demoRuleApplications(
  tx: DemoTransaction,
  referenceDate: Date,
): DemoRuleApplication[] {
  const applications: DemoRuleApplication[] = [];
  let tags: string[] = [];
  for (const rule of demoRules) {
    if (!rule.enabled || !rule.triggers.includes("create")) continue;
    if (!inWindow(rule, tx.date, referenceDate) || !rule.matches(tx)) continue;
    const added = (rule.addsTags ?? []).filter((t) => !tags.includes(t));
    if (added.length > 0) {
      const after = [...tags, ...added].sort();
      applications.push({ rule, tagsBefore: tags, tagsAfter: after });
      tags = after;
    }
    if (rule.stopProcessing) break;
  }
  return applications;
}
