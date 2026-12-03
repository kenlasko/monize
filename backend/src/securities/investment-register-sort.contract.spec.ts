import { readFileSync } from "fs";
import { join } from "path";
import { INVESTMENT_TRANSACTION_SORT_FIELDS } from "./investment-register-order";

/**
 * The brokerage register's sortable columns are ONE list, declared in two
 * layers. A field the browser offers and the server refuses is a 400 behind a
 * column header; a field the server accepts and the browser omits is a column
 * nobody can sort by. The browser's copy cannot import this one, so it is
 * read from source and compared.
 */
const repoRoot = join(__dirname, "..", "..", "..");

describe("the brokerage register's sortable columns", () => {
  it("are the same list, in the same order, in both layers", () => {
    const frontend = readFileSync(
      join(repoRoot, "frontend/src/lib/investment-transaction-sort.ts"),
      "utf8",
    );
    const declaration = frontend.match(
      /INVESTMENT_TRANSACTION_SORT_FIELDS\s*=\s*\[([\s\S]*?)\]\s*as const/,
    );
    // The frontend list must stay an `as const` array of quoted names, or
    // this scan stops covering it.
    expect(declaration).not.toBeNull();

    const declared = [...declaration![1].matchAll(/["']([A-Za-z]+)["']/g)].map(
      (match) => match[1],
    );
    expect(declared).toEqual([...INVESTMENT_TRANSACTION_SORT_FIELDS]);
  });
});
