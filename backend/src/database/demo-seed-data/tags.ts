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
 * Which tags a demo ledger row carries, by tag name, from what the row is:
 * the same tests the demo's transaction rules state (`./rules.ts`), so the
 * rules page describes the tags the register shows. A split parent's tags go
 * on the parent row; no seeded split line carries its own.
 */
export function demoTagsFor(tx: DemoTransaction): string[] {
  const tags: string[] = [];
  const category = tx.categoryPath;
  if (category === "Entertainment > Streaming Services") {
    tags.push("Subscription");
  }
  if (category === "Health > Doctor Visits") {
    tags.push("Medical", "Tax Deductible");
  }
  if (category === "Health > Pharmacy") tags.push("Medical");
  if (category === "Freelance") tags.push("Business", "Tax Deductible");
  if (category === "Travel") tags.push("Vacation", "trip:Summer Vacation");
  if (tx.description === "Vacation fund contribution") tags.push("Vacation");
  if (category === "Gifts & Donations") tags.push("occasion:Christmas");
  // A client dinner, claimed back from the freelance work.
  if (tx.payeeName === "The Keg Steakhouse") tags.push("Reimbursable");
  if (
    category === "Transportation > Maintenance" ||
    category === "Transportation > Car Insurance" ||
    category === "Transportation > Fuel"
  ) {
    tags.push("Vehicle");
  }
  if (tx.warrantyName) tags.push("Warranty");
  return tags;
}
