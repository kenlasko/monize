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
 * A payee's abbreviations in Quick Add (docs/specs/payee-abbreviations.md):
 * a word typed exactly as one, ignoring case, names that payee before any
 * name read on the same span.
 */

const payee = (
  id: string,
  name: string,
  abbreviations: string[] = [],
): QuickAddCandidatePayee => ({
  id,
  name,
  defaultCategoryId: null,
  aliases: [],
  abbreviations,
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
  payee("p-hd", "Home Depot", ["hd", "depot"]),
  payee("p-shell", "Shell"),
  payee("p-gas-bar", "Gas Bar", ["shell"]),
  payee("p-tim", "Tim Hortons", ["th"]),
];
const CATEGORIES = [
  category("c-groc", "Groceries", "Food: Groceries", "GR"),
  category("c-reno", "Renovations", "Home: Renovations"),
  category("c-hd", "HD", "Home: HD"),
];

function read(
  text: string,
  over: Partial<QuickAddParseInput> = {},
): QuickAddReading {
  return readQuickAddText({
    text,
    today: "2026-12-12",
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

describe("Quick Add: payee abbreviations", () => {
  it("reads any of a payee's abbreviations, in any case, as that payee", () => {
    for (const typed of ["hd", "HD", "Hd", "depot", "DEPOT"]) {
      const r = read(`84.37 ${typed} renovations`);
      expect(ids(r.payee?.candidates)).toEqual(["p-hd"]);
      expect(r.payee?.partial).toBeFalsy();
      expect(ids(r.category?.candidates)).toEqual(["c-reno"]);
      expect(r.leftover).toBeNull();
    }
  });

  it("resolves the abbreviation before a payee of that exact name", () => {
    // "shell" is Gas Bar's abbreviation and Shell's name: the abbreviation
    // wins and the named payee is offered as an alternative.
    const r = read("40 shell");
    expect(ids(r.payee?.candidates)).toEqual(["p-gas-bar"]);
    expect(ids(r.payeeAlternatives)).toContain("p-shell");
  });

  it("resolves the abbreviation before a category of that exact name", () => {
    const r = read("12 hd");
    expect(ids(r.payee?.candidates)).toEqual(["p-hd"]);
    expect(r.category).toBeNull();
    expect(ids(r.categoryAlternatives)).toContain("c-hd");
  });

  it("reads a payee abbreviation beside a category abbreviation", () => {
    const r = read("8.50 th gr");
    expect(ids(r.payee?.candidates)).toEqual(["p-tim"]);
    expect(ids(r.category?.candidates)).toEqual(["c-groc"]);
  });

  it("matches only the whole word, never a word that starts with it", () => {
    const r = read("5 hdmi cable");
    expect(ids(r.payee?.candidates)).not.toContain("p-hd");
  });

  it("leaves a longer name that covers the word to that name", () => {
    const r = read("3.50 tim hortons");
    expect(ids(r.payee?.candidates)).toEqual(["p-tim"]);
  });

  it("reads names as before when no payee has an abbreviation", () => {
    const r = read("40 shell", {
      payees: PAYEES.map((p) => ({ ...p, abbreviations: undefined })),
    });
    expect(ids(r.payee?.candidates)).toEqual(["p-shell"]);
  });
});
