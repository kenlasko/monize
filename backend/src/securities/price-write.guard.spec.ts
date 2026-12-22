import { readFileSync } from "fs";
import { join } from "path";
import { execFileSync } from "child_process";
import { classMethods, stripComments } from "./provider-priced.guard.spec";

/**
 * INV-PRICE-001, INV-PRICE-002: a stored price is a bare number read in the
 * security's currency, so every provider price passes `decidePriceCurrency`
 * for that one security immediately before it is written. `SecurityPriceService`
 * therefore has one writer of a quote (`storeQuote`) and one of a series
 * (`storeSeries`), and the raw upserts behind them have no other caller.
 *
 * The mistake is mechanical -- a new refresh or backfill path that calls the
 * upsert with what the provider answered -- and the fix is to call `storeQuote`
 * or `storeSeries` instead, never an entry here.
 */
const SRC_ROOT = join(__dirname, "..");
const PRICE_SERVICE = "securities/security-price.service.ts";

/** Each raw upsert and the only method that may call it. */
const WRITERS: ReadonlyArray<readonly [upsert: string, door: string]> = [
  ["savePriceData", "storeQuote"],
  ["bulkUpsertPrices", "storeSeries"],
];

/**
 * Files that insert into `security_prices`, with where their price comes from.
 * Shrink-only: a provider's price is written by `SecurityPriceService`.
 */
const INSERTERS: ReadonlyMap<string, string> = new Map([
  [PRICE_SERVICE, "the doors above, a manual price and a trade's own price"],
  ["bonds/bond-price.service.ts", "the bond engine's own computed price"],
  ["import/mny/writers/write-prices.ts", "a Money file's own price history"],
  ["database/demo-seed.service.ts", "the demo account's generated prices"],
  ["database/demo-seed-options.ts", "the demo account's generated prices"],
]);

/** Methods calling `this.<name>(` in a class source, by method name. */
export function callersOf(source: string, name: string): string[] {
  const call = new RegExp(`\\bthis\\s*\\.${name}\\s*\\(`);
  return [...classMethods(stripComments(source))]
    .filter(([, body]) => call.test(body))
    .map(([method]) => method);
}

describe("provider prices are written through the currency decision", () => {
  const source = readFileSync(join(SRC_ROOT, PRICE_SERVICE), "utf8");
  const methods = classMethods(stripComments(source));

  it.each(WRITERS)("%s is called by %s only", (upsert, door) => {
    expect(callersOf(source, upsert)).toEqual([door]);
  });

  it.each(WRITERS.map(([, door]) => door))(
    "%s refuses and converts before it writes",
    (door) => {
      const body = methods.get(door)!;
      const refuse = body.search(/this\.refuseForeignCurrency\(/);
      const convert = body.search(/priceConversionOf\(/);
      const write = body.search(/this\.(?:savePriceData|bulkUpsertPrices)\(/);
      expect(refuse).toBeGreaterThan(-1);
      expect(convert).toBeGreaterThan(refuse);
      expect(write).toBeGreaterThan(convert);
    },
  );

  it("finds a second caller of an upsert", () => {
    const bad = `class A {\n  async storeSeries() {\n    await this.bulkUpsertPrices();\n  }\n  async newBackfill() {\n    await this.bulkUpsertPrices();\n  }\n}\n`;
    expect(callersOf(bad, "bulkUpsertPrices")).toEqual([
      "storeSeries",
      "newBackfill",
    ]);
  });

  it("no other file inserts a price", () => {
    const files = execFileSync("git", ["ls-files", "--", "*.ts"], {
      cwd: SRC_ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file && !file.endsWith(".spec.ts"));
    expect(files.length).toBeGreaterThan(100);
    const inserting = files.filter((file) =>
      /INSERT\s+INTO\s+security_prices\b/i.test(
        stripComments(readFileSync(join(SRC_ROOT, file), "utf8")),
      ),
    );
    expect(inserting.sort()).toEqual([...INSERTERS.keys()].sort());
  });
});
