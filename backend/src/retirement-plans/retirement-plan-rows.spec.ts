import { PlanKindMatcher } from "./retirement-plan-row";
import {
  CategoryParents,
  firstMatchingKind,
  isCategoryWithin,
  KindMatchFacts,
  kindMatches,
} from "./retirement-plan-rows";

/**
 * The kind matcher (docs/specs/retirement-accounts.md decision 7): kinds in
 * position order, first match wins; a category matches its descendants; every
 * matcher a kind sets must match; a kind that sets none matches nothing.
 */
describe("retirement plan kind matching", () => {
  // Savings > RRSP contribution > Employer match; Interest is a root.
  const parents: CategoryParents = new Map([
    ["savings", null],
    ["rrsp", "savings"],
    ["employer", "rrsp"],
    ["interest", null],
  ]);

  const kind = (
    id: string,
    overrides: Partial<Omit<PlanKindMatcher, "id">> = {},
  ): PlanKindMatcher => ({
    id,
    categoryId: null,
    payeeId: null,
    matchTransfersIn: false,
    ...overrides,
  });

  const row = (overrides: Partial<KindMatchFacts> = {}): KindMatchFacts => ({
    categoryId: null,
    payeeId: null,
    transferIn: false,
    ...overrides,
  });

  describe("isCategoryWithin", () => {
    it("matches the category itself and every descendant, at any depth", () => {
      expect(isCategoryWithin("rrsp", "rrsp", parents)).toBe(true);
      expect(isCategoryWithin("employer", "rrsp", parents)).toBe(true);
      expect(isCategoryWithin("employer", "savings", parents)).toBe(true);
    });

    it("does not match an ancestor, a sibling tree or no category", () => {
      expect(isCategoryWithin("savings", "rrsp", parents)).toBe(false);
      expect(isCategoryWithin("interest", "rrsp", parents)).toBe(false);
      expect(isCategoryWithin(null, "rrsp", parents)).toBe(false);
    });

    it("ends on a cycle in stored data instead of looping", () => {
      const cyclic: CategoryParents = new Map([
        ["a", "b"],
        ["b", "a"],
      ]);
      expect(isCategoryWithin("a", "c", cyclic)).toBe(false);
    });
  });

  it("takes the first kind in the order given when two match", () => {
    const kinds = [
      kind("employer-kind", { categoryId: "employer" }),
      kind("rrsp-kind", { categoryId: "rrsp" }),
    ];
    expect(
      firstMatchingKind(kinds, row({ categoryId: "employer" }), parents),
    ).toBe("employer-kind");
    expect(
      firstMatchingKind(
        [...kinds].reverse(),
        row({ categoryId: "employer" }),
        parents,
      ),
    ).toBe("rrsp-kind");
  });

  it("matches a row in a descendant of the kind's category", () => {
    expect(
      firstMatchingKind(
        [kind("k", { categoryId: "savings" })],
        row({ categoryId: "employer" }),
        parents,
      ),
    ).toBe("k");
  });

  it("answers null when no kind matches", () => {
    expect(
      firstMatchingKind(
        [kind("k", { categoryId: "rrsp" })],
        row({ categoryId: "interest" }),
        parents,
      ),
    ).toBeNull();
    expect(
      firstMatchingKind([], row({ transferIn: true }), parents),
    ).toBeNull();
  });

  it("requires both the category and the payee when a kind sets both", () => {
    const both = kind("k", { categoryId: "rrsp", payeeId: "acme" });
    expect(
      kindMatches(both, row({ categoryId: "rrsp", payeeId: "acme" }), parents),
    ).toBe(true);
    expect(kindMatches(both, row({ categoryId: "rrsp" }), parents)).toBe(false);
    expect(kindMatches(both, row({ payeeId: "acme" }), parents)).toBe(false);
    expect(
      kindMatches(both, row({ categoryId: "rrsp", payeeId: "other" }), parents),
    ).toBe(false);
  });

  it("matches on the payee alone when that is all a kind sets", () => {
    const payee = kind("k", { payeeId: "acme" });
    expect(kindMatches(payee, row({ payeeId: "acme" }), parents)).toBe(true);
    expect(kindMatches(payee, row({ payeeId: "other" }), parents)).toBe(false);
  });

  it("matches every transfer in, and only a transfer in, with transfers-in alone", () => {
    const transfers = kind("k", { matchTransfersIn: true });
    expect(kindMatches(transfers, row({ transferIn: true }), parents)).toBe(
      true,
    );
    expect(
      kindMatches(
        transfers,
        row({ transferIn: true, categoryId: "interest", payeeId: "acme" }),
        parents,
      ),
    ).toBe(true);
    expect(kindMatches(transfers, row({ categoryId: "rrsp" }), parents)).toBe(
      false,
    );
  });

  it("matches a transfer in carrying the category when a kind sets both", () => {
    const both = kind("k", { categoryId: "rrsp", matchTransfersIn: true });
    expect(
      kindMatches(both, row({ transferIn: true, categoryId: "rrsp" }), parents),
    ).toBe(true);
    expect(kindMatches(both, row({ transferIn: true }), parents)).toBe(false);
    expect(kindMatches(both, row({ categoryId: "rrsp" }), parents)).toBe(false);
  });

  it("matches nothing with a kind that sets nothing", () => {
    const empty = kind("k");
    expect(kindMatches(empty, row(), parents)).toBe(false);
    expect(kindMatches(empty, row({ transferIn: true }), parents)).toBe(false);
    expect(
      firstMatchingKind(
        [empty, kind("next", { matchTransfersIn: true })],
        row({ transferIn: true }),
        parents,
      ),
    ).toBe("next");
  });
});
