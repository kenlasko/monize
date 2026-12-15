import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { TaxFormsModule } from "@/tax-forms/tax-forms.module";
import { TaxFormsService } from "@/tax-forms/tax-forms.service";
import { TaxFormLinesService } from "@/tax-forms/tax-form-lines.service";
import { withUserContext } from "@/common/db/with-context";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

// docs/specs/category-tax-groups.md task B3: tax forms, lines and the
// category tax fields through the services, against the real unique indexes,
// the composite foreign keys, the B1 trigger and the row locks.
describe("Tax forms, lines and category tax fields (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let categories: CategoriesService;
  let forms: TaxFormsService;
  let lines: TaxFormLinesService;
  let history: ActionHistoryService;
  let userId: string;
  let otherUserId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const createForm = (name: string) =>
    asUser(() => forms.create(userId, { name }));
  const createLine = (formId: string, name: string, lineNumber?: string) =>
    asUser(() => lines.create(userId, formId, { name, lineNumber }));
  const createCategory = (dto: Parameters<CategoriesService["create"]>[1]) =>
    asUser(() => categories.create(userId, dto));
  const updateCategory = (
    id: string,
    dto: Parameters<CategoriesService["update"]>[2],
  ) => asUser(() => categories.update(userId, id, dto));
  /** A category's tax columns and its tax form lines, in order. */
  const stored = async (id: string) => {
    const [row] = await db.query(
      `SELECT category_type AS "type", tax_include AS "include",
              tax_treatment AS "treatment", tax_percentage::float AS "pct"
         FROM categories WHERE id = $1`,
      [id],
    );
    const lines = await db.query(
      `SELECT tax_form_id AS "formId", tax_form_line_id AS "lineId",
              tax_form_copy AS "copy"
         FROM category_tax_lines WHERE category_id = $1
        ORDER BY position`,
      [id],
    );
    return { ...row, lines };
  };
  /** A retirement plan of the user, written directly: only its kinds matter here. */
  const addPlan = async (name: string): Promise<string> => {
    const [row] = await db.query(
      `INSERT INTO retirement_plans (user_id, name, currency_code)
       VALUES ($1, $2, 'CAD') RETURNING id`,
      [userId, name],
    );
    return row.id;
  };
  const addKind = async (
    planId: string,
    name: string,
    formId: string,
    lineId: string | null,
  ): Promise<string> => {
    const [row] = await db.query(
      `INSERT INTO retirement_plan_kinds
         (user_id, plan_id, name, tax_treatment, tax_form_id, tax_form_line_id)
       VALUES ($1, $2, $3, 'DEDUCTIBLE', $4, $5) RETURNING id`,
      [userId, planId, name, formId, lineId],
    );
    return row.id;
  };
  const kind = async (id: string) => {
    const [row] = await db.query(
      `SELECT tax_form_id AS "formId", tax_form_line_id AS "lineId",
              tax_treatment AS "treatment"
         FROM retirement_plan_kinds WHERE id = $1`,
      [id],
    );
    return row;
  };
  const link = (
    formId: string,
    lineId: string | null = null,
    copy: string | null = null,
  ) => ({ formId, lineId, copy });

  beforeAll(async () => {
    module = await createIntegrationModule([CategoriesModule, TaxFormsModule]);
    db = module.get(DataSource);
    categories = module.get(CategoriesService);
    forms = module.get(TaxFormsService);
    lines = module.get(TaxFormLinesService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "category_tax_line_payees",
      "category_tax_line_tags",
      "category_tax_lines",
      "retirement_plan_kinds",
      "retirement_plans",
      "tags",
      "categories",
      "tax_form_lines",
      "tax_forms",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
  });

  describe("names", () => {
    it("answers 409 for a form name that differs only in case", async () => {
      await createForm("Schedule A");
      await expect(createForm("schedule a")).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("lets two owners hold the same form name", async () => {
      await createForm("Schedule A");
      await withUserContext(otherUserId, () =>
        forms.create(otherUserId, { name: "Schedule A" }),
      );
    });

    it("answers 409 for the same line number and name in a form, but not in another", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      await createLine(a.id, "Medical", "1");
      await expect(createLine(a.id, "MEDICAL", "1")).rejects.toBeInstanceOf(
        ConflictException,
      );
      await createLine(a.id, "Medical", "2");
      await createLine(b.id, "Medical", "1");
    });
  });

  describe("a form created with its lines (manage_tax_forms)", () => {
    it("writes the form and every line in one transaction", async () => {
      const form = await asUser(() =>
        forms.create(userId, { name: "Schedule A" }, [
          { name: "Medical", lineNumber: "1" },
          { name: "Gifts" },
        ]),
      );
      const rows = await db.query(
        `SELECT name, line_number AS "lineNumber" FROM tax_form_lines
          WHERE tax_form_id = $1 ORDER BY name`,
        [form.id],
      );
      expect(rows).toEqual([
        { name: "Gifts", lineNumber: null },
        { name: "Medical", lineNumber: "1" },
      ]);
    });

    it("rolls the form back when a line is refused by the unique index", async () => {
      const refused = await asUser(() =>
        forms.create(userId, { name: "Schedule A" }, [
          { name: "Medical", lineNumber: "1" },
          { name: "MEDICAL", lineNumber: "1" },
        ]),
      ).catch((e) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect(await db.query(`SELECT 1 FROM tax_forms`)).toEqual([]);
      expect(await db.query(`SELECT 1 FROM tax_form_lines`)).toEqual([]);
    });
  });

  describe("search", () => {
    it("matches form name, line name and line number, ignoring case, with the matching lines", async () => {
      const t1 = await createForm("T1 General");
      const sched = await createForm("Schedule A");
      await createLine(t1.id, "Rent paid", "6");
      await createLine(t1.id, "Other income", "10400");
      await createLine(sched.id, "Medical", "1");

      const names = (r: Array<{ name: string }>) => r.map((f) => f.name);
      const search = (text: string) =>
        asUser(() => forms.findAll(userId, text));

      expect(names(await search("schedule"))).toEqual(["Schedule A"]);
      const byLine = await search("RENT");
      expect(names(byLine)).toEqual(["T1 General"]);
      expect(byLine[0].lines.map((l) => l.name)).toEqual(["Rent paid"]);
      const byNumber = await search("104");
      expect(names(byNumber)).toEqual(["T1 General"]);
      expect(byNumber[0].lines.map((l) => l.lineNumber)).toEqual(["10400"]);
      expect(await search("nothing")).toEqual([]);
      // A user's wildcard characters are literal.
      expect(await search("%")).toEqual([]);
      expect(await search("T_ General")).toEqual([]);
      expect(names(await asUser(() => forms.findAll(userId)))).toEqual([
        "Schedule A",
        "T1 General",
      ]);
    });

    it("does not show another owner's forms", async () => {
      await withUserContext(otherUserId, () =>
        forms.create(otherUserId, { name: "Theirs" }),
      );
      expect(await asUser(() => forms.findAll(userId, "theirs"))).toEqual([]);
    });
  });

  describe("delete in use", () => {
    it("answers 409 with the count, then clears every reference with clearReferences", async () => {
      const form = await createForm("Schedule A");
      const line = await createLine(form.id, "Medical", "1");
      const other = await createForm("Schedule B");
      // On the form twice (a line and the form alone), and on another form.
      const a = await createCategory({
        name: "Dental",
        taxLines: [
          { taxFormId: form.id, taxFormLineId: line.id },
          { taxFormId: form.id },
          { taxFormId: other.id },
        ],
      });
      const b = await createCategory({
        name: "Drugs",
        taxLines: [{ taxFormId: form.id }],
      });

      const list = await asUser(() => forms.findAll(userId));
      const schedA = list.find((f) => f.id === form.id)!;
      // Categories, not links: Dental counts once.
      expect(schedA.categoryCount).toBe(2);
      expect(schedA.lines[0].categoryCount).toBe(1);

      const refused = await asUser(() => forms.remove(userId, form.id)).catch(
        (e) => e,
      );
      expect(refused).toBeInstanceOf(ConflictException);
      expect(refused.message).toContain("2");
      expect((await stored(a.id)).lines).toHaveLength(3);

      await expect(
        asUser(() => forms.remove(userId, form.id, true)),
      ).resolves.toEqual({ categoriesCleared: 2, retirementKindsCleared: 0 });
      // Each keeps its links to other forms.
      expect((await stored(a.id)).lines).toEqual([link(other.id)]);
      expect((await stored(b.id)).lines).toEqual([]);
      expect(
        await db.query(`SELECT 1 FROM tax_form_lines WHERE id = $1`, [line.id]),
      ).toEqual([]);
    });

    it("refuses a confirmed delete that would clear more categories than the card showed, deleting nothing", async () => {
      const form = await createForm("Schedule A");
      const line = await createLine(form.id, "Medical", "1");
      await createCategory({
        name: "Dental",
        taxLines: [{ taxFormId: form.id }],
      });
      // Two links on the form, one category: the count is of categories.
      await createCategory({
        name: "Drugs",
        taxLines: [
          { taxFormId: form.id, taxFormLineId: line.id },
          { taxFormId: form.id, taxFormCopy: "2" },
        ],
      });

      const refused = await asUser(() =>
        forms.remove(userId, form.id, true, { expectedCategories: 1 }),
      ).catch((e) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect(await db.query(`SELECT 1 FROM tax_forms`)).toHaveLength(1);

      const lineRefused = await asUser(() =>
        lines.remove(userId, form.id, line.id, false, {
          expectedCategories: 0,
        }),
      ).catch((e) => e);
      expect(lineRefused).toBeInstanceOf(ConflictException);

      await expect(
        asUser(() =>
          forms.remove(userId, form.id, true, { expectedCategories: 2 }),
        ),
      ).resolves.toEqual({ categoriesCleared: 2, retirementKindsCleared: 0 });
    });

    it("deletes an unused form and its lines without a flag", async () => {
      const form = await createForm("Unused");
      await createLine(form.id, "L");
      await expect(
        asUser(() => forms.remove(userId, form.id)),
      ).resolves.toEqual({ categoriesCleared: 0, retirementKindsCleared: 0 });
      expect(await db.query(`SELECT 1 FROM tax_form_lines`)).toEqual([]);
    });

    it("a line in use answers 409, and clearReferences deletes only the links to that line", async () => {
      const form = await createForm("Schedule A");
      const line = await createLine(form.id, "Medical", "1");
      const kept = await createLine(form.id, "Dental", "2");
      const cat = await createCategory({
        name: "Dental",
        taxLines: [
          { taxFormId: form.id, taxFormLineId: line.id },
          { taxFormId: form.id, taxFormLineId: kept.id },
          { taxFormId: form.id },
        ],
      });

      await expect(
        asUser(() => lines.remove(userId, form.id, line.id)),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        asUser(() => lines.remove(userId, form.id, line.id, true)),
      ).resolves.toEqual({ categoriesCleared: 1, retirementKindsCleared: 0 });
      expect((await stored(cat.id)).lines).toEqual([
        link(form.id, kept.id),
        link(form.id),
      ]);
    });

    it("counts the retirement plan kinds on a form and its lines, refuses without confirmation, then clears their form and line and keeps their treatment", async () => {
      const form = await createForm("T1");
      const line = await createLine(form.id, "RRSP deduction", "20800");
      const other = await createLine(form.id, "PRPP", "20810");
      const plan = await addPlan("RRSP");
      const onLine = await addKind(plan, "Contribution", form.id, line.id);
      const onForm = await addKind(plan, "Spousal", form.id, null);
      const onOther = await addKind(plan, "PRPP", form.id, other.id);

      const [t1] = await asUser(() => forms.findAll(userId));
      // Only kinds use the form: no category is on it.
      expect(t1.categoryCount).toBe(0);
      expect(t1.retirementKindCount).toBe(3);
      expect(
        t1.lines.map((l) => [l.name, l.categoryCount, l.retirementKindCount]),
      ).toEqual([
        ["RRSP deduction", 0, 1],
        ["PRPP", 0, 1],
      ]);
      const lineCounts = await asUser(() => lines.findAll(userId, form.id));
      expect(lineCounts.map((l) => l.retirementKindCount)).toEqual([1, 1]);

      // A line delete: refused unconfirmed, and refused when the card showed
      // fewer kinds than use it now; nothing is cleared either time.
      const lineRefused = await asUser(() =>
        lines.remove(userId, form.id, line.id),
      ).catch((e) => e);
      expect(lineRefused).toBeInstanceOf(ConflictException);
      expect(lineRefused.message).toContain("1 retirement plan");
      await expect(
        asUser(() =>
          lines.remove(userId, form.id, line.id, true, {
            expectedCategories: 0,
            expectedRetirementKinds: 0,
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await kind(onLine)).toEqual({
        formId: form.id,
        lineId: line.id,
        treatment: "DEDUCTIBLE",
      });
      await expect(
        asUser(() =>
          lines.remove(userId, form.id, line.id, true, {
            expectedCategories: 0,
            expectedRetirementKinds: 1,
          }),
        ),
      ).resolves.toEqual({ categoriesCleared: 0, retirementKindsCleared: 1 });
      // The kind loses the line and keeps the form and its treatment.
      expect(await kind(onLine)).toEqual({
        formId: form.id,
        lineId: null,
        treatment: "DEDUCTIBLE",
      });

      // A form delete counts every kind on the form, its lines included.
      const formRefused = await asUser(() =>
        forms.remove(userId, form.id),
      ).catch((e) => e);
      expect(formRefused).toBeInstanceOf(ConflictException);
      expect(formRefused.message).toContain("3 retirement plan");
      await expect(
        asUser(() =>
          forms.remove(userId, form.id, true, {
            expectedCategories: 0,
            expectedRetirementKinds: 2,
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await db.query(`SELECT 1 FROM tax_forms`)).toHaveLength(1);
      await expect(
        asUser(() =>
          forms.remove(userId, form.id, true, {
            expectedCategories: 0,
            expectedRetirementKinds: 3,
          }),
        ),
      ).resolves.toEqual({ categoriesCleared: 0, retirementKindsCleared: 3 });
      // Every kind keeps its treatment and reports in Unassigned.
      for (const id of [onLine, onForm, onOther]) {
        expect(await kind(id)).toEqual({
          formId: null,
          lineId: null,
          treatment: "DEDUCTIBLE",
        });
      }
    });

    it("404s another owner's form", async () => {
      const form = await createForm("Mine");
      await expect(
        withUserContext(otherUserId, () => forms.remove(otherUserId, form.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("category tax fields", () => {
    it("refuses a line of another form and a link named twice, writing nothing", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      const lineOfB = await createLine(b.id, "L");
      await expect(
        createCategory({
          name: "X",
          taxLines: [
            { taxFormId: b.id, taxFormLineId: lineOfB.id },
            { taxFormId: a.id, taxFormLineId: lineOfB.id },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        createCategory({
          name: "X",
          taxLines: [{ taxFormId: a.id }, { taxFormId: a.id }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await db.query(`SELECT 1 FROM categories`)).toEqual([]);
      expect(await db.query(`SELECT 1 FROM category_tax_lines`)).toEqual([]);
    });

    it("stores the tags a line requires, keeps them on a resend without them, and refuses a stale card (issue #3021)", async () => {
      const a = await createForm("A");
      const lineA = await createLine(a.id, "LA");
      const tag = async (owner: string, name: string) =>
        (
          await db.query(
            `INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id`,
            [owner, name],
          )
        )[0].id as string;
      const family = await tag(userId, "Family");
      const theirs = await tag(otherUserId, "Theirs");
      const cat = await createCategory({
        name: "Medical",
        taxLines: [
          {
            taxFormId: a.id,
            taxFormLineId: lineA.id,
            requiredTagIds: [family],
          },
        ],
      });
      const read = () => asUser(() => categories.findOne(userId, cat.id));
      expect((await read()).taxLines).toEqual([
        {
          taxFormId: a.id,
          taxFormLineId: lineA.id,
          taxFormCopy: null,
          requiredTagIds: [family],
          taxTreatment: null,
          taxPercentage: null,
          payeeMode: "any",
          payeeIds: [],
        },
      ]);

      // A client that does not know about required tags resends the list.
      await updateCategory(cat.id, {
        taxLines: [{ taxFormId: a.id, taxFormLineId: lineA.id }],
      });
      expect((await read()).taxLines?.[0]?.requiredTagIds).toEqual([family]);

      await expect(
        updateCategory(cat.id, {
          taxLines: [
            {
              taxFormId: a.id,
              taxFormLineId: lineA.id,
              requiredTagIds: [theirs],
            },
          ],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      // A card that read the line without its tag is refused, nothing written.
      await expect(
        asUser(() =>
          categories.update(
            userId,
            cat.id,
            { taxLines: [] },
            {
              expectedTaxLines: [
                {
                  taxFormId: a.id,
                  taxFormLineId: lineA.id,
                  taxFormCopy: null,
                  requiredTagIds: [],
                },
              ],
            },
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect((await read()).taxLines?.[0]?.requiredTagIds).toEqual([family]);

      await updateCategory(cat.id, {
        taxLines: [
          { taxFormId: a.id, taxFormLineId: lineA.id, requiredTagIds: [] },
        ],
      });
      expect((await read()).taxLines?.[0]?.requiredTagIds).toEqual([]);
    });

    it("stores each line's treatment, keeps it on a resend without one, and clears an unfit one on a move (issue #3047)", async () => {
      const a = await createForm("A");
      const lineA = await createLine(a.id, "LA");
      const lineB = await createLine(a.id, "LB");
      const treatments = async (id: string) =>
        db.query(
          `SELECT tax_form_line_id AS "lineId", tax_treatment AS "treatment",
                  tax_percentage::float AS "pct"
             FROM category_tax_lines WHERE category_id = $1 ORDER BY position`,
          [id],
        );
      const health = await createCategory({ name: "Health", type: "expense" });
      const dental = await createCategory({
        name: "Dental",
        parentId: health.id,
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [
          {
            taxFormId: a.id,
            taxFormLineId: lineA.id,
            taxTreatment: "CREDIT",
            taxPercentage: 15,
          },
          { taxFormId: a.id, taxFormLineId: lineB.id },
        ],
      });
      // A line sent without a treatment starts from the category's.
      expect(await treatments(dental.id)).toEqual([
        { lineId: lineA.id, treatment: "CREDIT", pct: 15 },
        { lineId: lineB.id, treatment: "DEDUCTIBLE", pct: 50 },
      ]);
      // A client that does not know about per-line treatments keeps them.
      await updateCategory(dental.id, {
        taxLines: [
          { taxFormId: a.id, taxFormLineId: lineA.id },
          { taxFormId: a.id, taxFormLineId: lineB.id },
        ],
      });
      expect(await treatments(dental.id)).toEqual([
        { lineId: lineA.id, treatment: "CREDIT", pct: 15 },
        { lineId: lineB.id, treatment: "DEDUCTIBLE", pct: 50 },
      ]);
      // An income parent re-types the subtree: the lines' treatments no
      // longer fit and are cleared with the category's (CT-1).
      const salary = await createCategory({ name: "Salary", type: "income" });
      await updateCategory(health.id, { parentId: salary.id });
      expect(await treatments(dental.id)).toEqual([
        { lineId: lineA.id, treatment: null, pct: null },
        { lineId: lineB.id, treatment: null, pct: null },
      ]);
      expect(await stored(dental.id)).toMatchObject({
        type: "income",
        treatment: null,
      });
      // The CHECKs hold a percentage to a deductible or credit line (CT-3).
      await expect(
        db.query(
          `UPDATE category_tax_lines SET tax_treatment = 'INFORMATIONAL',
                  tax_percentage = 10 WHERE category_id = $1`,
          [dental.id],
        ),
      ).rejects.toThrow(/chk_category_tax_lines_tax_percentage_treatment/);
    });

    it("stores several lines on several forms in order, and an update replaces the list", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      const lineA = await createLine(a.id, "LA");
      const lineB = await createLine(b.id, "LB");
      const cat = await createCategory({
        name: "Interest",
        taxLines: [
          { taxFormId: b.id, taxFormLineId: lineB.id },
          { taxFormId: a.id, taxFormLineId: lineA.id },
          { taxFormId: a.id, taxFormLineId: lineA.id, taxFormCopy: "2" },
        ],
      });
      expect(cat.taxLines).toHaveLength(3);
      expect((await stored(cat.id)).lines).toEqual([
        link(b.id, lineB.id),
        link(a.id, lineA.id),
        link(a.id, lineA.id, "2"),
      ]);

      const updated = await updateCategory(cat.id, {
        taxLines: [{ taxFormId: a.id, taxFormLineId: lineA.id }],
      });
      expect(updated.taxLines).toEqual([
        {
          taxFormId: a.id,
          taxFormLineId: lineA.id,
          taxFormCopy: null,
          requiredTagIds: [],
          taxTreatment: null,
          taxPercentage: null,
          payeeMode: "any",
          payeeIds: [],
        },
      ]);
      expect((await stored(cat.id)).lines).toEqual([link(a.id, lineA.id)]);
      const read = await asUser(() => categories.findOne(userId, cat.id));
      expect(read.taxLines).toEqual(updated.taxLines);

      await updateCategory(cat.id, { taxLines: [] });
      expect((await stored(cat.id)).lines).toEqual([]);
    });

    it("mirrors the first line into the previous release's columns, and clears them with the list", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      const lineB = await createLine(b.id, "LB");
      const legacy = async (id: string) =>
        (
          await db.query(
            `SELECT tax_form_id AS "formId", tax_form_line_id AS "lineId",
                    tax_form_copy AS "copy"
               FROM categories WHERE id = $1`,
            [id],
          )
        )[0];
      const cat = await createCategory({
        name: "Interest",
        taxLines: [
          { taxFormId: b.id, taxFormLineId: lineB.id, taxFormCopy: "2" },
          { taxFormId: a.id },
        ],
      });
      expect(await legacy(cat.id)).toEqual(link(b.id, lineB.id, "2"));

      await updateCategory(cat.id, { taxLines: [{ taxFormId: a.id }] });
      expect(await legacy(cat.id)).toEqual(link(a.id));

      await updateCategory(cat.id, { taxLines: [] });
      expect(await legacy(cat.id)).toEqual({
        formId: null,
        lineId: null,
        copy: null,
      });
    });

    it("deletes a category's links with it, and the undo puts them back", async () => {
      const a = await createForm("A");
      const lineA = await createLine(a.id, "LA");
      const cat = await createCategory({
        name: "Interest",
        taxLines: [
          { taxFormId: a.id, taxFormLineId: lineA.id },
          { taxFormId: a.id, taxFormCopy: "2" },
        ],
      });
      await asUser(() => categories.remove(userId, cat.id));
      expect(await db.query(`SELECT 1 FROM category_tax_lines`)).toEqual([]);

      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect((await stored(cat.id)).lines).toEqual([
        link(a.id, lineA.id),
        link(a.id, null, "2"),
      ]);
    });

    it("refuses another owner's form with a 404", async () => {
      const theirs = await withUserContext(otherUserId, () =>
        forms.create(otherUserId, { name: "Theirs" }),
      );
      await expect(
        createCategory({ name: "X", taxLines: [{ taxFormId: theirs.id }] }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("defaults the treatment, keeps every field when unticked, and clears the percentage when the treatment changes away", async () => {
      const form = await createForm("A");
      const cat = await createCategory({
        name: "Meals",
        taxInclude: true,
        taxPercentage: 50,
        taxLines: [{ taxFormId: form.id, taxFormCopy: " 2 " }],
      });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({
          include: true,
          treatment: "DEDUCTIBLE",
          pct: 50,
          lines: [link(form.id, null, "2")],
        }),
      );

      await updateCategory(cat.id, { taxInclude: false });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({
          include: false,
          treatment: "DEDUCTIBLE",
          pct: 50,
          lines: [link(form.id, null, "2")],
        }),
      );

      await updateCategory(cat.id, { taxTreatment: "TAX_PAID" });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({ treatment: "TAX_PAID", pct: null }),
      );
    });

    it("a move to an income parent clears the treatments that no longer fit and lists them", async () => {
      const root = await createCategory({ name: "Costs", type: "expense" });
      const child = await createCategory({
        name: "Fees",
        parentId: root.id,
        taxTreatment: "TAX_PAID",
        taxInclude: true,
      });
      const income = await createCategory({ name: "Pay", type: "income" });

      const moved = await updateCategory(root.id, { parentId: income.id });

      expect(moved.clearedValues).toEqual([
        expect.objectContaining({
          categoryId: child.id,
          field: "taxTreatment",
          previous: "TAX_PAID",
        }),
      ]);
      expect(await stored(child.id)).toEqual(
        expect.objectContaining({
          type: "income",
          treatment: null,
          include: true,
        }),
      );
    });

    it("applyTaxToDescendants copies to the descendants it fits and skips a misfit one", async () => {
      const form = await createForm("A");
      const line = await createLine(form.id, "L");
      const root = await createCategory({ name: "Home", type: "expense" });
      const kid = await createCategory({ name: "Rent", parentId: root.id });
      const grandkid = await createCategory({
        name: "Storage",
        parentId: kid.id,
      });
      // A descendant left on another type, as a type change leaves one
      // that was never re-typed (INV-CATEGORY-003).
      const misfit = await createCategory({
        name: "Refund",
        parentId: root.id,
      });
      await db.query(
        `UPDATE categories SET category_type = 'income' WHERE id = $1`,
        [misfit.id],
      );

      const saved = await updateCategory(root.id, {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [
          { taxFormId: form.id, taxFormLineId: line.id, taxFormCopy: "2" },
          { taxFormId: form.id },
        ],
        applyTaxToDescendants: true,
      });

      expect(saved.taxAppliedToDescendants).toEqual({
        changed: 2,
        skippedCategoryIds: [misfit.id],
      });
      const expected = expect.objectContaining({
        include: true,
        treatment: "DEDUCTIBLE",
        pct: 50,
        lines: [link(form.id, line.id, "2"), link(form.id)],
      });
      expect(await stored(kid.id)).toEqual(expected);
      expect(await stored(grandkid.id)).toEqual(expected);
      expect(await stored(misfit.id)).toEqual(
        expect.objectContaining({ include: false, treatment: null, lines: [] }),
      );
    });

    it("undo of applyTaxToDescendants restores each subcategory's own form and line, and redo applies it again", async () => {
      const formA = await createForm("A");
      const lineA = await createLine(formA.id, "LA");
      const formB = await createForm("B");
      const lineB = await createLine(formB.id, "LB");
      const formC = await createForm("C");
      const lineC = await createLine(formC.id, "LC");
      const root = await createCategory({ name: "Home", type: "expense" });
      const kidB = await createCategory({
        name: "Rent",
        parentId: root.id,
        taxInclude: true,
        taxTreatment: "INFORMATIONAL",
        taxLines: [
          { taxFormId: formB.id, taxFormLineId: lineB.id, taxFormCopy: "1" },
          { taxFormId: formC.id },
        ],
      });
      const kidC = await createCategory({
        name: "Repairs",
        parentId: root.id,
        taxInclude: true,
        taxTreatment: "CREDIT",
        taxPercentage: 15,
        taxLines: [{ taxFormId: formC.id, taxFormLineId: lineC.id }],
      });
      const kidBBefore = await stored(kidB.id);
      const kidCBefore = await stored(kidC.id);

      await updateCategory(root.id, {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [
          { taxFormId: formA.id, taxFormLineId: lineA.id, taxFormCopy: "2" },
        ],
        applyTaxToDescendants: true,
      });
      const applied = await stored(kidB.id);
      expect(applied).toEqual(
        expect.objectContaining({ lines: [link(formA.id, lineA.id, "2")] }),
      );
      expect(await stored(kidC.id)).toEqual(applied);

      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));

      expect(await stored(root.id)).toEqual(
        expect.objectContaining({ include: false, lines: [] }),
      );
      expect(await stored(kidB.id)).toEqual(kidBBefore);
      expect(await stored(kidC.id)).toEqual(kidCBefore);

      await asUser(() => history.redo(userId));

      expect(await stored(kidB.id)).toEqual(applied);
      expect(await stored(kidC.id)).toEqual(applied);
      expect(await stored(root.id)).toEqual(applied);
    });

    // The edit clears the descendants' unfit values across the subtree; its
    // undo entry lists them, because the root's own snapshot holds only the
    // root's (CT-1).
    it("undo of a move restores the marks and treatments it cleared below, with the percentage, and redo clears them again", async () => {
      const health = await createCategory({ name: "Health", type: "expense" });
      const dental = await createCategory({
        name: "Dental",
        parentId: health.id,
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
      });
      const vision = await createCategory({
        name: "Vision",
        parentId: health.id,
        budgetMark: "NEED",
      });
      const salary = await createCategory({ name: "Salary", type: "income" });
      const marks = async () =>
        (
          await db.query(
            `SELECT name, category_type AS "type", budget_mark AS "mark",
                    tax_treatment AS "treatment", tax_percentage::float AS "pct"
               FROM categories WHERE id = ANY($1::uuid[]) ORDER BY name`,
            [[dental.id, vision.id]],
          )
        ).map((row: Record<string, unknown>) => Object.values(row));
      const before = [
        ["Dental", "expense", null, "DEDUCTIBLE", 50],
        ["Vision", "expense", "NEED", null, null],
      ];
      const cleared = [
        ["Dental", "income", null, null, null],
        ["Vision", "income", null, null, null],
      ];
      expect(await marks()).toEqual(before);

      const moved = await updateCategory(health.id, { parentId: salary.id });
      expect(moved.clearedValues.map((v) => [v.name, v.field])).toEqual(
        expect.arrayContaining([
          ["Dental", "taxTreatment"],
          ["Vision", "budgetMark"],
        ]),
      );
      expect(await marks()).toEqual(cleared);

      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect(await marks()).toEqual(before);

      await asUser(() => history.redo(userId));
      expect(await marks()).toEqual(cleared);
    });
  });
});
