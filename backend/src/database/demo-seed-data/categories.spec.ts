import { demoAccounts } from "./accounts";
import { demoCategories, demoCategoryPaths } from "./categories";
import { demoPayees } from "./payees";
import { demoScheduledTransactions } from "./scheduled";
import { generateTransactions } from "./transactions";
import { demoWarranties } from "./warranties";

/**
 * The demo seed writes categories by raw SQL and looks every reference up by
 * path, falling back to NULL when it finds none: a misspelt path would ship
 * an uncategorized row rather than fail the seed. These checks make that a
 * test failure instead.
 */
const paths = demoCategoryPaths();
const transferPaths = new Set(
  demoCategories
    .filter((c) => c.type === "transfer")
    .flatMap((c) => [c.name, ...c.subs.map((s) => `${c.name} > ${s.name}`)]),
);
const transactions = generateTransactions(new Date());

describe("demo categories", () => {
  it("gives every category and subcategory its own Lucide icon name", () => {
    const missing = demoCategories.flatMap((c) => [
      ...(c.icon ? [] : [c.name]),
      ...c.subs.filter((s) => !s.icon).map((s) => `${c.name} > ${s.name}`),
    ]);
    expect(missing).toEqual([]);
    for (const c of demoCategories) {
      expect(c.icon).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const s of c.subs)
        expect(s.icon).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it("offers all three category types", () => {
    expect(new Set(demoCategories.map((c) => c.type))).toEqual(
      new Set(["income", "expense", "transfer"]),
    );
  });

  it("resolves every category path the demo data names", () => {
    const named = [
      ...transactions.map((t) => t.categoryPath),
      ...transactions.flatMap((t) =>
        (t.splits ?? []).map((s) => s.categoryPath),
      ),
      ...demoScheduledTransactions.map((s) => s.categoryPath),
      ...demoScheduledTransactions.flatMap((s) =>
        (s.splits ?? []).map((x) => x.categoryPath),
      ),
      ...demoPayees.map((p) => p.categoryPath),
      ...demoAccounts.map((a) => a.interestCategoryPath),
      ...demoWarranties.map((w) => w.purchase?.categoryPath),
    ].filter((p): p is string => !!p);
    expect(named.filter((p) => !paths.has(p))).toEqual([]);
  });

  it("puts a Transfer category on every plain transfer, and on nothing else", () => {
    const transfers = transactions.filter((t) => t.isTransfer);
    expect(transfers.length).toBeGreaterThan(20);
    for (const t of transfers)
      expect(transferPaths.has(t.categoryPath)).toBe(true);

    // A category row and a settings row take only Income or Expense
    // (INV-CATEGORY-001); the database refuses a Transfer one there.
    const nonTransferPaths = [
      ...transactions.filter((t) => !t.isTransfer).map((t) => t.categoryPath),
      ...transactions.flatMap((t) =>
        (t.splits ?? []).map((s) => s.categoryPath),
      ),
      ...demoScheduledTransactions
        .filter((s) => !s.isTransfer)
        .map((s) => s.categoryPath),
      ...demoPayees.map((p) => p.categoryPath),
    ].filter((p): p is string => !!p);
    expect(nonTransferPaths.filter((p) => transferPaths.has(p))).toEqual([]);
  });
});

describe("demo account icons", () => {
  it("draws an icon on every account that has no institution logo", () => {
    const bare = demoAccounts.filter((a) => !a.institution && !a.icon);
    expect(bare.map((a) => a.key)).toEqual([]);
  });
});

describe("demo bill payment websites", () => {
  it("gives a few bills an absolute https payment website", () => {
    const withSite = demoScheduledTransactions.filter((s) => s.paymentWebsite);
    expect(withSite.length).toBeGreaterThanOrEqual(2);
    for (const s of withSite) {
      expect(new URL(s.paymentWebsite!).protocol).toBe("https:");
    }
  });
});
