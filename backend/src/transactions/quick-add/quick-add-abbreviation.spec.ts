import {
  QuickAddParseInput,
  QuickAddReading,
  readQuickAddText,
} from "./quick-add-parse.util";
import { resolveQuickAddVocabulary } from "./quick-add-vocabulary";
import {
  QuickAddCandidateCategory,
  QuickAddCandidatePayee,
} from "./quick-add.types";

/**
 * A category's abbreviation in Quick Add (docs/future-plans/category-tax-groups.md
 * task B2): a word typed exactly as it, ignoring case, names that category
 * before any name read on the same span.
 */

const payee = (id: string, name: string): QuickAddCandidatePayee => ({
  id,
  name,
  defaultCategoryId: null,
  aliases: [],
});
const category = (
  id: string,
  name: string,
  path = name,
  abbreviation: string | null = null,
): QuickAddCandidateCategory => ({
  id,
  name,
  path,
  categoryType: "expense",
  abbreviation,
});

const PAYEES = [
  payee("p-loblaws", "Loblaws"),
  payee("p-shell", "Shell"),
  payee("p-tim", "Tim Hortons"),
];
const CATEGORIES = [
  category("c-groc", "Groceries", "Food: Groceries", "GR"),
  category("c-gas", "Gas", "Auto: Gas"),
  category("c-fuel", "Fuel", "Auto: Fuel", "gas"),
  category("c-car", "Car Wash", "Auto: Car Wash", "shell"),
  category("c-coffee", "Coffee", "Food: Coffee", "tim"),
];

function read(
  text: string,
  over: Partial<QuickAddParseInput> = {},
): QuickAddReading {
  return readQuickAddText({
    text,
    today: "2026-12-11",
    locale: "en",
    numberFormat: "en-US",
    dateFormat: "YYYY-MM-DD",
    vocabulary: resolveQuickAddVocabulary("en"),
    accounts: [],
    payees: PAYEES,
    categories: CATEGORIES,
    heldCurrencies: [{ code: "CAD", symbol: "$" }],
    ...over,
  });
}

const ids = (items: ReadonlyArray<{ id: string }> | undefined) =>
  (items ?? []).map((item) => item.id);

describe("Quick Add: category abbreviations", () => {
  it("reads an abbreviation typed in any case as its category", () => {
    for (const typed of ["gr", "GR", "Gr"]) {
      const r = read(`84.37 loblaws ${typed}`);
      expect(ids(r.payee?.candidates)).toEqual(["p-loblaws"]);
      expect(ids(r.category?.candidates)).toEqual(["c-groc"]);
      expect(r.leftover).toBeNull();
    }
  });

  it("resolves the abbreviation before another category's name", () => {
    // "gas" is Fuel's abbreviation and Gas's name: the abbreviation wins and
    // the named category is offered as an alternative.
    const r = read("40 gas");
    expect(ids(r.category?.candidates)).toEqual(["c-fuel"]);
    expect(ids(r.categoryAlternatives)).toContain("c-gas");
  });

  it("resolves the abbreviation before a payee of that exact name", () => {
    const r = read("15 shell");
    expect(ids(r.category?.candidates)).toEqual(["c-car"]);
    expect(r.payee).toBeNull();
    expect(ids(r.payeeAlternatives)).toEqual(["p-shell"]);
  });

  it("matches only the whole word, never a word that starts with it", () => {
    const r = read("5 grapes");
    expect(r.category).toBeNull();
  });

  it("leaves a longer name that covers the word to that name", () => {
    const r = read("3.50 tim hortons");
    expect(ids(r.payee?.candidates)).toEqual(["p-tim"]);
    expect(r.category).toBeNull();
  });

  it("reads names as before when no category has an abbreviation", () => {
    const r = read("40 gas", {
      categories: CATEGORIES.map((c) => ({ ...c, abbreviation: null })),
    });
    expect(ids(r.category?.candidates)).toEqual(["c-gas"]);
  });
});
