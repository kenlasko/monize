import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import {
  LLM_TAX_FORMS_MAX,
  TaxFormToolPrepService,
} from "./tax-form-tool-prep.service";
import { taxFormCommitRow, taxFormPreviewRow } from "./tax-form-tool.types";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("TaxFormToolPrepService", () => {
  const userId = "user-1";
  const form = (id: string, name: string, extra: Partial<TaxForm> = {}) =>
    ({
      id,
      userId,
      name,
      description: null,
      jurisdiction: null,
      ...extra,
    }) as TaxForm;
  const line = (
    id: string,
    taxFormId: string,
    lineNumber: string | null,
    name: string,
  ) => ({ id, userId, taxFormId, lineNumber, name }) as TaxFormLine;

  const t1 = form("form-t1", "T1 General", { jurisdiction: "CA" });
  const schA = form("form-a", "Schedule A");
  const medical = line("line-med", "form-t1", "33099", "Medical expenses");
  const donations = line("line-don", "form-t1", "34900", "Donations");
  const otherA = line("line-o1", "form-t1", "10400", "Other");
  const otherB = line("line-o2", "form-t1", "13000", "Other");

  let service: TaxFormToolPrepService;
  let formRepo: Record<string, jest.Mock>;
  let lineRepo: Record<string, jest.Mock>;
  let query: jest.Mock;
  let taxFormsService: { findAll: jest.Mock };

  beforeEach(() => {
    let wanted = "";
    const qb: Record<string, jest.Mock> = {};
    qb.where = jest.fn(() => qb);
    qb.andWhere = jest.fn((_sql: string, params: { name: string }) => {
      wanted = params.name;
      return qb;
    });
    qb.getOne = jest.fn(
      async () =>
        [t1, schA].find((f) => f.name.toLowerCase() === wanted.toLowerCase()) ??
        null,
    );
    formRepo = {
      createQueryBuilder: jest.fn(() => qb),
      find: jest.fn().mockResolvedValue([t1, schA]),
    };
    lineRepo = {
      find: jest.fn(async ({ where }: { where: { taxFormId: string } }) =>
        [medical, donations, otherA, otherB].filter(
          (l) => l.taxFormId === where.taxFormId,
        ),
      ),
      count: jest.fn().mockResolvedValue(4),
    };
    const mocks = createScopedDbMocks([
      [TaxForm, formRepo],
      [TaxFormLine, lineRepo],
    ]);
    query = mocks.manager.query;
    query.mockResolvedValue([{ categories: 2, kinds: 1 }]);
    taxFormsService = { findAll: jest.fn() };
    service = new TaxFormToolPrepService(
      mocks.dataSource as never,
      taxFormsService as never,
    );
  });

  describe("forms", () => {
    it("previews a new form with its lines, trimmed and stripped of markup", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          form: " Schedule <B> ",
          description: "",
          jurisdiction: "US",
          lines: [{ name: "Interest", lineNumber: "1" }, { name: "Dividends" }],
        }),
      ).resolves.toEqual({
        type: "create_tax_form",
        name: "Schedule B",
        description: null,
        jurisdiction: "US",
        lines: [
          { name: "Interest", lineNumber: "1" },
          { name: "Dividends", lineNumber: null },
        ],
      });
    });

    it("refuses a form name the user has, however it is spelled", async () => {
      await expect(
        service.prepareOne(userId, "create", { form: "t1 general" }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses two lines of a new form with the same number and name", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          form: "Schedule B",
          lines: [
            { name: "Interest", lineNumber: "1" },
            { name: "INTEREST", lineNumber: "1" },
          ],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("carries only what a form edit changes", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "t1 general",
          newName: "T1",
          jurisdiction: "CA",
          description: "Federal return",
        }),
      ).resolves.toEqual({
        type: "update_tax_form",
        taxFormId: "form-t1",
        currentName: "T1 General",
        name: "T1",
        description: "Federal return",
      });
    });

    it("clears a jurisdiction with an empty string", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          jurisdiction: "",
        }),
      ).resolves.toEqual({
        type: "update_tax_form",
        taxFormId: "form-t1",
        currentName: "T1 General",
        jurisdiction: null,
      });
    });

    it("refuses an edit that changes nothing", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          newName: "T1 General",
          jurisdiction: "CA",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a rename onto another form's name", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          newName: "schedule a",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses an unknown form with the closest names", async () => {
      await expect(
        service.prepareOne(userId, "delete", { form: "T1 Generl" }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.prepareOne(userId, "delete", { form: "T1 Generl" }),
      ).rejects.toThrow(/T1 General/);
    });

    it("counts the lines, categories and retirement plan kinds a form deletion takes with it", async () => {
      await expect(
        service.prepareOne(userId, "delete", { form: "T1 General" }),
      ).resolves.toEqual({
        type: "delete_tax_form",
        taxFormId: "form-t1",
        name: "T1 General",
        lineCount: 4,
        categoryCount: 2,
        retirementKindCount: 1,
      });
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("tax_form_id = $2"),
        [userId, "form-t1"],
      );
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("FROM retirement_plan_kinds"),
        [userId, "form-t1"],
      );
    });

    it("counts a form only retirement plan kinds use, and signs both counts on the card", async () => {
      query.mockResolvedValue([{ categories: 0, kinds: 3 }]);
      const preview = await service.prepareOne(userId, "delete", {
        form: "T1 General",
      });
      expect(preview).toMatchObject({
        categoryCount: 0,
        retirementKindCount: 3,
      });
      expect(taxFormCommitRow(preview)).toEqual({
        taxFormId: "form-t1",
        expectedCategoryCount: 0,
        expectedRetirementKindCount: 3,
      });
      expect(taxFormPreviewRow(preview)).toMatchObject({
        taxFormCategoryCount: 0,
        taxFormRetirementKindCount: 3,
      });
    });
  });

  describe("lines", () => {
    it("previews a new line of the named form", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          form: "T1 General",
          line: "Tuition",
          lineNumber: "32300",
        }),
      ).resolves.toEqual({
        type: "create_tax_form_line",
        taxFormId: "form-t1",
        formName: "T1 General",
        name: "Tuition",
        lineNumber: "32300",
      });
    });

    it("refuses a new line name longer than the REST DTO accepts", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          form: "T1 General",
          line: "x".repeat(256),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("finds a line typed with the markup its stored name was stripped of", async () => {
      await expect(
        service.prepareOne(userId, "delete", {
          form: "<T1> General",
          line: "<Donations>",
        }),
      ).resolves.toMatchObject({ lineId: "line-don" });
    });

    it("refuses a line the form already has", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          form: "T1 General",
          line: "medical expenses",
          lineNumber: "33099",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("finds a line by its number and edits only what changes", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          line: "33099",
          newName: "Medical",
          lineNumber: "33099",
        }),
      ).resolves.toEqual({
        type: "update_tax_form_line",
        taxFormId: "form-t1",
        formName: "T1 General",
        lineId: "line-med",
        currentName: "Medical expenses",
        currentLineNumber: "33099",
        name: "Medical",
      });
    });

    it("clears a line number with an empty string", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          line: "Donations",
          lineNumber: "",
        }),
      ).resolves.toMatchObject({ lineId: "line-don", lineNumber: null });
    });

    it("refuses a name that matches two lines, naming both", async () => {
      const attempt = service.prepareOne(userId, "delete", {
        form: "T1 General",
        line: "Other",
      });
      await expect(attempt).rejects.toThrow(BadRequestException);
      await expect(
        service.prepareOne(userId, "delete", {
          form: "T1 General",
          line: "Other",
        }),
      ).rejects.toThrow(/10400 Other, 13000 Other/);
    });

    it("tells two lines apart by 'number name'", async () => {
      await expect(
        service.prepareOne(userId, "delete", {
          form: "T1 General",
          line: "13000 other",
        }),
      ).resolves.toEqual({
        type: "delete_tax_form_line",
        taxFormId: "form-t1",
        formName: "T1 General",
        lineId: "line-o2",
        name: "Other",
        lineNumber: "13000",
        categoryCount: 2,
        retirementKindCount: 1,
      });
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("tax_form_line_id = $2"),
        [userId, "line-o2"],
      );
    });

    it("refuses an edit that would duplicate another line", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          line: "10400 Other",
          lineNumber: "13000",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses an unknown line with the closest ones", async () => {
      await expect(
        service.prepareOne(userId, "delete", {
          form: "T1 General",
          line: "Donation",
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("refuses a line edit that changes nothing", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          form: "T1 General",
          line: "Donations",
          newName: "Donations",
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("prepareMany", () => {
    it("skips a row naming a line an earlier row acts on, keeping the others", async () => {
      const result = await service.prepareMany(userId, "delete", [
        { form: "T1 General", line: "Donations" },
        { form: "T1 General", line: "34900" },
        { form: "T1 General", line: "Nope" },
        { form: "T1 General", line: "33099" },
      ]);
      expect(result.okIndex).toEqual([0, 3]);
      expect(result.okRows).toEqual([
        {
          taxFormId: "form-t1",
          lineId: "line-don",
          expectedCategoryCount: 2,
          expectedRetirementKindCount: 1,
        },
        {
          taxFormId: "form-t1",
          lineId: "line-med",
          expectedCategoryCount: 2,
          expectedRetirementKindCount: 1,
        },
      ]);
      expect(result.skipped.map((s) => s.index)).toEqual([1, 2]);
      expect(result.previewRows.map((r) => r.status)).toEqual([
        "ok",
        "error",
        "error",
        "ok",
      ]);
    });

    it("lets a row take a form name an earlier row renames away", async () => {
      const result = await service.prepareMany(userId, "update", [
        { form: "T1 General", newName: "T1 Old" },
        { form: "Schedule A", newName: "t1 general" },
      ]);
      expect(result.skipped).toEqual([]);
      expect(result.okRows).toEqual([
        { taxFormId: "form-t1", name: "T1 Old" },
        { taxFormId: "form-a", name: "t1 general" },
      ]);
    });

    it("still refuses a name a later row is the one to free, since the batch commits in order", async () => {
      const result = await service.prepareMany(userId, "update", [
        { form: "Schedule A", newName: "T1 General" },
        { form: "T1 General", newName: "T1 Old" },
      ]);
      expect(result.okIndex).toEqual([1]);
      expect(result.skipped.map((s) => s.index)).toEqual([0]);
    });

    it("does not free a name an earlier row only changes the case of", async () => {
      const result = await service.prepareMany(userId, "update", [
        { form: "T1 General", newName: "T1 GENERAL" },
        { form: "Schedule A", newName: "t1 general" },
      ]);
      expect(result.okIndex).toEqual([0]);
      expect(result.skipped.map((s) => s.index)).toEqual([1]);
    });

    it("lets a line take the number and name an earlier row moves away from", async () => {
      const result = await service.prepareMany(userId, "update", [
        { form: "T1 General", line: "Donations", lineNumber: "34901" },
        {
          form: "T1 General",
          line: "Medical expenses",
          newName: "Donations",
          lineNumber: "34900",
        },
      ]);
      expect(result.skipped).toEqual([]);
      expect(result.okIndex).toEqual([0, 1]);
    });

    it("skips a second new form of the same name", async () => {
      const result = await service.prepareMany(userId, "create", [
        { form: "Schedule B" },
        { form: "schedule b" },
      ]);
      expect(result.okIndex).toEqual([0]);
      expect(result.skipped).toHaveLength(1);
    });
  });

  describe("list", () => {
    it("reads the forms with their lines and counts, without ids", async () => {
      taxFormsService.findAll.mockResolvedValue([
        {
          id: "form-t1",
          name: "T1 General",
          description: null,
          jurisdiction: "CA",
          externalRef: null,
          createdAt: new Date(),
          categoryCount: 3,
          retirementKindCount: 1,
          lines: [
            {
              id: "line-med",
              taxFormId: "form-t1",
              lineNumber: "33099",
              name: "Medical expenses",
              externalRef: null,
              createdAt: new Date(),
              categoryCount: 1,
              retirementKindCount: 0,
            },
          ],
        },
      ]);
      await expect(service.list(userId, "med")).resolves.toEqual({
        forms: [
          {
            name: "T1 General",
            description: null,
            jurisdiction: "CA",
            categoryCount: 3,
            retirementKindCount: 1,
            lines: [
              {
                lineNumber: "33099",
                name: "Medical expenses",
                categoryCount: 1,
                retirementKindCount: 0,
              },
            ],
          },
        ],
        total: 1,
        truncated: false,
      });
      expect(taxFormsService.findAll).toHaveBeenCalledWith(userId, "med");
    });

    it("caps the forms and says so", async () => {
      taxFormsService.findAll.mockResolvedValue(
        Array.from({ length: LLM_TAX_FORMS_MAX + 1 }, (_, i) => ({
          id: `f${i}`,
          name: `Form ${i}`,
          description: null,
          jurisdiction: null,
          categoryCount: 0,
          retirementKindCount: 0,
          lines: [],
        })),
      );
      const result = await service.list(userId);
      expect(result.forms).toHaveLength(LLM_TAX_FORMS_MAX);
      expect(result).toMatchObject({
        total: LLM_TAX_FORMS_MAX + 1,
        truncated: true,
      });
    });
  });
});
