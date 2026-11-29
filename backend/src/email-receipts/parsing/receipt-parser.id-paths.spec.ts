import {
  PARSER_ACCOUNT_ID_PATHS,
  PARSER_CATEGORY_ID_PATHS,
  collectParserAccountIds,
  collectParserCategoryIds,
} from "./receipt-parser.validation";
import { ReceiptParserDefinition } from "./receipt-parser.types";

/**
 * The delete guards read category and account ids from `PARSER_*_ID_PATHS`;
 * the collectors read the same fields from a definition. Every string a
 * collector reads from a fully populated definition is recorded here as a
 * path, and the two lists must be the same set, so a field added to a
 * collector and not to the path list (which would let a delete orphan it)
 * fails this spec.
 */
function readPaths(
  collect: (d: ReceiptParserDefinition) => string[],
  definition: object,
): string[] {
  const read = new Set<string>();
  const watch = (value: unknown, path: string): unknown => {
    if (typeof value !== "object" || value === null) return value;
    return new Proxy(value, {
      get(target, key, receiver) {
        const got = Reflect.get(target, key, receiver);
        if (typeof key === "symbol") return got;
        // An array index is the same path as the array.
        const next = Array.isArray(target) ? path : `${path}.${key}`;
        if (typeof got === "string") read.add(next);
        return watch(got, next);
      },
    });
  };
  collect(watch(definition, "$") as ReceiptParserDefinition);
  return [...read].sort();
}

const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FULL = {
  version: 2,
  categoryRules: [{ categoryId: ID(1), match: "x" }],
  defaultCategoryId: ID(2),
  shippingCategoryId: ID(3),
  feesCategoryId: ID(4),
  trade: {
    accountRules: [{ accountId: ID(5), match: "x" }],
    defaultAccountId: ID(6),
  },
};

describe("receipt parser id paths", () => {
  it("lists exactly the category fields collectParserCategoryIds reads", () => {
    expect(readPaths(collectParserCategoryIds, FULL)).toEqual(
      [...PARSER_CATEGORY_ID_PATHS].sort(),
    );
  });

  it("lists exactly the account fields collectParserAccountIds reads", () => {
    expect(readPaths(collectParserAccountIds, FULL)).toEqual(
      [...PARSER_ACCOUNT_ID_PATHS].sort(),
    );
  });
});
