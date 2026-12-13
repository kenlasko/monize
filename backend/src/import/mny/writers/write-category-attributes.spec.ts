import { EntityManager, QueryFailedError } from "typeorm";
import {
  MappedCategoryAttributeSet,
  MappedCategoryAttributes,
  MappedTaxForm,
  MappedTaxLine,
} from "../map/map-category-attributes";
import { writeCategoryAttributes } from "./write-category-attributes";

/**
 * The writer fills only what a category leaves blank, and finds or creates
 * the groups, forms and lines a category takes. The database here is an
 * in-memory double that answers the writer's statements as PostgreSQL would,
 * so the cases read as rows before and after.
 */

const USER = "user-1";

/**
 * A category row. `tax_form_id`, `tax_form_line_id` and `tax_form_copy` read
 * as the category's first row of `category_tax_lines` (null for none), so a
 * case reads as before and after; `FakeDb.links` holds them all.
 */
interface CategoryRow {
  id: string;
  name: string;
  category_type: "income" | "expense" | "transfer";
  category_group_id: string | null;
  budget_mark: string | null;
  abbreviation: string | null;
  description: string | null;
  tax_include: boolean;
  tax_treatment: string | null;
  tax_form_id: string | null;
  tax_form_line_id: string | null;
  tax_form_copy: string | null;
}

interface FakeDb {
  categories: CategoryRow[];
  groups: { id: string; name: string }[];
  forms: {
    id: string;
    name: string;
    jurisdiction: string | null;
    external_ref: string | null;
  }[];
  lines: {
    id: string;
    tax_form_id: string;
    line_number: string | null;
    name: string;
    external_ref: string | null;
  }[];
  /** Names whose next insert loses to a concurrent one, which is added instead. */
  racedNames: Set<string>;
  /**
   * Abbreviations a concurrent edit committed on another category after the
   * holders were read: lower-cased abbreviation -> that category's name.
   */
  committedAbbreviations: Map<string, string>;
  /** The savepoint statements, in order. */
  savepoints: string[];
  /** Every row of `category_tax_lines` the writer inserted, in order. */
  links: {
    category_id: string;
    tax_form_id: string;
    tax_form_line_id: string | null;
    tax_form_copy: string | null;
  }[];
}

function categoryRow(overrides: Partial<CategoryRow> = {}): CategoryRow {
  return {
    id: "cat-1",
    name: "Parking",
    category_type: "expense",
    category_group_id: null,
    budget_mark: null,
    abbreviation: null,
    description: null,
    tax_include: false,
    tax_treatment: null,
    tax_form_id: null,
    tax_form_line_id: null,
    tax_form_copy: null,
    ...overrides,
  };
}

function fakeDb(overrides: Partial<FakeDb> = {}): FakeDb {
  return {
    categories: [],
    groups: [],
    forms: [],
    lines: [],
    racedNames: new Set(),
    committedAbbreviations: new Map(),
    savepoints: [],
    links: [],
    ...overrides,
  };
}

const COLUMN_BY_PROPERTY: Record<string, keyof CategoryRow> = {
  categoryGroupId: "category_group_id",
  budgetMark: "budget_mark",
  abbreviation: "abbreviation",
  description: "description",
  taxInclude: "tax_include",
  taxTreatment: "tax_treatment",
};

function managerFor(db: FakeDb): {
  manager: EntityManager;
  update: jest.Mock;
} {
  let nextId = 1;
  const newId = (prefix: string) => `${prefix}-new-${nextId++}`;
  const lower = (text: string | null) => (text ?? "").toLowerCase();

  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    const text = sql.replace(/\s+/g, " ").trim();
    if (/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) /.test(text)) {
      db.savepoints.push(text);
      return [];
    }
    // The holder lookup after a refused write: payees first (none hold a
    // code here), then categories.
    if (text.startsWith("SELECT p.name, a AS abbreviation FROM payees")) {
      return [];
    }
    if (text.startsWith("SELECT name, abbreviation FROM categories")) {
      const code = (params[1] as string[])[0];
      const name = db.committedAbbreviations.get(lower(code));
      return name ? [{ name, abbreviation: code }] : [];
    }
    if (text.startsWith("SELECT c.id, c.name, c.category_type")) {
      const ids = params[1] as string[];
      return db.categories
        .filter((row) => ids.includes(row.id))
        .map((row) => ({ ...row, has_tax_lines: row.tax_form_id !== null }));
    }
    // replaceCategoryTaxLines: the lock, the delete, the insert.
    if (text.startsWith("SELECT id FROM categories")) {
      const ids = params[1] as string[];
      return db.categories
        .filter((row) => ids.includes(row.id))
        .map((row) => ({ id: row.id }));
    }
    // The superseded columns' mirror of the first link: the same view.
    if (text.includes("SET tax_form_id = v.tax_form_id")) {
      const [, ids, forms, lines, copies] = params as [
        string,
        string[],
        (string | null)[],
        (string | null)[],
        (string | null)[],
      ];
      for (const [index, id] of ids.entries()) {
        const row = db.categories.find((c) => c.id === id);
        if (!row) continue;
        row.tax_form_id = forms[index];
        row.tax_form_line_id = lines[index];
        row.tax_form_copy = copies[index];
      }
      return [[], ids.length];
    }
    if (text.startsWith("DELETE FROM category_tax_lines")) {
      const ids = params[1] as string[];
      db.links = db.links.filter((link) => !ids.includes(link.category_id));
      for (const row of db.categories) {
        if (!ids.includes(row.id)) continue;
        row.tax_form_id = null;
        row.tax_form_line_id = null;
        row.tax_form_copy = null;
      }
      return [];
    }
    if (text.startsWith("INSERT INTO category_tax_lines")) {
      const [userId, categoryIds, formIds, lineIds, copies] = params as [
        string,
        string[],
        string[],
        (string | null)[],
        (string | null)[],
      ];
      expect(userId).toBe(USER);
      for (const [index, categoryId] of categoryIds.entries()) {
        db.links.push({
          category_id: categoryId,
          tax_form_id: formIds[index],
          tax_form_line_id: lineIds[index],
          tax_form_copy: copies[index],
        });
        const row = db.categories.find((c) => c.id === categoryId);
        if (row && row.tax_form_id === null) {
          row.tax_form_id = formIds[index];
          row.tax_form_line_id = lineIds[index];
          row.tax_form_copy = copies[index];
        }
      }
      return [];
    }
    if (text.startsWith("SELECT id, name, abbreviation FROM categories")) {
      return db.categories.filter((row) => row.abbreviation !== null);
    }
    if (text.startsWith("SELECT id, name FROM category_groups")) {
      return db.groups;
    }
    if (text.startsWith("SELECT id FROM category_groups")) {
      return db.groups.filter(
        (row) => lower(row.name) === lower(params[1] as string),
      );
    }
    if (text.startsWith("INSERT INTO category_groups")) {
      const name = params[1] as string;
      if (db.racedNames.delete(name)) {
        db.groups.push({ id: "group-raced", name });
        return [];
      }
      const id = newId("group");
      db.groups.push({ id, name });
      return [{ id }];
    }
    if (text.startsWith("SELECT id, name FROM tax_forms")) {
      return db.forms;
    }
    if (text.startsWith("SELECT id FROM tax_forms")) {
      return db.forms.filter(
        (row) => lower(row.name) === lower(params[1] as string),
      );
    }
    if (text.startsWith("INSERT INTO tax_forms")) {
      const [, name, jurisdiction, externalRef] = params as [
        string,
        string,
        string | null,
        string | null,
      ];
      const id = newId("form");
      db.forms.push({ id, name, jurisdiction, external_ref: externalRef });
      return [{ id }];
    }
    if (
      text.startsWith(
        "SELECT id, tax_form_id, line_number, name FROM tax_form_lines",
      )
    ) {
      const formIds = params[1] as string[];
      return db.lines.filter((row) => formIds.includes(row.tax_form_id));
    }
    if (text.startsWith("INSERT INTO tax_form_lines")) {
      const [, formId, lineNumber, name, externalRef] = params as [
        string,
        string,
        string | null,
        string,
        string | null,
      ];
      const id = newId("line");
      db.lines.push({
        id,
        tax_form_id: formId,
        line_number: lineNumber,
        name,
        external_ref: externalRef,
      });
      return [{ id }];
    }
    throw new Error(`Unexpected statement: ${text}`);
  });

  const update = jest.fn(
    async (
      criteria: { id: string; userId: string },
      patch: Record<string, unknown>,
    ) => {
      expect(criteria.userId).toBe(USER);
      const taken =
        typeof patch.abbreviation === "string" &&
        db.committedAbbreviations.has(lower(patch.abbreviation));
      if (taken) {
        throw new QueryFailedError(
          "UPDATE categories",
          [],
          Object.assign(new Error("duplicate key"), {
            code: "23505",
            constraint: "uq_categories_user_abbreviation",
          }),
        );
      }
      const row = db.categories.find((category) => category.id === criteria.id);
      if (!row) return { affected: 0 };
      for (const [property, value] of Object.entries(patch)) {
        const column = COLUMN_BY_PROPERTY[property];
        if (!column) throw new Error(`Unexpected column ${property}`);
        (row as unknown as Record<string, unknown>)[column] = value;
      }
      return { affected: 1 };
    },
  );

  return {
    manager: {
      query,
      getRepository: jest.fn(() => ({ update })),
    } as unknown as EntityManager,
    update,
  };
}

const SCHEDULE_A: MappedTaxForm = {
  key: "Schedule A",
  name: "Schedule A",
  jurisdiction: "US",
  externalRef: "TXF:Schedule A",
};
const LINE_MISC: MappedTaxLine = {
  key: "TXF:272",
  formKey: "Schedule A",
  lineNumber: "16",
  name: "Example line",
  externalRef: "TXF:272",
};

function attributes(
  overrides: Partial<MappedCategoryAttributes> = {},
): MappedCategoryAttributes {
  return {
    handle: 10,
    fullName: "Automobile:Parking",
    categoryType: "expense",
    groupId: 26,
    groupName: "Automobile Expenses",
    budgetMark: "WANT",
    abbreviation: "PK",
    comment: "Downtown lot",
    taxInclude: true,
    taxLines: [{ formKey: "Schedule A", lineKey: "TXF:272", copy: "2" }],
    taxTreatment: "DEDUCTIBLE",
    ...overrides,
  };
}

function attributeSet(
  entries: MappedCategoryAttributes[],
  forms: MappedTaxForm[] = [SCHEDULE_A],
  lines: MappedTaxLine[] = [LINE_MISC],
): MappedCategoryAttributeSet {
  return {
    byHandle: new Map(entries.map((entry) => [entry.handle, entry])),
    groups: [],
    forms,
    lines,
    editions: ["US"],
    taxSources: { linked: 0, unlinked: 0, otherSourceTypes: 0 },
    warnings: [],
  };
}

const ids = (entries: [string, string][]) => new Map(entries);

describe("writeCategoryAttributes", () => {
  it("gives a new category every value, creating the group, form and line", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.groups).toEqual([
      { id: "group-new-1", name: "Automobile Expenses" },
    ]);
    expect(db.forms).toEqual([
      {
        id: "form-new-2",
        name: "Schedule A",
        jurisdiction: "US",
        external_ref: "TXF:Schedule A",
      },
    ]);
    expect(db.lines).toEqual([
      {
        id: "line-new-3",
        tax_form_id: "form-new-2",
        line_number: "16",
        name: "Example line",
        external_ref: "TXF:272",
      },
    ]);
    expect(db.categories[0]).toEqual(
      categoryRow({
        category_group_id: "group-new-1",
        budget_mark: "WANT",
        abbreviation: "PK",
        description: "Downtown lot",
        tax_include: true,
        tax_treatment: "DEDUCTIBLE",
        tax_form_id: "form-new-2",
        tax_form_line_id: "line-new-3",
        tax_form_copy: "2",
      }),
    );
    expect(written).toEqual({
      groupsCreated: 1,
      groupsReused: 0,
      taxFormsCreated: 1,
      taxFormsReused: 0,
      taxFormLinesCreated: 1,
      taxFormLinesReused: 0,
      categoriesUpdated: 1,
      taxCategoriesSet: 1,
      taxCategoriesKept: 0,
      warnings: [],
    });
  });

  it("reuses a group and form of the same name, case ignored, and a line of the same number and name", async () => {
    const db = fakeDb({
      categories: [categoryRow()],
      groups: [{ id: "group-mine", name: "automobile expenses" }],
      forms: [
        {
          id: "form-mine",
          name: "SCHEDULE A",
          jurisdiction: null,
          external_ref: null,
        },
      ],
      lines: [
        {
          id: "line-mine",
          tax_form_id: "form-mine",
          line_number: "16",
          name: "EXAMPLE LINE",
          external_ref: null,
        },
      ],
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.groups).toHaveLength(1);
    expect(db.forms).toHaveLength(1);
    expect(db.lines).toHaveLength(1);
    expect(db.categories[0]).toMatchObject({
      category_group_id: "group-mine",
      tax_form_id: "form-mine",
      tax_form_line_id: "line-mine",
    });
    expect(written).toMatchObject({
      groupsCreated: 0,
      groupsReused: 1,
      taxFormsCreated: 0,
      taxFormsReused: 1,
      taxFormLinesCreated: 0,
      taxFormLinesReused: 1,
    });
  });

  it("creates a line beside an existing one of another number on the reused form", async () => {
    const db = fakeDb({
      categories: [categoryRow()],
      forms: [
        {
          id: "form-mine",
          name: "Schedule A",
          jurisdiction: "US",
          external_ref: null,
        },
      ],
      lines: [
        {
          id: "line-other",
          tax_form_id: "form-mine",
          line_number: "17",
          name: "Example line",
          external_ref: null,
        },
      ],
    });
    const { manager } = managerFor(db);

    await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.lines.map((line) => line.line_number)).toEqual(["17", "16"]);
    expect(db.categories[0].tax_form_line_id).not.toBe("line-other");
  });

  it("never overwrites what an existing category already holds, and fills only its blanks", async () => {
    const db = fakeDb({
      categories: [
        categoryRow({
          category_group_id: "group-mine",
          budget_mark: "NEED",
          abbreviation: "MY",
          description: "My own note",
          tax_include: false,
          tax_treatment: "INFORMATIONAL",
          tax_form_id: "form-mine",
          tax_form_line_id: null,
          tax_form_copy: null,
        }),
      ],
      groups: [{ id: "group-mine", name: "Car" }],
      forms: [
        {
          id: "form-mine",
          name: "My form",
          jurisdiction: null,
          external_ref: null,
        },
      ],
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    // Only tax_include was blank (false) among the values the file carries;
    // the form is the category's, so the file's line and copy stay off it.
    expect(db.categories[0]).toEqual(
      categoryRow({
        category_group_id: "group-mine",
        budget_mark: "NEED",
        abbreviation: "MY",
        description: "My own note",
        tax_include: true,
        tax_treatment: "INFORMATIONAL",
        tax_form_id: "form-mine",
      }),
    );
    // Nothing the category did not take was created.
    expect(db.groups).toHaveLength(1);
    expect(db.forms).toHaveLength(1);
    expect(db.lines).toHaveLength(0);
    expect(written).toMatchObject({
      groupsCreated: 0,
      groupsReused: 0,
      taxFormsCreated: 0,
      taxFormLinesCreated: 0,
      categoriesUpdated: 1,
      taxCategoriesSet: 1,
      taxCategoriesKept: 0,
    });
  });

  it("counts a tax category whose own settings are complete as kept, and writes nothing", async () => {
    const db = fakeDb({
      categories: [
        categoryRow({
          category_group_id: "group-mine",
          budget_mark: "WANT",
          abbreviation: "PK",
          description: "  set  ",
          tax_include: true,
          tax_treatment: "DEDUCTIBLE",
          tax_form_id: "form-mine",
        }),
      ],
    });
    const { manager, update } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(update).not.toHaveBeenCalled();
    expect(written).toMatchObject({
      categoriesUpdated: 0,
      taxCategoriesSet: 0,
      taxCategoriesKept: 1,
    });
  });

  it("fills a blank description from the comment", async () => {
    const db = fakeDb({ categories: [categoryRow({ description: "   " })] });
    const { manager } = managerFor(db);

    await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes({ comment: "  Downtown lot " })]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0].description).toBe("Downtown lot");
  });

  it("skips an abbreviation another category already holds, case ignored, with a warning", async () => {
    const db = fakeDb({
      categories: [
        categoryRow(),
        categoryRow({ id: "cat-other", name: "Pets", abbreviation: "pk" }),
      ],
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0].abbreviation).toBeNull();
    expect(db.categories[0].budget_mark).toBe("WANT");
    expect(written.warnings).toEqual([
      {
        code: "duplicateCategoryAbbreviation",
        subject: "Automobile:Parking",
        detail: "szAls=PK, kept on existing Pets",
      },
    ]);
  });

  it("turns an abbreviation a concurrent edit committed into a warning, keeping the other fields and the rest of the import", async () => {
    const db = fakeDb({
      categories: [categoryRow(), categoryRow({ id: "cat-2", name: "Tolls" })],
      committedAbbreviations: new Map([["pk", "Pets"]]),
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([
        attributes(),
        attributes({
          handle: 11,
          fullName: "Automobile:Tolls",
          abbreviation: "TL",
        }),
      ]),
      ids([
        ["Automobile:Parking", "cat-1"],
        ["Automobile:Tolls", "cat-2"],
      ]),
    );

    expect(db.categories[0]).toMatchObject({
      abbreviation: null,
      budget_mark: "WANT",
      description: "Downtown lot",
      tax_treatment: "DEDUCTIBLE",
      tax_form_copy: "2",
    });
    expect(db.categories[1].abbreviation).toBe("TL");
    expect(written.warnings).toEqual([
      {
        code: "duplicateCategoryAbbreviation",
        subject: "Automobile:Parking",
        detail: "szAls=PK, kept on existing Pets",
      },
    ]);
    expect(written.categoriesUpdated).toBe(2);
    // Every savepoint is released, the refused one after its rollback, so
    // refusals do not stack savepoints on the import's transaction.
    expect(db.savepoints).toEqual([
      "SAVEPOINT mny_category_abbreviation",
      "ROLLBACK TO SAVEPOINT mny_category_abbreviation",
      "RELEASE SAVEPOINT mny_category_abbreviation",
      "SAVEPOINT mny_category_abbreviation",
      "RELEASE SAVEPOINT mny_category_abbreviation",
    ]);
  });

  it("rethrows any other error from the abbreviation write", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager, update } = managerFor(db);
    update.mockImplementation(async (_criteria, patch) => {
      if ("abbreviation" in patch) throw new Error("connection lost");
      return { affected: 1 };
    });

    await expect(
      writeCategoryAttributes(
        manager,
        USER,
        attributeSet([attributes()]),
        ids([["Automobile:Parking", "cat-1"]]),
      ),
    ).rejects.toThrow("connection lost");
    expect(db.savepoints).toEqual([
      "SAVEPOINT mny_category_abbreviation",
      "ROLLBACK TO SAVEPOINT mny_category_abbreviation",
      "RELEASE SAVEPOINT mny_category_abbreviation",
    ]);
  });

  it("keeps an abbreviation the category itself already holds without a warning", async () => {
    const db = fakeDb({ categories: [categoryRow({ abbreviation: "pk" })] });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0].abbreviation).toBe("pk");
    expect(written.warnings).toEqual([]);
  });

  it("checks a matched category's own type: drops a mark that does not fit, and falls back to the type's treatment", async () => {
    const db = fakeDb({
      categories: [
        categoryRow({
          id: "cat-rrsp",
          name: "RRSP",
          category_type: "transfer",
        }),
      ],
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([
        attributes({
          fullName: "RRSP",
          budgetMark: "REGULAR_INCOME",
          taxTreatment: "TAX_PAID",
          taxLines: [],
        }),
      ]),
      ids([["RRSP", "cat-rrsp"]]),
    );

    expect(db.categories[0]).toMatchObject({
      budget_mark: null,
      tax_treatment: "DEDUCTIBLE",
    });
    expect(written.warnings).toEqual([
      {
        code: "categoryMarkDropped",
        subject: "RRSP",
        detail: "mark=REGULAR_INCOME, existing type=transfer",
      },
    ]);
  });

  it("puts a form header without a line on the category, and keeps a tax line set on an unticked category (CT-4)", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager } = managerFor(db);

    await writeCategoryAttributes(
      manager,
      USER,
      attributeSet(
        [
          attributes({
            taxInclude: false,
            taxLines: [{ formKey: "Schedule A", lineKey: null, copy: null }],
          }),
        ],
        [SCHEDULE_A],
        [],
      ),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0]).toMatchObject({
      tax_include: false,
      tax_treatment: "DEDUCTIBLE",
      tax_form_line_id: null,
      tax_form_copy: null,
    });
    expect(db.categories[0].tax_form_id).toBe(db.forms[0].id);
  });

  it("puts every tax line of the file on a category with none, in order (#3016)", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager } = managerFor(db);
    const lineB: MappedTaxLine = {
      ...LINE_MISC,
      key: "TXF:273",
      lineNumber: "17",
      name: "Another line",
      externalRef: "TXF:273",
    };

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet(
        [
          attributes({
            taxLines: [
              { formKey: "Schedule A", lineKey: "TXF:273", copy: null },
              { formKey: "Schedule A", lineKey: "TXF:272", copy: "2" },
              { formKey: "Schedule A", lineKey: null, copy: null },
            ],
          }),
        ],
        [SCHEDULE_A],
        [LINE_MISC, lineB],
      ),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    const formId = db.forms[0].id;
    const lineId = (number: string) =>
      db.lines.find((line) => line.line_number === number)?.id;
    expect(db.links).toEqual([
      {
        category_id: "cat-1",
        tax_form_id: formId,
        tax_form_line_id: lineId("17"),
        tax_form_copy: null,
      },
      {
        category_id: "cat-1",
        tax_form_id: formId,
        tax_form_line_id: lineId("16"),
        tax_form_copy: "2",
      },
      {
        category_id: "cat-1",
        tax_form_id: formId,
        tax_form_line_id: null,
        tax_form_copy: null,
      },
    ]);
    expect(written).toMatchObject({
      taxFormsCreated: 1,
      taxFormLinesCreated: 2,
      taxCategoriesSet: 1,
    });
  });

  it("adds none of the file's tax lines to a category that has one", async () => {
    const db = fakeDb({
      categories: [categoryRow({ tax_form_id: "form-mine" })],
    });
    const { manager } = managerFor(db);

    await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.links).toEqual([]);
    expect(db.categories[0].tax_form_id).toBe("form-mine");
  });

  it("writes a Money category that maps onto the same Monize category once, the lowest handle first", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager } = managerFor(db);

    await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([
        attributes({ handle: 20, abbreviation: "B", budgetMark: "NEED" }),
        attributes({ handle: 10, abbreviation: "A", budgetMark: "WANT" }),
      ]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0]).toMatchObject({
      abbreviation: "A",
      budget_mark: "WANT",
    });
  });

  it("adopts a group a concurrent insert created rather than failing", async () => {
    const db = fakeDb({
      categories: [categoryRow()],
      racedNames: new Set(["Automobile Expenses"]),
    });
    const { manager } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([
        attributes({ taxLines: [], taxTreatment: null, taxInclude: false }),
      ]),
      ids([["Automobile:Parking", "cat-1"]]),
    );

    expect(db.categories[0].category_group_id).toBe("group-raced");
    expect(written).toMatchObject({ groupsCreated: 0, groupsReused: 1 });
  });

  it("skips a category the import did not write", async () => {
    const db = fakeDb({ categories: [categoryRow()] });
    const { manager, update } = managerFor(db);

    const written = await writeCategoryAttributes(
      manager,
      USER,
      attributeSet([attributes()]),
      new Map(),
    );

    expect(update).not.toHaveBeenCalled();
    expect(written.categoriesUpdated).toBe(0);
    expect(db.groups).toHaveLength(0);
  });
});
