import { isDeepStrictEqual } from "util";
import { acceptsManualAssetWeightings } from "../securities/security-enums";

/**
 * The JSONB columns an undo re-inserts, by table: checked against
 * `database/schema.sql` in both directions by `undo-jsonb-columns.spec.ts`.
 */
export const UNDO_JSONB_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> =
  {
    scheduled_transactions: new Set(["custom_recurrence", "tag_ids"]),
    securities: new Set([
      "sector_weightings",
      "country_weightings",
      "asset_weightings",
    ]),
    budgets: new Set(["config"]),
    custom_reports: new Set(["filters", "config"]),
    investment_reports: new Set(["config"]),
  };

/**
 * A snapshot value as a raw INSERT binds it. The driver sends a JavaScript
 * array as a PostgreSQL array literal: right for a `TEXT[]` column
 * (`payees.abbreviations`), refused by a JSONB one (issue #3436).
 */
export function undoInsertValue(
  tableName: string,
  column: string,
  value: unknown,
): unknown {
  return Array.isArray(value) && UNDO_JSONB_COLUMNS[tableName]?.has(column)
    ? JSON.stringify(value)
    : value;
}

/**
 * What replaying a security edit writes. A split the edit left alone is left
 * out: deleting an asset class or filling an ETF's breakdown changes one
 * without a history entry, so undoing an unrelated edit must not write the old
 * one back. A replay that moves the security (`currentType`, read under its row
 * lock) to a type that takes no manual asset split clears the split instead, as
 * `SecuritiesService.update` does: nothing on that type shows or clears it.
 */
export function replayedSecurityEdit(
  before: Record<string, any>,
  after: Record<string, any> | null,
  currentType: string | null,
): Record<string, any> {
  const { assetWeightings, countryWeightings, ...rest } = before;
  const changed = Object.fromEntries(
    Object.entries({ assetWeightings, countryWeightings }).filter(
      ([key, value]) =>
        value !== undefined &&
        !isDeepStrictEqual(value ?? null, after?.[key] ?? null),
    ),
  );
  const dropsAssetSplit =
    before.securityType !== undefined &&
    before.securityType !== currentType &&
    !acceptsManualAssetWeightings(before.securityType);
  return {
    ...rest,
    ...changed,
    ...(dropsAssetSplit ? { assetWeightings: null } : {}),
  };
}
