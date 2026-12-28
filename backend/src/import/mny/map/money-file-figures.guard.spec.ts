import { readFileSync } from "fs";
import { join } from "path";

/**
 * Issue #3350: the file side of the verification must not come from the
 * mapper, or a row the mapper misses is missing from both sides and they agree.
 * `money-file-figures.ts` may read Money's rows, the facts about which rows
 * Money posts, the activity codes and the shared arithmetic, and nothing that
 * decides what a row becomes in Monize.
 */
describe("money-file-figures imports (guard)", () => {
  const source = readFileSync(join(__dirname, "money-file-figures.ts"), "utf8");
  const imported = [...source.matchAll(/from\s+"([^"]+)"/g)].map(
    (match) => match[1],
  );

  const ALLOWED = [
    "../../../common/round.util",
    "../../../securities/entities/investment-transaction.entity",
    "../../../securities/investment-replay.util",
    "../model/mny-actions",
    "../model/mny-model",
    "../model/mny-rows",
    "../tables/read-transactions",
    "./map-transfers",
  ];

  it("reads its imports", () => {
    expect(imported.length).toBeGreaterThan(3);
  });

  it("imports no mapper, mapped row or writer", () => {
    expect(imported.filter((from) => !ALLOWED.includes(from))).toEqual([]);
  });
});
