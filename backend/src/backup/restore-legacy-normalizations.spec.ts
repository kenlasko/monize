import { EntityManager } from "typeorm";
import { BackupData } from "./backup-format";
import {
  applyLegacyNormalizations,
  artifactPredates,
  LEGACY_NORMALIZATIONS,
  LEGACY_PENDING_IMPORT_NOTE,
  LegacyNormalization,
  legacyNormalizationsFor,
} from "./restore-legacy-normalizations";

const SKIP_PRICE_MIGRATION =
  "20261012131846_securities_skip_price_updates_user_switch.sql";
const BACKFILL_MIGRATION =
  "20261125150107_transactions_amount_is_provisional_backfill_repeat.sql";
const STRIP_MIGRATION =
  "20261126115405_transactions_strip_pending_import_note.sql";
const CHARGES_MIGRATION = "20261201213205_investment_charges.sql";
const CASH_ROW_MIGRATION =
  "20261202054350_investment_income_category_from_cash_row.sql";
const SCHEDULED_CHARGES_MIGRATION =
  "20261202105349_scheduled_investment_charges.sql";
const ICONS_MIGRATION = "20261204145327_lucide_icon_names.sql";
const COMMISSION_CHECK_MIGRATION =
  "20261208033446_investment_commission_check_triggers.sql";
const TAX_LINES_MIGRATION = "20261213151046_category_tax_lines.sql";
const entry = LEGACY_NORMALIZATIONS.find(
  (e) => e.migration === SKIP_PRICE_MIGRATION,
)!;

/**
 * An artifact with only the members the decision reads. It carries the charge
 * lines and category tax lines tables, as every artifact written since those
 * tables exist does, so a marker-less one is not older than them unless a
 * case says so.
 */
const artifact = (members: Record<string, unknown>): BackupData =>
  ({
    version: 1,
    exportedAt: "2026-10-22T00:00:00.000Z",
    investment_transaction_charges: [],
    scheduled_investment_charges: [],
    category_tax_lines: [],
    ...members,
  }) as never;

const preferences = (row: Record<string, unknown>) => [
  { user_id: "u", default_currency: "USD", ...row },
];

describe("restore legacy normalizations", () => {
  it("registers the skip_price_updates meaning change", () => {
    expect(entry).toBeDefined();
  });

  describe("an artifact with a producedBy marker", () => {
    it.each([
      ["an older migration", "20261012131845_before.sql", true],
      [
        "a historical sequential migration",
        "191_payee_lookup_ai_enabled.sql",
        true,
      ],
      ["the migration itself", SKIP_PRICE_MIGRATION, false],
      [
        "a later migration",
        "20261012133629_user_preferences_hidden_table_columns.sql",
        false,
      ],
    ])("%s: predates = %s", (_label, schemaMigration, predates) => {
      // Preferences without the evidence column must not matter when a marker
      // is present: the marker is the better evidence.
      const data = artifact({
        producedBy: { schemaMigration },
        user_preferences: preferences({}),
      });
      expect(artifactPredates(entry, data)).toBe(predates);
    });

    it("orders by the numeric prefix, not as a string", () => {
      // "191_" sorts before "2026..." as a string and numerically; "99999_" style
      // names are refused. A marker below the ceiling of the legacy scheme is old.
      expect(
        artifactPredates(
          entry,
          artifact({ producedBy: { schemaMigration: "068_x.sql" } }),
        ),
      ).toBe(true);
    });

    it.each([
      ["null", { schemaMigration: null }],
      ["a number", { schemaMigration: 20261012131846 }],
      ["an unparseable name", { schemaMigration: "not-a-migration.sql" }],
      ["a name with a path", { schemaMigration: "../20261012131845_x.sql" }],
      ["a string, not an object", "20261012131845_x.sql"],
    ])(
      "treats %s as no marker and falls back to the evidence",
      (_l, producedBy) => {
        const withoutKey = artifact({
          producedBy,
          user_preferences: preferences({}),
        });
        const withKey = artifact({
          producedBy,
          user_preferences: preferences({ hidden_table_columns: null }),
        });
        expect(artifactPredates(entry, withoutKey)).toBe(true);
        expect(artifactPredates(entry, withKey)).toBe(false);
      },
    );
  });

  describe("an artifact without a marker", () => {
    it("is older when its preference rows carry no hidden_table_columns key", () => {
      expect(
        artifactPredates(
          entry,
          artifact({ user_preferences: preferences({}) }),
        ),
      ).toBe(true);
    });

    it("is not older when the key is present, even as null", () => {
      for (const value of [null, [], ["payee"]]) {
        expect(
          artifactPredates(
            entry,
            artifact({
              user_preferences: preferences({ hidden_table_columns: value }),
            }),
          ),
        ).toBe(false);
      }
    });

    it("is not older without positive evidence: no preference rows", () => {
      expect(artifactPredates(entry, artifact({}))).toBe(false);
      expect(artifactPredates(entry, artifact({ user_preferences: [] }))).toBe(
        false,
      );
      expect(
        artifactPredates(entry, artifact({ user_preferences: "nope" })),
      ).toBe(false);
    });

    it("needs every preference row to lack the key", () => {
      const data = artifact({
        user_preferences: [{ user_id: "u" }, { hidden_table_columns: null }],
      });
      expect(artifactPredates(entry, data)).toBe(false);
    });
  });

  describe("applying", () => {
    const managerDouble = () => {
      const query = jest.fn().mockResolvedValue([]);
      return { manager: { query } as unknown as EntityManager, query };
    };

    it("runs the backfill scoped to the user, mirroring the migration's predicate", async () => {
      const { manager, query } = managerDouble();
      await applyLegacyNormalizations(
        manager,
        "user-1",
        artifact({ user_preferences: preferences({}) }),
      );
      // This marker-less file also predates the producedBy member, so the
      // icon rename runs after it.
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[1]).toEqual([
        "SELECT rename_legacy_icon_names($1::uuid)",
        ["user-1"],
      ]);
      const [sql, params] = query.mock.calls[0];
      expect(params).toEqual(["user-1"]);
      expect(String(sql).replace(/\s+/g, " ")).toBe(
        "UPDATE securities SET skip_price_updates = false WHERE user_id = $1 " +
          "AND skip_price_updates = true " +
          "AND (quote_provider IS NOT NULL OR msn_instrument_id IS NOT NULL)",
      );
    });

    it("runs nothing for an artifact that is not older", async () => {
      const { manager, query } = managerDouble();
      await applyLegacyNormalizations(
        manager,
        "user-1",
        artifact({
          producedBy: { schemaMigration: TAX_LINES_MIGRATION },
        }),
      );
      expect(query).not.toHaveBeenCalled();
    });

    it("selects entries from a supplied registry in order", () => {
      const other = { ...entry, migration: "20270101000000_later.sql" };
      const data = artifact({
        producedBy: { schemaMigration: SKIP_PRICE_MIGRATION },
      });
      expect(legacyNormalizationsFor(data, [entry, other])).toEqual([other]);
    });
  });

  describe("the retired PENDING IMPORT note (issue #2400)", () => {
    const migrationsRun = (data: BackupData) =>
      legacyNormalizationsFor(data)
        .map((e) => e.migration)
        // The entries outside this sequence: the older price switch, and the
        // icon rename, the commission settlement and the category tax lines,
        // which every artifact before them also gets.
        .filter(
          (m) =>
            m !== SKIP_PRICE_MIGRATION &&
            m !== ICONS_MIGRATION &&
            m !== COMMISSION_CHECK_MIGRATION &&
            m !== TAX_LINES_MIGRATION,
        );

    const managerDouble = () => {
      const query = jest.fn().mockResolvedValue([]);
      return { manager: { query } as unknown as EntityManager, query };
    };

    const sqlOf = (call: unknown[]) => String(call[0]).replace(/\s+/g, " ");

    it("registers the backfill ahead of the strip, which reads no text the backfill needs", () => {
      const order = LEGACY_NORMALIZATIONS.map((e) => e.migration);
      expect(order.indexOf(BACKFILL_MIGRATION)).toBeGreaterThan(-1);
      expect(order.indexOf(STRIP_MIGRATION)).toBeGreaterThan(
        order.indexOf(BACKFILL_MIGRATION),
      );
    });

    it("holds the note exactly as the importer wrote it, emoji included", () => {
      expect([...LEGACY_PENDING_IMPORT_NOTE.slice(0, 2)]).toEqual([
        "\u26a0",
        "\ufe0f",
      ]);
      expect(LEGACY_PENDING_IMPORT_NOTE.slice(2)).toBe(
        " PENDING IMPORT: Amount may need adjustment when importing the other account.",
      );
    });

    it.each([
      [
        "before the column",
        "20261125132235_x.sql",
        [
          BACKFILL_MIGRATION,
          STRIP_MIGRATION,
          CHARGES_MIGRATION,
          CASH_ROW_MIGRATION,
          SCHEDULED_CHARGES_MIGRATION,
        ],
      ],
      [
        "with the column, before the importer wrote it",
        "20261125132236_transactions_amount_is_provisional.sql",
        [
          BACKFILL_MIGRATION,
          STRIP_MIGRATION,
          CHARGES_MIGRATION,
          CASH_ROW_MIGRATION,
          SCHEDULED_CHARGES_MIGRATION,
        ],
      ],
      // A reader could confirm a leg from here on, which clears the flag and
      // keeps the note: flagging by the text would undo the confirmation.
      [
        "after the importer wrote it",
        BACKFILL_MIGRATION,
        [
          STRIP_MIGRATION,
          CHARGES_MIGRATION,
          CASH_ROW_MIGRATION,
          SCHEDULED_CHARGES_MIGRATION,
        ],
      ],
      // Still older than charge lines, which every such artifact is.
      [
        "after the strip",
        STRIP_MIGRATION,
        [CHARGES_MIGRATION, CASH_ROW_MIGRATION, SCHEDULED_CHARGES_MIGRATION],
      ],
      [
        "with charge lines",
        CHARGES_MIGRATION,
        [CASH_ROW_MIGRATION, SCHEDULED_CHARGES_MIGRATION],
      ],
      [
        "after the cash row move",
        CASH_ROW_MIGRATION,
        [SCHEDULED_CHARGES_MIGRATION],
      ],
      ["with template charge lines", SCHEDULED_CHARGES_MIGRATION, []],
    ])(
      "an artifact produced %s runs %j",
      (_label, schemaMigration, expected) => {
        expect(
          migrationsRun(artifact({ producedBy: { schemaMigration } })),
        ).toEqual(expected);
      },
    );

    it("treats a marker-less artifact as older only when its transactions lack the column", () => {
      const without = artifact({
        transactions: [{ id: "t1", description: "x" }],
      });
      const withKey = artifact({
        transactions: [{ id: "t1", amount_is_provisional: false }],
      });
      const mixed = artifact({
        transactions: [{ id: "t1" }, { id: "t2", amount_is_provisional: true }],
      });
      expect(migrationsRun(without)).toEqual([
        BACKFILL_MIGRATION,
        STRIP_MIGRATION,
      ]);
      expect(migrationsRun(withKey)).toEqual([]);
      expect(migrationsRun(mixed)).toEqual([]);
      // No transaction rows: no evidence either way.
      expect(migrationsRun(artifact({}))).toEqual([]);
      expect(migrationsRun(artifact({ transactions: [] }))).toEqual([]);
      expect(migrationsRun(artifact({ transactions: "nope" }))).toEqual([]);
    });

    it("flags, then strips, the restoring user's imported transfer legs", async () => {
      const { manager, query } = managerDouble();
      await applyLegacyNormalizations(
        manager,
        "user-1",
        artifact({ producedBy: { schemaMigration: "20261125132235_x.sql" } }),
      );
      // Newer than the skip_price_updates migration, so only these two run,
      // and the charge-line backfill, the cash row move, the template
      // charge-line backfill, the icon rename, the commission settlement and
      // the category tax lines every artifact this old also needs.
      expect(query.mock.calls).toHaveLength(8);
      const calls = query.mock.calls.slice(0, 2);
      const [backfill, strip] = calls;

      expect(backfill[1]).toEqual(["user-1"]);
      expect(sqlOf(backfill)).toContain(
        "SET amount_is_provisional = true WHERE user_id = $1 " +
          "AND amount_is_provisional = false " +
          "AND description LIKE '%PENDING IMPORT%' AND is_transfer = true " +
          "AND shared_expense_posting_id IS NULL",
      );

      expect(strip[1]).toEqual(["user-1", LEGACY_PENDING_IMPORT_NOTE]);
      expect(sqlOf(strip)).toContain(
        "SET description = NULLIF(btrim(replace(description, $2, '')), '') " +
          "WHERE user_id = $1 AND strpos(description, $2) > 0 " +
          "AND is_transfer = true AND shared_expense_posting_id IS NULL",
      );
      // The strip leaves every flag as it stands, a confirmed leg's included.
      expect(sqlOf(strip)).not.toContain("amount_is_provisional");
      for (const call of calls) {
        expect(sqlOf(call)).toContain("a.shared_expense_group_id IS NOT NULL");
      }
    });
  });

  describe("charge lines (docs/specs/investment-charges.md 11.2, 11.3 and 11.5)", () => {
    const charges = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === CHARGES_MIGRATION,
    )!;

    it("is registered after the entries whose rows it reads", () => {
      // The cash row move and the schedules' template backfill follow it;
      // the icon rename, which reads none of their rows, and the commission
      // settlement, which reads what the backfill wrote, come last.
      expect(LEGACY_NORMALIZATIONS.slice(-6, -3)).toEqual([
        charges,
        LEGACY_NORMALIZATIONS.find((e) => e.migration === CASH_ROW_MIGRATION),
        LEGACY_NORMALIZATIONS.find(
          (e) => e.migration === SCHEDULED_CHARGES_MIGRATION,
        ),
      ]);
    });

    it("treats a marker-less artifact as older only when it has no charge lines table", () => {
      const { investment_transaction_charges: _lines, ...older } = artifact(
        {},
      ) as unknown as Record<string, unknown>;
      expect(artifactPredates(charges, older as never)).toBe(true);
      // The table is there, empty or not: written since charge lines exist.
      expect(artifactPredates(charges, artifact({}))).toBe(false);
      expect(
        artifactPredates(
          charges,
          artifact({ investment_transaction_charges: [{ id: "c1" }] }),
        ),
      ).toBe(false);
    });

    it("goes by an older marker, and by the missing table whatever a newer marker says", () => {
      expect(
        artifactPredates(
          charges,
          artifact({ producedBy: { schemaMigration: STRIP_MIGRATION } }),
        ),
      ).toBe(true);
      // A marker at the migration with the table in the file: not older.
      expect(
        artifactPredates(
          charges,
          artifact({ producedBy: { schemaMigration: CHARGES_MIGRATION } }),
        ),
      ).toBe(false);
      // Migrations apply in authoring order, not merge order: a database can
      // carry a marker that sorts after this migration and never have run it.
      // The file has no charge lines table, so its rows have no lines.
      const { investment_transaction_charges: _lines, ...withoutTable } =
        artifact({
          producedBy: {
            schemaMigration: "20991231235959_some_later_migration.sql",
          },
        }) as unknown as Record<string, unknown>;
      expect(artifactPredates(charges, withoutTable as never)).toBe(true);
    });

    it("leaves the marker in charge for an entry with no evidence rule of its own", () => {
      const plain = LEGACY_NORMALIZATIONS.find(
        (e) => e.olderDespiteMarker === undefined,
      )!;
      expect(
        artifactPredates(
          plain,
          artifact({
            producedBy: {
              schemaMigration: "20991231235959_some_later_migration.sql",
            },
          }),
        ),
      ).toBe(false);
    });

    it("runs the migration's own backfill for the restoring user alone", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await charges.apply({ query } as unknown as EntityManager, "user-1");
      expect(query.mock.calls).toEqual([
        ["SELECT backfill_investment_charge_lines($1::uuid)", ["user-1"]],
      ]);
    });
  });

  describe("an income category on a distribution's cash row (docs/specs/investment-charges.md 11.4)", () => {
    const move = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === CASH_ROW_MIGRATION,
    )!;

    it("is registered after the charge lines backfill", () => {
      const order = LEGACY_NORMALIZATIONS.map((e) => e.migration);
      expect(order.indexOf(CASH_ROW_MIGRATION)).toBeGreaterThan(
        order.indexOf(CHARGES_MIGRATION),
      );
    });

    it("goes by the marker, and by the missing charge lines table", () => {
      expect(
        artifactPredates(
          move,
          artifact({ producedBy: { schemaMigration: CHARGES_MIGRATION } }),
        ),
      ).toBe(true);
      expect(
        artifactPredates(
          move,
          artifact({ producedBy: { schemaMigration: CASH_ROW_MIGRATION } }),
        ),
      ).toBe(false);
      expect(artifactPredates(move, artifact({}))).toBe(false);
      const { investment_transaction_charges: _lines, ...older } = artifact(
        {},
      ) as unknown as Record<string, unknown>;
      expect(artifactPredates(move, older as never)).toBe(true);
    });

    it("runs the migration's own move for the restoring user alone", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await move.apply({ query } as unknown as EntityManager, "user-1");
      expect(query.mock.calls).toEqual([
        [
          "SELECT move_investment_cash_row_income_categories($1::uuid)",
          ["user-1"],
        ],
      ]);
    });
  });

  describe("template charge lines (docs/specs/investment-charges.md 2.4 and 11.5)", () => {
    const scheduled = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === SCHEDULED_CHARGES_MIGRATION,
    )!;

    it("is registered after the cash row move, followed by the icon rename and the commission settlement", () => {
      expect(LEGACY_NORMALIZATIONS.slice(-4, -1)).toEqual([
        scheduled,
        LEGACY_NORMALIZATIONS.find((e) => e.migration === ICONS_MIGRATION),
        LEGACY_NORMALIZATIONS.find(
          (e) => e.migration === COMMISSION_CHECK_MIGRATION,
        ),
      ]);
    });

    it("treats an artifact as older only when it has no template lines table", () => {
      const { scheduled_investment_charges: _lines, ...older } = artifact({
        producedBy: {
          schemaMigration: "20991231235959_some_later_migration.sql",
        },
      }) as unknown as Record<string, unknown>;
      expect(artifactPredates(scheduled, older as never)).toBe(true);
      expect(artifactPredates(scheduled, artifact({}))).toBe(false);
      expect(
        artifactPredates(
          scheduled,
          artifact({ producedBy: { schemaMigration: CASH_ROW_MIGRATION } }),
        ),
      ).toBe(true);
    });

    it("runs the migration's own backfill for the restoring user alone", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await scheduled.apply({ query } as unknown as EntityManager, "user-1");
      expect(query.mock.calls).toEqual([
        [
          "SELECT backfill_scheduled_investment_charge_lines($1::uuid)",
          ["user-1"],
        ],
      ]);
    });
  });

  describe("Lucide icon names (docs/future-plans/icon-library.md section 3)", () => {
    const icons = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === ICONS_MIGRATION,
    )!;

    it("renames an artifact whose marker predates the migration", () => {
      const older = artifact({
        producedBy: { schemaMigration: "20261204145326_before.sql" },
      });
      const current = artifact({
        producedBy: { schemaMigration: ICONS_MIGRATION },
      });
      expect(legacyNormalizationsFor(older)).toContain(icons);
      expect(legacyNormalizationsFor(current)).not.toContain(icons);
    });

    it("dates a marker-less artifact by whether it carries the producedBy member at all", () => {
      // Written before the export wrote the member (1.19.x or earlier).
      expect(icons.markerlessArtifactIsOlder(artifact({}))).toBe(true);
      expect(legacyNormalizationsFor(artifact({}))).toContain(icons);
      // Written since, by a database whose ledger could not be read.
      const unreadable = artifact({ producedBy: { schemaMigration: null } });
      expect(icons.markerlessArtifactIsOlder(unreadable)).toBe(false);
      expect(legacyNormalizationsFor(unreadable)).not.toContain(icons);
    });

    it("runs the migration's own function for the restoring user", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await icons.apply({ query } as unknown as EntityManager, "user-1");
      expect(query.mock.calls).toEqual([
        ["SELECT rename_legacy_icon_names($1::uuid)", ["user-1"]],
      ]);
    });
  });

  it("keeps the registered migration names real", () => {
    // A rename of the migration file must not silently disarm the entry.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs") as typeof import("fs");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path") as typeof import("path");
    const dir = path.resolve(__dirname, "../../../database/migrations");
    for (const { migration } of LEGACY_NORMALIZATIONS) {
      expect(fs.existsSync(path.join(dir, migration))).toBe(true);
    }
  });

  describe("the commission check (INV-CHARGE-001, #2916)", () => {
    const settle = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === COMMISSION_CHECK_MIGRATION,
    ) as LegacyNormalization;
    const charges = (
      rows: Record<string, unknown>[],
      lines: Record<string, unknown>[],
    ) =>
      artifact({
        producedBy: { schemaMigration: COMMISSION_CHECK_MIGRATION },
        investment_transactions: rows,
        investment_transaction_charges: lines,
      });

    it("goes by the file's rows: one whose lines do not come to its commission dates it, whatever the marker", () => {
      const settled = charges(
        [
          { id: "buy", action: "BUY", commission: "20.30000000" },
          { id: "rebate", action: "SELL", commission: "-3.00000000" },
          { id: "split", action: "SPLIT", commission: "1.50000000" },
        ],
        [
          { investment_transaction_id: "buy", amount: "4.95000000" },
          { investment_transaction_id: "buy", amount: "0.35000000" },
          { investment_transaction_id: "buy", amount: "15.00000000" },
        ],
      );
      expect(artifactPredates(settle, settled)).toBe(false);
      expect(
        artifactPredates(
          settle,
          charges([{ id: "buy", action: "BUY", commission: "9.99" }], []),
        ),
      ).toBe(true);
      expect(
        artifactPredates(
          settle,
          charges(
            [{ id: "split", action: "SPLIT", commission: "1.5" }],
            [{ investment_transaction_id: "split", amount: "1.5" }],
          ),
        ),
      ).toBe(true);
      // No charge lines table: the earlier backfill's evidence, not this one.
      const { investment_transaction_charges: _lines, ...older } = artifact({
        producedBy: { schemaMigration: COMMISSION_CHECK_MIGRATION },
        investment_transactions: [{ id: "b", action: "BUY", commission: 1 }],
      }) as unknown as Record<string, unknown>;
      expect(artifactPredates(settle, older as never)).toBe(false);
    });

    it("runs the migration's own settlement for the restoring user alone", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await settle.apply({ query } as unknown as EntityManager, "user-1");
      expect(query.mock.calls).toEqual([
        ["SELECT settle_investment_charge_lines($1::uuid)", ["user-1"]],
      ]);
    });
  });

  describe("category tax lines (#3016)", () => {
    const taxLines = LEGACY_NORMALIZATIONS.find(
      (e) => e.migration === TAX_LINES_MIGRATION,
    )!;

    it("is registered last", () => {
      expect(LEGACY_NORMALIZATIONS[LEGACY_NORMALIZATIONS.length - 1]).toBe(
        taxLines,
      );
    });

    it("treats an artifact as older exactly when it has no category_tax_lines table", () => {
      const { category_tax_lines: _links, ...older } = artifact({
        producedBy: {
          schemaMigration: "20991231235959_some_later_migration.sql",
        },
      }) as unknown as Record<string, unknown>;
      expect(artifactPredates(taxLines, older as never)).toBe(true);
      expect(artifactPredates(taxLines, artifact({}))).toBe(false);
      expect(
        artifactPredates(
          taxLines,
          artifact({ category_tax_lines: [{ id: "l1" }] }),
        ),
      ).toBe(false);
    });

    it("copies each restored category's one link for the restoring user alone", async () => {
      const query = jest.fn().mockResolvedValue([]);
      await taxLines.apply({ query } as unknown as EntityManager, "user-1");
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0];
      expect(params).toEqual(["user-1"]);
      const text = String(sql).replace(/\s+/g, " ");
      expect(text).toContain("INSERT INTO category_tax_lines");
      expect(text).toContain(
        "WHERE c.user_id = $1 AND c.tax_form_id IS NOT NULL",
      );
      expect(text).toContain("ON CONFLICT DO NOTHING");
    });
  });
});
