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
  const stored = async (id: string) =>
    (
      await db.query(
        `SELECT category_type AS "type", tax_include AS "include",
                tax_treatment AS "treatment", tax_percentage::float AS "pct",
                tax_form_id AS "formId", tax_form_line_id AS "lineId",
                tax_form_copy AS "copy"
           FROM categories WHERE id = $1`,
        [id],
      )
    )[0];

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
      "categories",
      "tax_form_lines",
      "tax_forms",
      "users",
    ]);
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
      const a = await createCategory({
        name: "Dental",
        taxFormId: form.id,
        taxFormLineId: line.id,
      });
      const b = await createCategory({ name: "Drugs", taxFormId: form.id });

      const list = await asUser(() => forms.findAll(userId));
      expect(list[0].categoryCount).toBe(2);
      expect(list[0].lines[0].categoryCount).toBe(1);

      const refused = await asUser(() => forms.remove(userId, form.id)).catch(
        (e) => e,
      );
      expect(refused).toBeInstanceOf(ConflictException);
      expect(refused.message).toContain("2");
      expect((await stored(a.id)).formId).toBe(form.id);

      await expect(
        asUser(() => forms.remove(userId, form.id, true)),
      ).resolves.toEqual({ categoriesCleared: 2 });
      expect(await stored(a.id)).toEqual(
        expect.objectContaining({ formId: null, lineId: null }),
      );
      expect((await stored(b.id)).formId).toBeNull();
      expect(
        await db.query(`SELECT 1 FROM tax_form_lines WHERE id = $1`, [line.id]),
      ).toEqual([]);
    });

    it("refuses a confirmed delete that would clear more categories than the card showed, deleting nothing", async () => {
      const form = await createForm("Schedule A");
      const line = await createLine(form.id, "Medical", "1");
      await createCategory({ name: "Dental", taxFormId: form.id });
      await createCategory({
        name: "Drugs",
        taxFormId: form.id,
        taxFormLineId: line.id,
      });

      const refused = await asUser(() =>
        forms.remove(userId, form.id, true, 1),
      ).catch((e) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect(await db.query(`SELECT 1 FROM tax_forms`)).toHaveLength(1);

      const lineRefused = await asUser(() =>
        lines.remove(userId, form.id, line.id, false, 0),
      ).catch((e) => e);
      expect(lineRefused).toBeInstanceOf(ConflictException);

      await expect(
        asUser(() => forms.remove(userId, form.id, true, 2)),
      ).resolves.toEqual({ categoriesCleared: 2 });
    });

    it("deletes an unused form and its lines without a flag", async () => {
      const form = await createForm("Unused");
      await createLine(form.id, "L");
      await expect(
        asUser(() => forms.remove(userId, form.id)),
      ).resolves.toEqual({ categoriesCleared: 0 });
      expect(await db.query(`SELECT 1 FROM tax_form_lines`)).toEqual([]);
    });

    it("a line in use answers 409, and clearReferences keeps the form on the category", async () => {
      const form = await createForm("Schedule A");
      const line = await createLine(form.id, "Medical", "1");
      const cat = await createCategory({
        name: "Dental",
        taxFormId: form.id,
        taxFormLineId: line.id,
      });

      await expect(
        asUser(() => lines.remove(userId, form.id, line.id)),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        asUser(() => lines.remove(userId, form.id, line.id, true)),
      ).resolves.toEqual({ categoriesCleared: 1 });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({ formId: form.id, lineId: null }),
      );
    });

    it("404s another owner's form", async () => {
      const form = await createForm("Mine");
      await expect(
        withUserContext(otherUserId, () => forms.remove(otherUserId, form.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("category tax fields", () => {
    it("refuses a line of another form and a line with no form, writing nothing", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      const lineOfB = await createLine(b.id, "L");
      await expect(
        createCategory({
          name: "X",
          taxFormId: a.id,
          taxFormLineId: lineOfB.id,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        createCategory({ name: "X", taxFormLineId: lineOfB.id }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await db.query(`SELECT 1 FROM categories`)).toEqual([]);
    });

    it("refuses another owner's form with a 404", async () => {
      const theirs = await withUserContext(otherUserId, () =>
        forms.create(otherUserId, { name: "Theirs" }),
      );
      await expect(
        createCategory({ name: "X", taxFormId: theirs.id }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("defaults the treatment, keeps every field when unticked, and clears the percentage when the treatment changes away", async () => {
      const form = await createForm("A");
      const cat = await createCategory({
        name: "Meals",
        taxInclude: true,
        taxPercentage: 50,
        taxFormId: form.id,
        taxFormCopy: " 2 ",
      });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({
          include: true,
          treatment: "DEDUCTIBLE",
          pct: 50,
          copy: "2",
        }),
      );

      await updateCategory(cat.id, { taxInclude: false });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({
          include: false,
          treatment: "DEDUCTIBLE",
          pct: 50,
          formId: form.id,
        }),
      );

      await updateCategory(cat.id, { taxTreatment: "TAX_PAID" });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({ treatment: "TAX_PAID", pct: null }),
      );
    });

    it("changing the form without a line clears the line", async () => {
      const a = await createForm("A");
      const b = await createForm("B");
      const line = await createLine(a.id, "L");
      const cat = await createCategory({
        name: "X",
        taxFormId: a.id,
        taxFormLineId: line.id,
      });
      await updateCategory(cat.id, { taxFormId: b.id });
      expect(await stored(cat.id)).toEqual(
        expect.objectContaining({ formId: b.id, lineId: null }),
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
        taxFormId: form.id,
        taxFormLineId: line.id,
        taxFormCopy: "2",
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
        formId: form.id,
        lineId: line.id,
        copy: "2",
      });
      expect(await stored(kid.id)).toEqual(expected);
      expect(await stored(grandkid.id)).toEqual(expected);
      expect(await stored(misfit.id)).toEqual(
        expect.objectContaining({ include: false, treatment: null }),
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
        taxFormId: formB.id,
        taxFormLineId: lineB.id,
        taxFormCopy: "1",
      });
      const kidC = await createCategory({
        name: "Repairs",
        parentId: root.id,
        taxInclude: true,
        taxTreatment: "CREDIT",
        taxPercentage: 15,
        taxFormId: formC.id,
        taxFormLineId: lineC.id,
      });
      const kidBBefore = await stored(kidB.id);
      const kidCBefore = await stored(kidC.id);

      await updateCategory(root.id, {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxFormId: formA.id,
        taxFormLineId: lineA.id,
        taxFormCopy: "2",
        applyTaxToDescendants: true,
      });
      const applied = await stored(kidB.id);
      expect(applied).toEqual(
        expect.objectContaining({ formId: formA.id, lineId: lineA.id }),
      );
      expect(await stored(kidC.id)).toEqual(applied);

      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));

      expect(await stored(root.id)).toEqual(
        expect.objectContaining({ include: false, formId: null }),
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
