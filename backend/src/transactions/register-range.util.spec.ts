import { registerRangeReadsLines } from "./register-range.util";
import { searchSelectsTransfersOnly } from "./transaction-search-query.util";

describe("registerRangeReadsLines (INV-REPORT-006)", () => {
  it.each([
    [{ categoryIds: ["transfer"] }, true],
    [{ categoryIds: ["uncategorized"] }, true],
    [{ tagIds: ["t"] }, true],
    [{ reportSide: "expense" }, true],
    [{}, false],
    [{ categoryIds: [], tagIds: [] }, false],
    [{ search: "is:transfer" }, true],
    [{ search: "-is:transfer" }, false],
    [{ search: "rent" }, false],
  ])("%j reads lines: %s", (filters, expected) => {
    expect(registerRangeReadsLines(filters)).toBe(expected);
  });
});

describe("searchSelectsTransfersOnly", () => {
  it.each([
    ["is:transfer", true],
    ["rent is:transfer", true],
    ["-is:transfer", false],
    ["is:split", false],
    ["transfer", false],
    ["", false],
    [undefined, false],
  ])("%s -> %s", (search, expected) => {
    expect(searchSelectsTransfersOnly(search)).toBe(expected);
  });
});
