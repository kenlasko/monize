import { EntityManager } from "typeorm";
import { compareMigrationFilenames } from "../common/db/migration-filename";
import { MONEY_SCALE, moneyUnits } from "../common/round.util";
import { actionTakesChargeLines } from "../securities/investment-charges.util";
import {
  BackupData,
  backupTables,
  parseProducedBySchemaMigration,
} from "./backup-format";

/**
 * Semantic backfills for rows that arrive from an artifact older than the
 * migration that changed what a stored value means.
 *
 * A migration that redefines a column backfills the rows the database holds
 * when it runs, once. A restore inserts rows exactly as the file stores them, so
 * an artifact written before the migration brings the old meaning back in
 * (A26-S06-04). Each entry here is that migration's backfill, replayed on the
 * restored rows of one user inside the restore transaction, keyed by the
 * migration that introduced the change. A new semantic migration adds an entry;
 * nothing else in the restore needs to know.
 */
export interface LegacyNormalization {
  /** The migration whose meaning change this repeats. */
  readonly migration: string;
  /**
   * Whether an artifact with no usable `producedBy` marker is OLDER than
   * `migration`. Positive evidence only: `false` means "not known to be old",
   * and the rows are then left as stored.
   */
  readonly markerlessArtifactIsOlder: (data: BackupData) => boolean;
  /**
   * Evidence in the artifact itself that it is older than `migration`,
   * whatever its marker says. The marker names the newest migration applied
   * where the backup was taken, and migrations apply in authoring order, not
   * merge order: a database can carry a marker that sorts after `migration`
   * and still never have run it, when a later-dated migration merged first.
   * Only an entry whose change leaves a trace in the file (a table that is
   * exported from then on) can say so; without one the marker decides.
   */
  readonly olderDespiteMarker?: (data: BackupData) => boolean;
  /** The migration's backfill, scoped to the restoring user's rows. */
  readonly apply: (manager: EntityManager, userId: string) => Promise<void>;
}

/**
 * The evidence rule for an artifact without a marker, shared by the entries
 * whose migration shipped in 1.19.0 together with `hidden_table_columns`.
 *
 * `user_preferences.hidden_table_columns` was added by
 * `20261012133629_user_preferences_hidden_table_columns.sql`. Both it and the
 * `skip_price_updates` migration first shipped in release 1.19.0 and neither in
 * 1.18.0, and the export writes every column of `user_preferences` (a
 * `SELECT *`, so a null value is still a key). A marker-less artifact whose
 * preference rows lack the key was therefore written before 1.19.0 and carries
 * the old meaning; one that has the key was written by 1.19.0, where `true` is a
 * deliberate user switch that must be kept. With no preference rows there is no
 * evidence either way, so nothing is normalized.
 */
function lacksHiddenTableColumns(data: BackupData): boolean {
  const rows = backupTables(data).user_preferences;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  return rows.every(
    (row) =>
      typeof row === "object" &&
      row !== null &&
      !("hidden_table_columns" in row),
  );
}

/**
 * Evidence that a marker-less artifact predates
 * `transactions.amount_is_provisional`
 * (`20261125132236_transactions_amount_is_provisional.sql`): the export writes
 * every column of `transactions`, so rows lacking the key were written before
 * the column existed. With no transaction rows there is no evidence, and with
 * the key present the file is not known to be old.
 */
function lacksAmountIsProvisional(data: BackupData): boolean {
  const rows = backupTables(data).transactions;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  return rows.every(
    (row) =>
      typeof row === "object" &&
      row !== null &&
      !("amount_is_provisional" in row),
  );
}

/**
 * The note the QIF importer appended to a provisional transfer leg's
 * description until issue #2400 retired it. This file is the only code that
 * still knows the text (`import/pending-import-note.guard.spec.ts`): it strips
 * it from a backup taken before the migration that stripped the database.
 */
export const LEGACY_PENDING_IMPORT_NOTE =
  "\u26a0\ufe0f PENDING IMPORT: Amount may need adjustment when importing the other account.";

/**
 * A transfer leg outside the shared-expense ledger, as the two backfills and
 * the strip select it: the importer never wrote a ledger row, so no note there
 * is its, and the shared-ledger protect trigger on transactions
 * (database/schema.sql) refuses the flag change on any of them and even a
 * description edit on a settlement-account row or a VOID posting.
 */
const IMPORTED_TRANSFER_LEG_SQL = `is_transfer = true
            AND shared_expense_posting_id IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM accounts a
              WHERE a.id = transactions.account_id
                AND a.shared_expense_group_id IS NOT NULL
            )`;

/**
 * Evidence that a marker-less artifact predates charge lines
 * (`20261201213205_investment_charges.sql`): the export writes the
 * `investment_transaction_charges` table from that release on, so an artifact
 * without the key was written before the table existed. With the key present,
 * empty or not, the file is not known to be old.
 */
function lacksInvestmentCharges(data: BackupData): boolean {
  return !Array.isArray(backupTables(data).investment_transaction_charges);
}

/**
 * The same evidence for a scheduled trade's template lines
 * (`20261202105349_scheduled_investment_charges.sql`): the export writes the
 * `scheduled_investment_charges` table from that release on.
 */
function lacksScheduledInvestmentCharges(data: BackupData): boolean {
  return !Array.isArray(backupTables(data).scheduled_investment_charges);
}

/**
 * Evidence that an artifact was written before the commit check of
 * INV-CHARGE-001 was installed (`20261208033446_investment_commission_check
 * _triggers.sql`): a row of an action that takes charge lines whose
 * commission its lines do not come to (a negative one with none aside), or a
 * line on a row of any other action. The check refuses neither from then on,
 * so a database that holds one never ran the migration, whatever its marker.
 * Read from the file's own rows, at the columns' eight places.
 */
function holdsUnsettledCharges(data: BackupData): boolean {
  const tables = backupTables(data);
  const rows = tables.investment_transactions;
  const lines = tables.investment_transaction_charges;
  if (!Array.isArray(rows) || !Array.isArray(lines)) return false;
  const units = (value: unknown): bigint =>
    BigInt(moneyUnits(Number(value) || 0, MONEY_SCALE));
  const sums = new Map<string, { sum: bigint; count: number }>();
  for (const line of lines as Record<string, unknown>[]) {
    const id = String(line.investment_transaction_id);
    const held = sums.get(id) ?? { sum: 0n, count: 0 };
    sums.set(id, { sum: held.sum + units(line.amount), count: held.count + 1 });
  }
  return (rows as Record<string, unknown>[]).some((row) => {
    const held = sums.get(String(row.id)) ?? { sum: 0n, count: 0 };
    if (!actionTakesChargeLines(String(row.action))) return held.count > 0;
    const commission = units(row.commission);
    if (commission < 0n && held.count === 0) return false;
    return commission !== held.sum;
  });
}

/**
 * Evidence that a marker-less artifact predates a migration authored after the
 * export began writing `producedBy` (export-produced-by.ts, first released in
 * 1.20.0): every export since writes the member, `null` when it cannot read
 * the ledger, so a file without the key at all was written by 1.19.x or
 * earlier. A member that is present but unusable is no evidence either way.
 */
function lacksProducedByMember(data: BackupData): boolean {
  return !Object.prototype.hasOwnProperty.call(data, "producedBy");
}

/**
 * Evidence that an artifact predates a category's tax form lines table
 * (`20261213151046_category_tax_lines.sql`): the export writes
 * `category_tax_lines` from that release on, so a file without the key was
 * written before it, and its categories carry their one link in their own
 * `tax_form_*` columns.
 */
function lacksCategoryTaxLines(data: BackupData): boolean {
  return !Array.isArray(backupTables(data).category_tax_lines);
}

export const LEGACY_NORMALIZATIONS: readonly LegacyNormalization[] = [
  {
    // `skip_price_updates` became the user's own "disable price updates" switch:
    // refresh honours the flag alone, where a provider override or an MSN
    // instrument id used to override it. The WHERE mirrors the migration's.
    migration: "20261012131846_securities_skip_price_updates_user_switch.sql",
    markerlessArtifactIsOlder: lacksHiddenTableColumns,
    apply: async (manager, userId) => {
      await manager.query(
        `UPDATE securities
            SET skip_price_updates = false
          WHERE user_id = $1
            AND skip_price_updates = true
            AND (quote_provider IS NOT NULL OR msn_instrument_id IS NOT NULL)`,
        [userId],
      );
    },
  },
  {
    // The provisional flag from the importer's note (issues #2389 and #2390,
    // design docs/specs/provisional-amounts.md section 11): an artifact
    // written before the importer set the column carries the state only in
    // the text. Keyed on the second pass, the last schema before the
    // importer wrote the column, and never on anything later: from then on a
    // reader can confirm a leg, which clears the flag and leaves the note, so
    // flagging by the text again would undo the confirmation (issue #2400).
    migration:
      "20261125150107_transactions_amount_is_provisional_backfill_repeat.sql",
    markerlessArtifactIsOlder: lacksAmountIsProvisional,
    apply: async (manager, userId) => {
      await manager.query(
        `UPDATE transactions
            SET amount_is_provisional = true
          WHERE user_id = $1
            AND amount_is_provisional = false
            AND description LIKE '%PENDING IMPORT%'
            AND ${IMPORTED_TRANSFER_LEG_SQL}`,
        [userId],
      );
    },
  },
  {
    // The note itself, cut out of every imported transfer leg that still
    // holds it verbatim, flagged or confirmed; the rest is trimmed and an
    // empty description is NULL (issue #2400). Runs after the backfill above,
    // which reads the text.
    migration: "20261126115405_transactions_strip_pending_import_note.sql",
    markerlessArtifactIsOlder: lacksAmountIsProvisional,
    apply: async (manager, userId) => {
      await manager.query(
        `UPDATE transactions
            SET description = NULLIF(btrim(replace(description, $2, '')), '')
          WHERE user_id = $1
            AND strpos(description, $2) > 0
            AND ${IMPORTED_TRANSFER_LEG_SQL}`,
        [userId, LEGACY_PENDING_IMPORT_NOTE],
      );
    },
  },
  {
    // Charge lines (`docs/specs/investment-charges.md` sections 11.2, 11.3
    // and 11.5): an artifact older than the table carries each row's
    // `commission` and no line, where a row's commission is the sum of its
    // lines (INV-CHARGE-001). The migration's own backfill, one SQL function,
    // run for the rows this restore inserted. An artifact without the table
    // was written before it existed whatever marker it carries, so the file's
    // own shape decides here and the marker only confirms it.
    migration: "20261201213205_investment_charges.sql",
    markerlessArtifactIsOlder: lacksInvestmentCharges,
    olderDespiteMarker: lacksInvestmentCharges,
    apply: async (manager, userId) => {
      await manager.query("SELECT backfill_investment_charge_lines($1::uuid)", [
        userId,
      ]);
    },
  },
  {
    // The Income category an import stored on a distribution's linked cash
    // row (`docs/specs/investment-charges.md` section 11.4): every category
    // report excludes that row by linkage, and the category postings read the
    // investment row's `income_category_id`. The migration's own move, one SQL
    // function, run for the rows this restore inserted. A file without the
    // charge lines table predates both migrations whatever its marker says.
    migration: "20261202054350_investment_income_category_from_cash_row.sql",
    markerlessArtifactIsOlder: lacksInvestmentCharges,
    olderDespiteMarker: lacksInvestmentCharges,
    apply: async (manager, userId) => {
      await manager.query(
        "SELECT move_investment_cash_row_income_categories($1::uuid)",
        [userId],
      );
    },
  },
  {
    // A scheduled trade's template charge lines (spec sections 2.4 and
    // 11.5): an artifact older than the table carries each schedule's
    // `investment_commission` and no line. The migration's own backfill, run
    // for the schedules this restore inserted; the file's shape decides, as
    // for the entry above.
    migration: "20261202105349_scheduled_investment_charges.sql",
    markerlessArtifactIsOlder: lacksScheduledInvestmentCharges,
    olderDespiteMarker: lacksScheduledInvestmentCharges,
    apply: async (manager, userId) => {
      await manager.query(
        "SELECT backfill_scheduled_investment_charge_lines($1::uuid)",
        [userId],
      );
    },
  },
  {
    // Stored icons became Lucide names (docs/future-plans/icon-library.md
    // section 3): the hand-drawn icons Lucide names differently and the
    // seeds' emoji are rewritten by the migration's own function, for the
    // categories, tags and reports this restore inserted. The migration adds
    // no column, but the file's shape still dates it: see
    // lacksProducedByMember.
    migration: "20261204145327_lucide_icon_names.sql",
    markerlessArtifactIsOlder: lacksProducedByMember,
    apply: async (manager, userId) => {
      await manager.query("SELECT rename_legacy_icon_names($1::uuid)", [
        userId,
      ]);
    },
  },
  {
    // INV-CHARGE-001's commit check (#2916): a row a pod of the release
    // before the charge lines wrote holds a commission its lines do not come
    // to, which the check installed by this migration refuses at the
    // restore's commit. The migration's own settlement, one SQL function, run
    // for the rows this restore inserted; a file whose rows already agree is
    // left as it is, so the file's rows decide and the marker only confirms.
    migration: "20261208033446_investment_commission_check_triggers.sql",
    markerlessArtifactIsOlder: holdsUnsettledCharges,
    olderDespiteMarker: holdsUnsettledCharges,
    apply: async (manager, userId) => {
      await manager.query("SELECT settle_investment_charge_lines($1::uuid)", [
        userId,
      ]);
    },
  },
  {
    // A category on several tax form lines (issue #3016): an artifact older
    // than the link table carries each category's one link in its own
    // columns, which nothing reads any more. The migration's own copy, for
    // the categories this restore inserted; the file's shape decides.
    migration: "20261213151046_category_tax_lines.sql",
    markerlessArtifactIsOlder: lacksCategoryTaxLines,
    olderDespiteMarker: lacksCategoryTaxLines,
    apply: async (manager, userId) => {
      await manager.query(
        `INSERT INTO category_tax_lines
                (user_id, category_id, tax_form_id, tax_form_line_id,
                 tax_form_copy, position)
         SELECT c.user_id, c.id, c.tax_form_id, c.tax_form_line_id,
                c.tax_form_copy, 0
           FROM categories c
          WHERE c.user_id = $1 AND c.tax_form_id IS NOT NULL
         ON CONFLICT DO NOTHING`,
        [userId],
      );
    },
  },
];

/**
 * Whether the artifact predates `entry.migration`: by the entry's own evidence
 * in the file when it has a rule for that, else by its marker when it has a
 * usable one (strictly older), else by the entry's rule for a marker-less file.
 */
export function artifactPredates(
  entry: LegacyNormalization,
  data: BackupData,
): boolean {
  if (entry.olderDespiteMarker?.(data)) return true;
  const marker = parseProducedBySchemaMigration(data.producedBy);
  if (marker !== null) {
    return compareMigrationFilenames(marker, entry.migration) < 0;
  }
  return entry.markerlessArtifactIsOlder(data);
}

/** The normalizations this artifact's rows need, in registry order. */
export function legacyNormalizationsFor(
  data: BackupData,
  registry: readonly LegacyNormalization[] = LEGACY_NORMALIZATIONS,
): LegacyNormalization[] {
  return registry.filter((entry) => artifactPredates(entry, data));
}

/** Run them on the restored rows, one statement after another. */
export async function applyLegacyNormalizations(
  manager: EntityManager,
  userId: string,
  data: BackupData,
): Promise<void> {
  for (const entry of legacyNormalizationsFor(data)) {
    await entry.apply(manager, userId);
  }
}
