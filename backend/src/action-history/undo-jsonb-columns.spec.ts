import { readFileSync } from "fs";
import { join } from "path";
import { ALLOWED_COLUMNS } from "./action-history.service";
import {
  replayedSecurityEdit,
  UNDO_JSONB_COLUMNS,
  undoInsertValue,
} from "./undo-jsonb-columns";

const schema = readFileSync(
  join(__dirname, "../../../database/schema.sql"),
  "utf8",
);

function jsonbColumnsOf(table: string): string[] {
  const body = new RegExp(
    `CREATE TABLE (?:IF NOT EXISTS )?${table} \\(\\n([\\s\\S]*?)\\n\\);`,
  ).exec(schema)?.[1];
  if (!body) throw new Error(`${table} not found in schema.sql`);
  return [...body.matchAll(/^\s+(\w+)\s+JSONB\b/gm)].map((match) => match[1]);
}

describe("UNDO_JSONB_COLUMNS", () => {
  it.each(Object.keys(ALLOWED_COLUMNS))(
    "names exactly the JSONB columns an undo writes to %s",
    (table) => {
      const replayed = jsonbColumnsOf(table).filter((column) =>
        ALLOWED_COLUMNS[table].has(column),
      );
      expect([...(UNDO_JSONB_COLUMNS[table] ?? [])].sort()).toEqual(
        replayed.sort(),
      );
    },
  );

  it("binds an array as JSON for a JSONB column only", () => {
    expect(undoInsertValue("scheduled_transactions", "tag_ids", [])).toBe("[]");
    expect(undoInsertValue("payees", "abbreviations", ["hd"])).toEqual(["hd"]);
    expect(undoInsertValue("securities", "asset_weightings", null)).toBeNull();
  });
});

describe("replayedSecurityEdit", () => {
  const split = [{ name: "Bonds", weight: 1 }];

  it("clears the asset split when the replay moves to a type that takes none", () => {
    expect(
      replayedSecurityEdit(
        { securityType: "STOCK", assetWeightings: null },
        { securityType: "ETF", assetWeightings: null },
        "ETF",
      ),
    ).toEqual({ securityType: "STOCK", assetWeightings: null });
  });

  it("leaves an unchanged split out when the type stays or takes a split", () => {
    const same = { securityType: "STOCK", assetWeightings: null };
    expect(replayedSecurityEdit(same, same, "STOCK")).toEqual({
      securityType: "STOCK",
    });
    expect(
      replayedSecurityEdit(
        { securityType: "GIC", assetWeightings: split },
        { securityType: "ETF", assetWeightings: split },
        "ETF",
      ),
    ).toEqual({ securityType: "GIC" });
    expect(
      replayedSecurityEdit({ name: "Old" }, { name: "New" }, "ETF"),
    ).toEqual({ name: "Old" });
  });
});
