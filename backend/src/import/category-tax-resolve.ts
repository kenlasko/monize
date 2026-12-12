import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";

/**
 * Find-or-create of the reference rows a category's tax settings point at,
 * shared by the importers that write them (the Money import and the QIF
 * import, docs/future-plans/category-tax-groups.md section 10).
 *
 * A group or form is matched by case-insensitive name, a line by form, line
 * number and name, each as the unique index compares it. A concurrent insert of
 * the same key is adopted rather than aborting the import (INV-IMPORT-003).
 */

/** A tax form to find or create. */
export interface WantedTaxForm {
  readonly name: string;
  readonly jurisdiction: string | null;
  readonly externalRef: string | null;
}

/** A tax line to find or create, on a form named by `formKey`. */
export interface WantedTaxLine {
  readonly formKey: string;
  readonly lineNumber: string | null;
  readonly name: string;
  readonly externalRef: string;
}

/** The `resolveByName` statements for `tax_forms`. */
export function taxFormsTable(
  manager: EntityManager,
  userId: string,
): NamedTable<WantedTaxForm> {
  return {
    label: "Tax form",
    selectAll: `SELECT id, name FROM tax_forms WHERE user_id = $1`,
    selectByName: `SELECT id FROM tax_forms
                    WHERE user_id = $1 AND lower(name) = lower($2)`,
    nameOf: (form) => form.name,
    insert: async (form) =>
      returnedRows<{ id: string }>(
        await manager.query(
          `INSERT INTO tax_forms (user_id, name, jurisdiction, external_ref)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING RETURNING id`,
          [userId, form.name, form.jurisdiction, form.externalRef],
        ),
      )[0]?.id,
  };
}

export const fold = (text: string): string => text.toLowerCase();

export const lineMatchKey = (lineNumber: string | null, name: string): string =>
  `${fold(lineNumber ?? "")}|${fold(name)}`;

export interface Resolved {
  readonly idByKey: Map<string, string>;
  created: number;
  reused: number;
}

/** The statements `resolveByName` runs for one table. */
export interface NamedTable<T> {
  readonly label: string;
  /** `$1` user id: every row's id and name. */
  readonly selectAll: string;
  /** `$1` user id, `$2` name: the row that name matches, case-insensitively. */
  readonly selectByName: string;
  readonly nameOf: (item: T) => string;
  /** Inserts unless the name is taken; the new id, or undefined on a conflict. */
  readonly insert: (item: T) => Promise<string | undefined>;
}

/** Find-or-create by case-insensitive name: category groups and tax forms. */
export async function resolveByName<T>(
  manager: EntityManager,
  userId: string,
  wanted: ReadonlyMap<string, T>,
  table: NamedTable<T>,
): Promise<Resolved> {
  const resolved: Resolved = { idByKey: new Map(), created: 0, reused: 0 };
  if (wanted.size === 0) {
    return resolved;
  }
  const existing = returnedRows<{ id: string; name: string }>(
    await manager.query(table.selectAll, [userId]),
  );
  const idByName = new Map(existing.map((row) => [fold(row.name), row.id]));
  for (const [key, item] of wanted) {
    const name = table.nameOf(item);
    const already = idByName.get(fold(name));
    if (already) {
      resolved.idByKey.set(key, already);
      resolved.reused += 1;
      continue;
    }
    const inserted = await table.insert(item);
    if (inserted) {
      resolved.created += 1;
      resolved.idByKey.set(key, inserted);
      idByName.set(fold(name), inserted);
      continue;
    }
    // Lost to a concurrent insert of the same name: adopt the winner.
    const winner = returnedRows<{ id: string }>(
      await manager.query(table.selectByName, [userId, name]),
    )[0];
    if (!winner) {
      throw new Error(
        `${table.label} insert for "${name}" conflicted but no row matches`,
      );
    }
    resolved.idByKey.set(key, winner.id);
    resolved.reused += 1;
  }
  return resolved;
}

export async function resolveLines(
  manager: EntityManager,
  userId: string,
  wanted: ReadonlyMap<string, WantedTaxLine>,
  formIdByKey: ReadonlyMap<string, string>,
): Promise<Resolved> {
  const resolved: Resolved = { idByKey: new Map(), created: 0, reused: 0 };
  if (wanted.size === 0) {
    return resolved;
  }
  const formIds = [...new Set(formIdByKey.values())];
  const existing = returnedRows<{
    id: string;
    tax_form_id: string;
    line_number: string | null;
    name: string;
  }>(
    await manager.query(
      `SELECT id, tax_form_id, line_number, name FROM tax_form_lines
        WHERE user_id = $1 AND tax_form_id = ANY($2::uuid[])`,
      [userId, formIds],
    ),
  );
  const idByMatch = new Map(
    existing.map((row) => [
      `${row.tax_form_id}|${lineMatchKey(row.line_number, row.name)}`,
      row.id,
    ]),
  );
  for (const [key, line] of wanted) {
    const formId = formIdByKey.get(line.formKey) as string;
    const match = `${formId}|${lineMatchKey(line.lineNumber, line.name)}`;
    const already = idByMatch.get(match);
    if (already) {
      resolved.idByKey.set(key, already);
      resolved.reused += 1;
      continue;
    }
    const insertedId = returnedRows<{ id: string }>(
      await manager.query(
        `INSERT INTO tax_form_lines (user_id, tax_form_id, line_number, name, external_ref)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [userId, formId, line.lineNumber, line.name, line.externalRef],
      ),
    )[0]?.id;
    if (insertedId) {
      resolved.idByKey.set(key, insertedId);
      resolved.created += 1;
      idByMatch.set(match, insertedId);
      continue;
    }
    const winner = returnedRows<{ id: string }>(
      await manager.query(
        `SELECT id FROM tax_form_lines
          WHERE user_id = $1 AND tax_form_id = $2
            AND lower(coalesce(line_number, '')) = lower(coalesce($3::varchar, ''))
            AND lower(name) = lower($4)`,
        [userId, formId, line.lineNumber, line.name],
      ),
    )[0];
    if (!winner) {
      throw new Error(
        `Tax line insert for "${line.name}" conflicted but no row matches`,
      );
    }
    resolved.idByKey.set(key, winner.id);
    resolved.reused += 1;
  }
  return resolved;
}
