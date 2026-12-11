import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

// docs/future-plans/category-tax-groups.md sections 5 and 7 (task B1): the
// foreign keys and CHECKs that hold a category's group, form and line. Raw
// SQL, so a write that bypasses every service is covered too. The harness
// builds the tables from the entities and replays the migration's composite
// foreign keys and trigger on top; the CHECKs and unique indexes come from
// schema.sql.
describe("Category groups and tax forms schema (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let otherUserId: string;

  const insertId = async (sql: string, params: unknown[]): Promise<string> =>
    (await dataSource.query(`${sql} RETURNING id`, params))[0].id;

  const taxForm = (owner: string, name: string) =>
    insertId(`INSERT INTO tax_forms (user_id, name) VALUES ($1, $2)`, [
      owner,
      name,
    ]);

  const taxLine = (owner: string, formId: string, name: string) =>
    insertId(
      `INSERT INTO tax_form_lines (user_id, tax_form_id, name) VALUES ($1, $2, $3)`,
      [owner, formId, name],
    );

  const group = (owner: string, name: string) =>
    insertId(`INSERT INTO category_groups (user_id, name) VALUES ($1, $2)`, [
      owner,
      name,
    ]);

  const category = (
    name: string,
    cols: {
      groupId?: string | null;
      formId?: string | null;
      lineId?: string | null;
      treatment?: string | null;
      percentage?: number | null;
      abbreviation?: string | null;
    } = {},
  ) =>
    insertId(
      `INSERT INTO categories (user_id, name, category_group_id, tax_form_id,
         tax_form_line_id, tax_treatment, tax_percentage, abbreviation)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        name,
        cols.groupId ?? null,
        cols.formId ?? null,
        cols.lineId ?? null,
        cols.treatment ?? null,
        cols.percentage ?? null,
        cols.abbreviation ?? null,
      ],
    );

  const taxColumns = async (id: string) =>
    (
      await dataSource.query(
        `SELECT category_group_id AS "groupId", tax_form_id AS "formId",
                tax_form_line_id AS "lineId"
           FROM categories WHERE id = $1`,
        [id],
      )
    )[0];

  const refusedAs = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (err) {
      return (err as { driverError?: { constraint?: string } }).driverError
        ?.constraint;
    }
    return "accepted";
  };

  beforeAll(async () => {
    module = await createIntegrationModule([CategoriesModule]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "categories",
      "category_groups",
      "tax_form_lines",
      "tax_forms",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    otherUserId = (await createTestUserDirect(dataSource)).id;
  });

  describe("deleting a tax form or a line", () => {
    it("deleting a form nulls both the form and the line on its categories", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const keptFormId = await taxForm(userId, "Schedule B");
      const keptLineId = await taxLine(userId, keptFormId, "Interest");
      const medical = await category("Medical", { formId, lineId });
      const interest = await category("Interest", {
        formId: keptFormId,
        lineId: keptLineId,
      });

      await dataSource.query(`DELETE FROM tax_forms WHERE id = $1`, [formId]);

      expect(await taxColumns(medical)).toEqual({
        groupId: null,
        formId: null,
        lineId: null,
      });
      expect(await taxColumns(interest)).toEqual({
        groupId: null,
        formId: keptFormId,
        lineId: keptLineId,
      });
      expect(
        await dataSource.query(
          `SELECT id FROM tax_form_lines WHERE tax_form_id = $1`,
          [formId],
        ),
      ).toEqual([]);
    });

    it("deleting a line nulls only the line and keeps the form", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const medical = await category("Medical", { formId, lineId });

      await dataSource.query(`DELETE FROM tax_form_lines WHERE id = $1`, [
        lineId,
      ]);

      expect(await taxColumns(medical)).toEqual({
        groupId: null,
        formId,
        lineId: null,
      });
    });

    it("clearing a category's form clears its line with it", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const medical = await category("Medical", { formId, lineId });

      await dataSource.query(
        `UPDATE categories SET tax_form_id = NULL WHERE id = $1`,
        [medical],
      );

      expect(await taxColumns(medical)).toEqual({
        groupId: null,
        formId: null,
        lineId: null,
      });
    });

    it("deleting a group nulls the group on its categories", async () => {
      const groupId = await group(userId, "Automobile Expenses");
      const parking = await category("Parking", { groupId });

      await dataSource.query(`DELETE FROM category_groups WHERE id = $1`, [
        groupId,
      ]);

      expect(await taxColumns(parking)).toEqual({
        groupId: null,
        formId: null,
        lineId: null,
      });
    });
  });

  describe("refusals", () => {
    it("refuses a line from a different form (CT-2)", async () => {
      const formA = await taxForm(userId, "Schedule A");
      const formB = await taxForm(userId, "Schedule B");
      const lineOfB = await taxLine(userId, formB, "Interest");

      expect(
        await refusedAs(
          category("Medical", { formId: formA, lineId: lineOfB }),
        ),
      ).toBe("fk_categories_tax_form_line");
    });

    it("refuses a line without a form (CT-2)", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");

      expect(await refusedAs(category("Medical", { lineId }))).toBe(
        "chk_categories_tax_line_needs_form",
      );
    });

    it("refuses a percentage on TAXABLE_INCOME and accepts one on DEDUCTIBLE (CT-3)", async () => {
      expect(
        await refusedAs(
          category("Salary", { treatment: "TAXABLE_INCOME", percentage: 50 }),
        ),
      ).toBe("chk_categories_tax_percentage_treatment");
      expect(
        await refusedAs(
          category("Client meals", { treatment: "DEDUCTIBLE", percentage: 50 }),
        ),
      ).toBe("accepted");
    });

    it("refuses a percentage outside (0, 100]", async () => {
      expect(
        await refusedAs(
          category("Meals", { treatment: "DEDUCTIBLE", percentage: 0 }),
        ),
      ).toBe("chk_categories_tax_percentage");
      expect(
        await refusedAs(
          category("Meals", { treatment: "CREDIT", percentage: 100.01 }),
        ),
      ).toBe("chk_categories_tax_percentage");
    });

    it("refuses another user's group, form or line", async () => {
      const theirGroup = await group(otherUserId, "Theirs");
      const theirForm = await taxForm(otherUserId, "Theirs");
      const theirLine = await taxLine(otherUserId, theirForm, "Theirs");

      expect(await refusedAs(category("A", { groupId: theirGroup }))).toBe(
        "fk_categories_category_group_owner",
      );
      expect(await refusedAs(category("B", { formId: theirForm }))).toBe(
        "fk_categories_tax_form_owner",
      );
      expect(
        await refusedAs(
          category("C", { formId: theirForm, lineId: theirLine }),
        ),
      ).toBe("fk_categories_tax_form_owner");
      expect(await refusedAs(taxLine(userId, theirForm, "Mine"))).toBe(
        "fk_tax_form_lines_form_owner",
      );
    });

    it("refuses a duplicate abbreviation per owner, case-insensitively (CT-5)", async () => {
      await category("Eating out", { abbreviation: "EM" });

      expect(
        await refusedAs(category("Emergency", { abbreviation: "em" })),
      ).toBe("uq_categories_user_abbreviation");
      expect(await refusedAs(category("Dining"))).toBe("accepted");
      expect(await refusedAs(category("Donations"))).toBe("accepted");
    });

    it("refuses a duplicate group or form name per owner, case-insensitively", async () => {
      await group(userId, "Automobile Expenses");
      await taxForm(userId, "Schedule A");

      expect(await refusedAs(group(userId, "automobile expenses"))).toBe(
        "uq_category_groups_user_name",
      );
      expect(await refusedAs(taxForm(userId, "SCHEDULE A"))).toBe(
        "uq_tax_forms_user_name",
      );
      expect(await refusedAs(group(otherUserId, "Automobile Expenses"))).toBe(
        "accepted",
      );
    });

    it("refuses an unknown budget mark or treatment", async () => {
      expect(
        await refusedAs(
          dataSource.query(
            `INSERT INTO categories (user_id, name, budget_mark) VALUES ($1, 'X', 'LUXURY')`,
            [userId],
          ),
        ),
      ).toBe("chk_categories_budget_mark");
      expect(await refusedAs(category("Y", { treatment: "EXEMPT" }))).toBe(
        "chk_categories_tax_treatment",
      );
    });
  });
});
