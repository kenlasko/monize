import { demoRuleApplications } from "./rules";
import type { DemoTransaction } from "./transactions";

export interface DemoTag {
  name: string;
  /** Hex colour, as the tag form stores it. */
  color: string;
  /** A Lucide icon name, from the frontend's curated lists. */
  icon: string;
}

/**
 * The demo's tags: plain labels and two `key:value` tags (`trip:`,
 * `occasion:`), the naming convention the tag reports group by
 * (`src/tags/tag-key-value.util.ts`).
 */
export const demoTags: DemoTag[] = [
  { name: "Subscription", color: "#8b5cf6", icon: "repeat" },
  { name: "Medical", color: "#ef4444", icon: "stethoscope" },
  { name: "Tax Deductible", color: "#10b981", icon: "receipt" },
  { name: "Business", color: "#3b82f6", icon: "briefcase" },
  { name: "Vacation", color: "#f59e0b", icon: "plane" },
  { name: "Reimbursable", color: "#ec4899", icon: "hand-coins" },
  { name: "Vehicle", color: "#64748b", icon: "car" },
  { name: "Warranty", color: "#14b8a6", icon: "shield-check" },
  { name: "trip:Summer Vacation", color: "#f97316", icon: "luggage" },
  { name: "occasion:Christmas", color: "#dc2626", icon: "gift" },
];

/**
 * Which tags a demo ledger row carries, by tag name: the tags the demo's
 * transaction rules added when the row was created (`demoRuleApplications`),
 * and the two a person adds by hand, the Christmas occasion on the gifts and
 * Warranty on a purchase a warranty links to. A split parent's tags go on the
 * parent row; no seeded split line carries its own.
 */
export function demoTagsFor(
  tx: DemoTransaction,
  referenceDate: Date,
): string[] {
  const applied = demoRuleApplications(tx, referenceDate);
  const tags =
    applied.length > 0 ? [...applied[applied.length - 1].tagsAfter] : [];
  if (tx.categoryPath === "Gifts & Donations") tags.push("occasion:Christmas");
  if (tx.warrantyName) tags.push("Warranty");
  return tags;
}
