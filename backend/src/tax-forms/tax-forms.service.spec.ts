import { ConflictException, NotFoundException } from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { TaxFormsService } from "./tax-forms.service";
import { TaxFormLinesService } from "./tax-form-lines.service";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import {
  TAX_FORM_LINE_UNIQUE_INDEX,
  TAX_FORM_NAME_UNIQUE_INDEX,
} from "./tax-form-errors";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";

const form = (over: Partial<TaxForm> = {}): TaxForm => ({
  id: "f-1",
  userId: USER,
  name: "T1 General",
  description: null,
  jurisdiction: "CA",
  externalRef: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...over,
});

const line = (over: Partial<TaxFormLine> = {}): TaxFormLine => ({
  id: "l-1",
  userId: USER,
  taxFormId: "f-1",
  lineNumber: "10400",
  name: "Other income",
  externalRef: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...over,
});

function uniqueViolation(constraint: string): QueryFailedError {
  const error = new QueryFailedError("INSERT", [], new Error("duplicate"));
  Object.assign(error, { driverError: { code: "23505", constraint } });
  return error;
}

describe("tax forms and lines", () => {
  let forms: TaxFormsService;
  let lines: TaxFormLinesService;
  let formRepo: Record<string, jest.Mock>;
  let lineRepo: Record<string, jest.Mock>;
  let manager: ManagerMock;
  let conflicting: unknown;
  let qb: Record<string, jest.Mock>;
  let formsForList: TaxForm[];
  let linesForList: TaxFormLine[];

  beforeEach(() => {
    conflicting = null;
    formsForList = [];
    linesForList = [];
    qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn(() => Promise.resolve(conflicting)),
      getMany: jest.fn(() => Promise.resolve(formsForList)),
    };
    formRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "f-new", ...data })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qb),
    };
    lineRepo = {
      find: jest.fn(() => Promise.resolve(linesForList)),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "l-new", ...data })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => ({
        ...qb,
        getMany: jest.fn(() => Promise.resolve(linesForList)),
      })),
    };
    const scoped = createScopedDbMocks([
      [TaxForm, formRepo],
      [TaxFormLine, lineRepo],
    ]);
    manager = scoped.manager;
    manager.query.mockResolvedValue([]);
    forms = new TaxFormsService(scoped.dataSource as never);
    lines = new TaxFormLinesService(scoped.dataSource as never);
  });

  describe("TaxFormsService.findAll", () => {
    it("returns each form with its lines and the category counts, in a fixed number of queries", async () => {
      formsForList = [form(), form({ id: "f-2", name: "Schedule A" })];
      linesForList = [
        line(),
        line({ id: "l-2", lineNumber: null, name: "Totals" }),
        line({ id: "l-3", taxFormId: "f-2", lineNumber: "1" }),
      ];
      manager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("tax_form_line_id AS id")
            ? [{ id: "l-1", n: 2 }]
            : [{ id: "f-1", n: 3 }],
        ),
      );

      const result = await forms.findAll(USER);

      expect(result).toEqual([
        expect.objectContaining({
          id: "f-1",
          categoryCount: 3,
          lines: [
            expect.objectContaining({ id: "l-1", categoryCount: 2 }),
            expect.objectContaining({ id: "l-2", categoryCount: 0 }),
          ],
        }),
        expect.objectContaining({
          id: "f-2",
          categoryCount: 0,
          lines: [expect.objectContaining({ id: "l-3" })],
        }),
      ]);
      expect(manager.query).toHaveBeenCalledTimes(2);
    });

    it("orders lines numerically, a line with no number last", async () => {
      formsForList = [form()];
      linesForList = [
        line({ id: "l-104", lineNumber: "104" }),
        line({ id: "l-none", lineNumber: null, name: "Totals" }),
        line({ id: "l-2", lineNumber: "2" }),
        line({ id: "l-127", lineNumber: "127" }),
        line({ id: "l-10", lineNumber: "10" }),
      ];

      const result = await forms.findAll(USER);

      expect(result[0].lines.map((l) => l.lineNumber)).toEqual([
        "2",
        "10",
        "104",
        "127",
        null,
      ]);
    });

    it("returns nothing, and reads no lines, when no form matches", async () => {
      await expect(forms.findAll(USER, "zzz")).resolves.toEqual([]);
      expect(manager.query).not.toHaveBeenCalled();
    });

    it("matches name, line name and line number with a parameterized ILIKE, escaping wildcards", async () => {
      await forms.findAll(USER, " 10_4%00 ");
      const [clause, params] = qb.andWhere.mock.calls[0];
      expect(clause).toMatch(/f\.name ILIKE :pattern/);
      expect(clause).toMatch(/l\.name ILIKE :pattern/);
      expect(clause).toMatch(/l\.line_number ILIKE :pattern/);
      expect(clause).not.toContain("10_4");
      expect(params).toEqual({ pattern: "%10\\_4\\%00%" });
    });

    it("keeps only the matching lines of a form matched through them, all lines of one matched by name", async () => {
      formsForList = [form(), form({ id: "f-2", name: "Rent receipts" })];
      linesForList = [
        line({ name: "Rent paid", lineNumber: "6" }),
        line({ id: "l-2", name: "Other income", lineNumber: "10400" }),
        line({ id: "l-3", taxFormId: "f-2", name: "Totals", lineNumber: "1" }),
      ];

      const result = await forms.findAll(USER, "rent");

      expect(result[0].lines.map((l) => l.id)).toEqual(["l-1"]);
      expect(result[1].lines.map((l) => l.id)).toEqual(["l-3"]);
    });

    it("matches a line number case-insensitively", async () => {
      formsForList = [form()];
      linesForList = [
        line({ lineNumber: "1A", name: "A" }),
        line({ id: "l-2", lineNumber: "2", name: "B" }),
      ];
      const result = await forms.findAll(USER, "1a");
      expect(result[0].lines.map((l) => l.id)).toEqual(["l-1"]);
    });
  });

  describe("TaxFormsService writes", () => {
    it("creates a form, nulling the optional fields", async () => {
      const saved = await forms.create(USER, { name: "T1" });
      expect(saved).toEqual(
        expect.objectContaining({
          userId: USER,
          name: "T1",
          description: null,
          jurisdiction: null,
          externalRef: null,
        }),
      );
    });

    it("creates the lines given with a form under it, in the form's transaction", async () => {
      const saved = await forms.create(USER, { name: "Schedule A" }, [
        { name: "Medical", lineNumber: "1" },
        { name: "Gifts" },
      ]);
      expect(saved.id).toBe("f-new");
      expect(lineRepo.save).toHaveBeenCalledTimes(2);
      expect(lineRepo.save).toHaveBeenNthCalledWith(1, {
        userId: USER,
        taxFormId: "f-new",
        name: "Medical",
        lineNumber: "1",
        externalRef: null,
      });
      expect(lineRepo.save).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ name: "Gifts", lineNumber: null }),
      );
    });

    it("answers 409 for a line the unique index refuses, so the form rolls back with it", async () => {
      lineRepo.save.mockRejectedValue(
        uniqueViolation(TAX_FORM_LINE_UNIQUE_INDEX),
      );
      await expect(
        forms.create(USER, { name: "Schedule A" }, [{ name: "Medical" }]),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("rethrows any other line save error", async () => {
      lineRepo.save.mockRejectedValue(new Error("boom"));
      await expect(
        forms.create(USER, { name: "Schedule A" }, [{ name: "Medical" }]),
      ).rejects.toThrow("boom");
    });

    it("answers 409 for a duplicate name found by the pre-check", async () => {
      conflicting = form();
      await expect(
        forms.create(USER, { name: "t1 general" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(formRepo.save).not.toHaveBeenCalled();
    });

    it("answers 409 when a concurrent create loses on the unique index", async () => {
      formRepo.save.mockRejectedValue(
        uniqueViolation(TAX_FORM_NAME_UNIQUE_INDEX),
      );
      await expect(forms.create(USER, { name: "T1" })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("rethrows any other save error", async () => {
      formRepo.save.mockRejectedValue(new Error("boom"));
      await expect(forms.create(USER, { name: "T1" })).rejects.toThrow("boom");
    });

    it("updates under a row lock and refuses a taken name", async () => {
      formRepo.findOne.mockResolvedValue(form());
      conflicting = form({ id: "f-2" });
      await expect(
        forms.update(USER, "f-1", { name: "Schedule A" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(formRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
      );
    });

    it("updates the sent fields only, and clears one with null", async () => {
      formRepo.findOne.mockResolvedValue(form({ description: "x" }));
      const saved = await forms.update(USER, "f-1", {
        description: null,
        jurisdiction: "US",
      });
      expect(saved).toEqual(
        expect.objectContaining({
          name: "T1 General",
          description: null,
          jurisdiction: "US",
        }),
      );
    });

    it("404s a form that is not the caller's", async () => {
      await expect(
        forms.update(USER, "f-9", { name: "X" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(forms.findOne(USER, "f-9")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(forms.remove(USER, "f-9")).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe("TaxFormsService.remove", () => {
    beforeEach(() => formRepo.findOne.mockResolvedValue(form()));

    it("deletes an unused form", async () => {
      manager.query.mockResolvedValue([{ n: 0 }]);
      await expect(forms.remove(USER, "f-1")).resolves.toEqual({
        categoriesCleared: 0,
      });
      expect(formRepo.delete).toHaveBeenCalledWith({ id: "f-1", userId: USER });
    });

    it("locks the form row before it counts, then answers 409 with the count", async () => {
      manager.query.mockResolvedValue([{ n: 3 }]);
      const error = await forms.remove(USER, "f-1").catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.message).toContain("3");
      expect(formRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
      );
      expect(formRepo.delete).not.toHaveBeenCalled();
    });

    it("deletes anyway with clearReferences and reports how many categories lost it", async () => {
      manager.query.mockResolvedValue([{ n: 3 }]);
      await expect(forms.remove(USER, "f-1", true)).resolves.toEqual({
        categoriesCleared: 3,
      });
      expect(formRepo.delete).toHaveBeenCalled();
    });

    it("refuses, deleting nothing, when more categories use the form than the card showed", async () => {
      manager.query.mockResolvedValue([{ n: 5 }]);
      const error = await forms.remove(USER, "f-1", true, 2).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.message).toContain("5");
      expect(error.message).toContain("2");
      expect(formRepo.delete).not.toHaveBeenCalled();
    });

    it("deletes when no more categories use the form than the card showed", async () => {
      manager.query.mockResolvedValue([{ n: 1 }]);
      await expect(forms.remove(USER, "f-1", true, 2)).resolves.toEqual({
        categoriesCleared: 1,
      });
      expect(formRepo.delete).toHaveBeenCalled();
    });
  });

  describe("TaxFormLinesService", () => {
    it("lists a form's lines with category counts", async () => {
      formRepo.findOne.mockResolvedValue(form());
      linesForList = [
        line({ lineNumber: null, name: "Zed" }),
        line({ id: "l-2", lineNumber: "2" }),
      ];
      manager.query.mockResolvedValue([{ id: "l-2", n: 4 }]);
      const result = await lines.findAll(USER, "f-1");
      expect(result.map((l) => [l.id, l.categoryCount])).toEqual([
        ["l-2", 4],
        ["l-1", 0],
      ]);
    });

    it("orders a form's lines numerically, a line with no number last", async () => {
      formRepo.findOne.mockResolvedValue(form());
      linesForList = [
        line({ id: "l-127", lineNumber: "127" }),
        line({ id: "l-none", lineNumber: null, name: "Totals" }),
        line({ id: "l-10", lineNumber: "10" }),
        line({ id: "l-2", lineNumber: "2" }),
        line({ id: "l-104", lineNumber: "104" }),
      ];
      const result = await lines.findAll(USER, "f-1");
      expect(result.map((l) => l.lineNumber)).toEqual([
        "2",
        "10",
        "104",
        "127",
        null,
      ]);
    });

    it("404s the lines of a form that is not the caller's", async () => {
      await expect(lines.findAll(USER, "f-9")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        lines.create(USER, "f-9", { name: "X" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lineRepo.save).not.toHaveBeenCalled();
    });

    it("creates a line under the form, locking the form", async () => {
      formRepo.findOne.mockResolvedValue(form());
      const saved = await lines.create(USER, "f-1", {
        name: "Rent",
        lineNumber: "6",
      });
      expect(saved).toEqual(
        expect.objectContaining({
          userId: USER,
          taxFormId: "f-1",
          name: "Rent",
          lineNumber: "6",
          externalRef: null,
        }),
      );
      expect(formRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_read" } }),
      );
    });

    it("answers 409 for a duplicate number and name", async () => {
      formRepo.findOne.mockResolvedValue(form());
      conflicting = line();
      await expect(
        lines.create(USER, "f-1", {
          name: "other income",
          lineNumber: "10400",
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      formRepo.findOne.mockResolvedValue(form());
      conflicting = null;
      lineRepo.save.mockRejectedValue(
        uniqueViolation(TAX_FORM_LINE_UNIQUE_INDEX),
      );
      await expect(
        lines.create(USER, "f-1", { name: "X" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("updates a line, checking the pair only when it changes", async () => {
      lineRepo.findOne.mockResolvedValue(line());
      const saved = await lines.update(USER, "f-1", "l-1", {
        externalRef: "TXF:460",
      });
      expect(saved.externalRef).toBe("TXF:460");
      expect(qb.getOne).not.toHaveBeenCalled();

      lineRepo.findOne.mockResolvedValue(line());
      conflicting = line({ id: "l-2" });
      await expect(
        lines.update(USER, "f-1", "l-1", { lineNumber: null }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("404s a line of another form", async () => {
      await expect(
        lines.update(USER, "f-1", "l-9", { name: "X" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(lines.findOne(USER, "f-1", "l-9")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(lineRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "l-9", taxFormId: "f-1", userId: USER },
        }),
      );
    });

    it("refuses a delete of a line in use with the count, unless clearReferences", async () => {
      lineRepo.findOne.mockResolvedValue(line());
      manager.query.mockResolvedValue([{ n: 2 }]);
      const error = await lines.remove(USER, "f-1", "l-1").catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.message).toContain("2");
      expect(lineRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
      );
      expect(lineRepo.delete).not.toHaveBeenCalled();

      await expect(lines.remove(USER, "f-1", "l-1", true)).resolves.toEqual({
        categoriesCleared: 2,
      });
      expect(lineRepo.delete).toHaveBeenCalledWith({ id: "l-1", userId: USER });
    });

    it("refuses a line delete that would clear more categories than the card showed", async () => {
      lineRepo.findOne.mockResolvedValue(line());
      manager.query.mockResolvedValue([{ n: 3 }]);
      await expect(
        lines.remove(USER, "f-1", "l-1", true, 1),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(lineRepo.delete).not.toHaveBeenCalled();
    });
  });
});
