import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

// docs/specs/category-tax-groups.md sections 5 and 7 (task B1): the
// foreign keys and CHECKs that hold a category's group and its tax form
// lines (category_tax_lines, issue #3016). Raw SQL, so a write that bypasses
// every service is covered too. The harness builds the tables from the
// entities and replays the migrations' composite foreign keys on top; the
// CHECKs and unique constraints come from schema.sql.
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
      treatment?: string | null;
      percentage?: number | null;
      abbreviation?: string | null;
    } = {},
  ) =>
    insertId(
      `INSERT INTO categories (user_id, name, category_group_id,
         tax_treatment, tax_percentage, abbreviation)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        name,
        cols.groupId ?? null,
        cols.treatment ?? null,
        cols.percentage ?? null,
        cols.abbreviation ?? null,
      ],
    );

  /** One of a category's tax form lines. */
  const link = (
    categoryId: string,
    formId: string,
    lineId: string | null = null,
    copy: string | null = null,
    owner = userId,
  ) =>
    insertId(
      `INSERT INTO category_tax_lines
         (user_id, category_id, tax_form_id, tax_form_line_id, tax_form_copy)
       VALUES ($1, $2, $3, $4, $5)`,
      [owner, categoryId, formId, lineId, copy],
    );

  const groupOf = async (id: string) =>
    (
      await dataSource.query(
        `SELECT category_group_id AS "groupId" FROM categories WHERE id = $1`,
        [id],
      )
    )[0].groupId;

  /** A category's links, as [form, line, copy], oldest first. */
  const linksOf = async (id: string) =>
    (
      await dataSource.query(
        `SELECT tax_form_id AS "formId", tax_form_line_id AS "lineId",
                tax_form_copy AS "copy"
           FROM category_tax_lines WHERE category_id = $1
          ORDER BY created_at, id`,
        [id],
      )
    ).map(
      (r: { formId: string; lineId: string | null; copy: string | null }) => [
        r.formId,
        r.lineId,
        r.copy,
      ],
    );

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
      "category_tax_line_payees",
      "category_tax_line_tags",
      "category_tax_lines",
      "tags",
      "categories",
      "category_groups",
      "tax_form_lines",
      "tax_forms",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    otherUserId = (await createTestUserDirect(dataSource)).id;
  });

  describe("deleting a tax form, a line or a category", () => {
    it("deleting a form deletes the links to it and to its lines, and keeps the rest", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const keptFormId = await taxForm(userId, "Schedule B");
      const keptLineId = await taxLine(userId, keptFormId, "Interest");
      const medical = await category("Medical");
      await link(medical, formId, lineId);
      await link(medical, formId);
      await link(medical, keptFormId, keptLineId);

      await dataSource.query(`DELETE FROM tax_forms WHERE id = $1`, [formId]);

      expect(await linksOf(medical)).toEqual([[keptFormId, keptLineId, null]]);
      expect(
        await dataSource.query(
          `SELECT id FROM tax_form_lines WHERE tax_form_id = $1`,
          [formId],
        ),
      ).toEqual([]);
    });

    it("deleting a line deletes only the links naming it", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const otherLineId = await taxLine(userId, formId, "Dental");
      const medical = await category("Medical");
      await link(medical, formId, lineId);
      await link(medical, formId, otherLineId);
      await link(medical, formId);

      await dataSource.query(`DELETE FROM tax_form_lines WHERE id = $1`, [
        lineId,
      ]);

      expect(await linksOf(medical)).toEqual([
        [formId, otherLineId, null],
        [formId, null, null],
      ]);
    });

    it("deleting a category deletes its links", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const medical = await category("Medical");
      await link(medical, formId);

      await dataSource.query(`DELETE FROM categories WHERE id = $1`, [medical]);

      expect(
        await dataSource.query(`SELECT 1 FROM category_tax_lines`),
      ).toEqual([]);
    });

    it("deleting a group nulls the group on its categories", async () => {
      const groupId = await group(userId, "Automobile Expenses");
      const parking = await category("Parking", { groupId });

      await dataSource.query(`DELETE FROM category_groups WHERE id = $1`, [
        groupId,
      ]);

      expect(await groupOf(parking)).toBeNull();
    });
  });

  describe("the tags a link requires (issue #3021)", () => {
    const tag = (owner: string, name: string) =>
      insertId(`INSERT INTO tags (user_id, name) VALUES ($1, $2)`, [
        owner,
        name,
      ]);
    const requireTag = (linkId: string, tagId: string, owner = userId) =>
      dataSource.query(
        `INSERT INTO category_tax_line_tags (user_id, category_tax_line_id, tag_id)
         VALUES ($1, $2, $3)`,
        [owner, linkId, tagId],
      );
    const tagsOf = async (linkId: string) =>
      (
        await dataSource.query(
          `SELECT tag_id AS "tagId" FROM category_tax_line_tags
            WHERE category_tax_line_id = $1 ORDER BY tag_id`,
          [linkId],
        )
      ).map((r: { tagId: string }) => r.tagId);

    it("deleting a tag removes it from the links requiring it and keeps the links", async () => {
      const form = await taxForm(userId, "T1");
      const linkId = await link(await category("Medical"), form);
      const family = await tag(userId, "Family");
      const kids = await tag(userId, "Kids");
      await requireTag(linkId, family);
      await requireTag(linkId, kids);
      await dataSource.query(`DELETE FROM tags WHERE id = $1`, [family]);
      expect(await tagsOf(linkId)).toEqual([kids]);
      expect(
        await dataSource.query(
          `SELECT 1 FROM category_tax_lines WHERE id = $1`,
          [linkId],
        ),
      ).toHaveLength(1);
    });

    it("deleting a link deletes the tags it required, and keeps the tags", async () => {
      const form = await taxForm(userId, "T1");
      const categoryId = await category("Medical");
      const linkId = await link(categoryId, form);
      const family = await tag(userId, "Family");
      await requireTag(linkId, family);
      await dataSource.query(`DELETE FROM categories WHERE id = $1`, [
        categoryId,
      ]);
      expect(
        await dataSource.query(`SELECT 1 FROM category_tax_line_tags`),
      ).toHaveLength(0);
      expect(
        await dataSource.query(`SELECT 1 FROM tags WHERE id = $1`, [family]),
      ).toHaveLength(1);
    });

    it("refuses another user's tag on a link", async () => {
      const form = await taxForm(userId, "T1");
      const linkId = await link(await category("Medical"), form);
      const theirs = await tag(otherUserId, "Family");
      expect(await refusedAs(requireTag(linkId, theirs))).toBe(
        "fk_category_tax_line_tags_tag_owner",
      );
    });

    it("refuses a tag twice on one link", async () => {
      const form = await taxForm(userId, "T1");
      const linkId = await link(await category("Medical"), form);
      const family = await tag(userId, "Family");
      await requireTag(linkId, family);
      expect(await refusedAs(requireTag(linkId, family))).not.toBe("accepted");
    });
  });

  describe("refusals", () => {
    it("refuses a line from a different form (CT-2)", async () => {
      const formA = await taxForm(userId, "Schedule A");
      const formB = await taxForm(userId, "Schedule B");
      const lineOfB = await taxLine(userId, formB, "Interest");
      const medical = await category("Medical");

      expect(await refusedAs(link(medical, formA, lineOfB))).toBe(
        "fk_category_tax_lines_line",
      );
    });

    it("refuses one form, line and copy twice on a category, a missing line and copy included", async () => {
      const formId = await taxForm(userId, "Schedule A");
      const lineId = await taxLine(userId, formId, "Medical");
      const medical = await category("Medical");
      const dental = await category("Dental");
      await link(medical, formId, lineId);
      await link(medical, formId);

      expect(await refusedAs(link(medical, formId, lineId))).toBe(
        "uq_category_tax_lines_link",
      );
      expect(await refusedAs(link(medical, formId))).toBe(
        "uq_category_tax_lines_link",
      );
      // Another copy of the form, or another category, is another link.
      expect(await refusedAs(link(medical, formId, lineId, "2"))).toBe(
        "accepted",
      );
      expect(await refusedAs(link(dental, formId, lineId))).toBe("accepted");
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

      const theirCategory = await insertId(
        `INSERT INTO categories (user_id, name) VALUES ($1, 'Theirs')`,
        [otherUserId],
      );
      const mine = await category("Mine");
      const myForm = await taxForm(userId, "Mine");

      expect(await refusedAs(category("A", { groupId: theirGroup }))).toBe(
        "fk_categories_category_group_owner",
      );
      expect(await refusedAs(link(mine, theirForm))).toBe(
        "fk_category_tax_lines_form_owner",
      );
      expect(await refusedAs(link(mine, theirForm, theirLine))).toBe(
        "fk_category_tax_lines_form_owner",
      );
      expect(await refusedAs(link(theirCategory, myForm))).toBe(
        "fk_category_tax_lines_category_owner",
      );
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
