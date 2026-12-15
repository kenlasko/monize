import { BadRequestException, NotFoundException } from "@nestjs/common";
import { CategoryTaxLineToolPrepService } from "./category-tax-line-tool-prep.service";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { Category } from "../categories/entities/category.entity";
import { CategoryTaxLine } from "../categories/entities/category-tax-line.entity";
import { Tag } from "../tags/entities/tag.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

const mockT1 = { id: "form-t1", userId: "user-1", name: "T1 General" };
const mockMedical = {
  id: "line-med",
  userId: "user-1",
  taxFormId: "form-t1",
  lineNumber: "33099",
  name: "Medical expenses",
};

// The form and line lookups are `manage_tax_forms`' own, tested there.
jest.mock("./tax-form-name-resolution", () => ({
  resolveTaxFormByName: jest.fn(
    async (_m: unknown, _u: unknown, raw: string) => {
      if (raw.toLowerCase() === "t1 general") return mockT1;
      throw new NotFoundException(`Unknown tax form: ${raw}.`);
    },
  ),
  taxFormLinesOf: jest.fn(async () => [mockMedical]),
  resolveTaxFormLine: jest.fn(
    (_form: unknown, _lines: unknown, raw: string) => {
      if (["33099", "medical expenses"].includes(raw.toLowerCase())) {
        return mockMedical;
      }
      throw new NotFoundException(`T1 General has no line "${raw}".`);
    },
  ),
}));

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * `manage_category_tax_lines`' door (issue #3021): a category's lines read
 * by name, and a write prepared as the whole list it leaves, refused before
 * any card when it cannot be written.
 */
describe("CategoryTaxLineToolPrepService", () => {
  const userId = "user-1";
  const t1 = { id: "form-t1", userId, name: "T1 General" } as TaxForm;
  const medical = {
    id: "line-med",
    userId,
    taxFormId: "form-t1",
    lineNumber: "33099",
    name: "Medical expenses",
  } as TaxFormLine;
  const categories = [
    { id: "c-health", userId, name: "Health", parentId: null },
    { id: "c-dental", userId, name: "Dental", parentId: "c-health" },
    { id: "c-dental-2", userId, name: "Dental", parentId: "c-other" },
    { id: "c-other", userId, name: "Other", parentId: null },
  ].map((c) => ({
    taxInclude: true,
    taxTreatment: "CREDIT",
    taxPercentage: null,
    categoryType: "expense",
    ...c,
  }));
  const tags = [
    { id: "tag-family", userId, name: "Family" },
    { id: "tag-kids", userId, name: "Kids" },
  ];

  let payees: Array<{ id: string; name: string }>;
  let payeeQueries: string[];

  let stored: Array<Record<string, unknown>>;
  let service: CategoryTaxLineToolPrepService;

  beforeEach(() => {
    stored = [];
    payees = [
      { id: "p-clinic", name: "Smile Clinic" },
      { id: "p-pharm", name: "Pharmacy" },
    ];
    payeeQueries = [];
    const mocks = createScopedDbMocks([
      [Category, { find: jest.fn().mockResolvedValue(categories) }],
      [Tag, { find: jest.fn().mockResolvedValue(tags) }],
      [TaxForm, { find: jest.fn().mockResolvedValue([t1]) }],
      [TaxFormLine, { find: jest.fn().mockResolvedValue([medical]) }],
      [CategoryTaxLine, { find: jest.fn(async () => stored) }],
    ]);
    // Payees are read by id (the links' names), by lower-cased name (the
    // request's), and in full only for an unknown name's suggestion.
    mocks.manager.query.mockImplementation(
      async (sql: string, params: unknown[]) => {
        payeeQueries.push(sql);
        if (sql.includes("id = ANY")) {
          const ids = params[1] as string[];
          return payees.filter((p) => ids.includes(p.id));
        }
        if (sql.includes("lower(name) = ANY")) {
          const lowered = params[1] as string[];
          return payees.filter((p) => lowered.includes(p.name.toLowerCase()));
        }
        if (sql.includes("SELECT name FROM payees")) return payees;
        return [];
      },
    );
    service = new CategoryTaxLineToolPrepService(mocks.dataSource as never);
  });

  const storedLink = (over: Record<string, unknown> = {}) => ({
    id: "link-1",
    categoryId: "c-dental",
    taxFormId: "form-t1",
    taxFormLineId: "line-med",
    taxFormCopy: null,
    requiredTags: [{ tagId: "tag-family" }],
    payees: [],
    ...over,
  });

  it("lists a category's lines by name, with the tags each requires", async () => {
    stored = [storedLink()];
    await expect(service.list(userId, "Health: Dental")).resolves.toEqual({
      category: "Health: Dental",
      taxInclude: true,
      treatment: "CREDIT",
      lines: [
        {
          form: "T1 General",
          line: "33099 Medical expenses",
          copy: null,
          requiredTags: ["Family"],
          treatment: null,
          percentage: null,
          payeeMode: "any",
          payees: [],
        },
      ],
    });
  });

  it("refuses a name that matches two categories, listing both", async () => {
    await expect(service.list(userId, "Dental")).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.list(userId, "Dental")).rejects.toThrow(
      /Health: Dental.*Other: Dental|Other: Dental.*Health: Dental/,
    );
  });

  it("refuses an unknown category", async () => {
    await expect(service.list(userId, "Groceries")).rejects.toThrow(
      NotFoundException,
    );
  });

  it("adds a line with its required tags, signing the list it read", async () => {
    const preview = await service.prepare(userId, "add", {
      category: "Health: Dental",
      form: "T1 General",
      line: "33099",
      requiredTags: ["kids", "Family"],
    });
    expect(preview).toMatchObject({
      categoryId: "c-dental",
      categoryName: "Health: Dental",
      op: "add",
      expectedTaxLines: [],
      taxLines: [
        {
          taxFormId: "form-t1",
          taxFormLineId: "line-med",
          taxFormCopy: null,
          requiredTagIds: ["tag-family", "tag-kids"],
        },
      ],
      display: {
        taxFormName: "T1 General",
        taxLineLabel: "33099 Medical expenses",
        requiredTagNames: ["Family", "Kids"],
      },
    });
  });

  it("refuses an unknown tag, naming the closest", async () => {
    await expect(
      service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        requiredTags: ["Famly"],
      }),
    ).rejects.toThrow(/Family/);
  });

  it("refuses adding a line the category is already on", async () => {
    stored = [storedLink()];
    await expect(
      service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        line: "Medical expenses",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("edits the tags of a line, showing what they were", async () => {
    stored = [storedLink()];
    const preview = await service.prepare(userId, "update", {
      category: "Health: Dental",
      form: "T1 General",
      line: "33099",
      requiredTags: [],
    });
    expect(preview.expectedTaxLines[0].requiredTagIds).toEqual(["tag-family"]);
    expect(preview.taxLines[0].requiredTagIds).toEqual([]);
    expect(preview.display).toMatchObject({
      requiredTagNames: [],
      previousRequiredTagNames: ["Family"],
    });
    expect(preview.display.previousTaxFormCopy).toBeUndefined();
  });

  it("keeps the tags when an update changes only the copy", async () => {
    stored = [storedLink()];
    const preview = await service.prepare(userId, "update", {
      category: "Health: Dental",
      form: "T1 General",
      line: "33099",
      newCopy: "2",
    });
    expect(preview.taxLines[0]).toMatchObject({
      taxFormCopy: "2",
      requiredTagIds: ["tag-family"],
    });
    expect(preview.display).toMatchObject({
      taxFormCopy: "2",
      previousTaxFormCopy: null,
    });
  });

  it("refuses an update that changes nothing", async () => {
    stored = [storedLink()];
    await expect(
      service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        requiredTags: ["Family"],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("refuses to edit or remove a line the category is not on", async () => {
    for (const op of ["update", "remove"] as const) {
      await expect(
        service.prepare(userId, op, {
          category: "Health: Dental",
          form: "T1 General",
          requiredTags: op === "update" ? ["Kids"] : undefined,
        }),
      ).rejects.toThrow(NotFoundException);
    }
  });

  it("removes one line and keeps the others in order", async () => {
    stored = [
      storedLink({ id: "a", taxFormLineId: null, requiredTags: [] }),
      storedLink({ id: "b" }),
    ];
    const preview = await service.prepare(userId, "remove", {
      category: "Health: Dental",
      form: "T1 General",
    });
    expect(preview.taxLines).toEqual([
      {
        taxFormId: "form-t1",
        taxFormLineId: "line-med",
        taxFormCopy: null,
        payeeMode: "any",
        payeeIds: [],
        requiredTagIds: ["tag-family"],
        taxTreatment: null,
        taxPercentage: null,
      },
    ]);
  });

  describe("a line's own treatment (issue #3047)", () => {
    it("starts an added line with the category's treatment", async () => {
      const preview = await service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
      });
      expect(preview.taxLines[0]).toMatchObject({
        taxTreatment: "CREDIT",
        taxPercentage: null,
      });
      expect(preview.display).toMatchObject({
        lineTaxTreatment: "CREDIT",
        lineTaxPercentage: null,
      });
    });

    it("adds a line with the treatment and percentage given", async () => {
      const preview = await service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
      });
      expect(preview.taxLines[0]).toMatchObject({
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
      });
    });

    it("edits only the treatment, naming the old one on the card", async () => {
      stored = [
        storedLink({ taxTreatment: "DEDUCTIBLE", taxPercentage: "30.00" }),
      ];
      const preview = await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        taxTreatment: "INFORMATIONAL",
      });
      expect(preview.taxLines[0]).toMatchObject({
        taxTreatment: "INFORMATIONAL",
        // A percentage the new treatment takes none of is dropped (CT-3).
        taxPercentage: null,
        requiredTagIds: ["tag-family"],
      });
      expect(preview.display).toMatchObject({
        lineTaxTreatment: "INFORMATIONAL",
        lineTaxPercentage: null,
        previousLineTaxTreatment: "DEDUCTIBLE",
        previousLineTaxPercentage: 30,
      });
    });

    it("claims a percentage alone on a line that follows its category under the category's treatment", async () => {
      stored = [storedLink({ taxTreatment: null })];
      const preview = await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        taxPercentage: 40,
      });
      expect(preview.taxLines[0]).toMatchObject({
        taxTreatment: "CREDIT",
        taxPercentage: 40,
      });
    });

    it("makes a line follow the category with an empty treatment", async () => {
      stored = [storedLink({ taxTreatment: "DEDUCTIBLE" })];
      const preview = await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        taxTreatment: "",
      });
      expect(preview.taxLines[0].taxTreatment).toBeNull();
    });

    it("refuses a treatment the category's type does not take", async () => {
      await expect(
        service.prepare(userId, "add", {
          category: "Health: Dental",
          form: "T1 General",
          line: "33099",
          taxTreatment: "TAXABLE_INCOME",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a percentage beside a treatment that takes none", async () => {
      await expect(
        service.prepare(userId, "add", {
          category: "Health: Dental",
          form: "T1 General",
          line: "33099",
          taxTreatment: "TAX_PAID",
          taxPercentage: 50,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses an edit that changes nothing, treatment included", async () => {
      stored = [storedLink({ taxTreatment: "CREDIT" })];
      await expect(
        service.prepare(userId, "update", {
          category: "Health: Dental",
          form: "T1 General",
          line: "33099",
          taxTreatment: "CREDIT",
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("payees (#3044)", () => {
    it("adds a line counting only some payees, by name", async () => {
      const preview = await service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        payeeMode: "only",
        payees: ["pharmacy", "Smile Clinic"],
      });
      expect(preview.taxLines[0]).toMatchObject({
        payeeMode: "only",
        payeeIds: ["p-clinic", "p-pharm"],
      });
      expect(preview.display).toMatchObject({
        payeeMode: "only",
        payeeNames: ["Pharmacy", "Smile Clinic"],
      });
    });

    it("reads only the payees named, never the whole list, on a list or a write", async () => {
      stored = [
        storedLink({ payees: [{ payeeId: "p-pharm", excluded: false }] }),
      ];
      await service.list(userId, "Health: Dental");
      await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        payees: ["Smile Clinic"],
      });
      expect(payeeQueries.length).toBeGreaterThan(0);
      expect(
        payeeQueries.filter((sql) => sql.includes("SELECT name FROM payees")),
      ).toEqual([]);
    });

    it("takes the payee written exactly when two differ only in capitals", async () => {
      payees = [
        ...payees,
        { id: "p-acme-upper", name: "ACME" },
        { id: "p-acme", name: "Acme" },
      ];
      const preview = await service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        payeeMode: "only",
        payees: ["Acme"],
      });
      expect(preview.taxLines[0]).toMatchObject({ payeeIds: ["p-acme"] });
      expect(preview.display).toMatchObject({ payeeNames: ["Acme"] });
    });

    it("refuses a name matching two payees apart from capitals, naming both", async () => {
      payees = [
        ...payees,
        { id: "p-acme-upper", name: "ACME" },
        { id: "p-acme", name: "Acme" },
      ];
      const attempt = service.prepare(userId, "add", {
        category: "Health: Dental",
        form: "T1 General",
        payeeMode: "only",
        payees: ["acme"],
      });
      await expect(attempt).rejects.toThrow(BadRequestException);
      await expect(
        service.prepare(userId, "add", {
          category: "Health: Dental",
          form: "T1 General",
          payeeMode: "only",
          payees: ["acme"],
        }),
      ).rejects.toThrow(/"Acme", "ACME"|"ACME", "Acme"/);
    });

    it("refuses an unknown payee, naming the closest", async () => {
      await expect(
        service.prepare(userId, "add", {
          category: "Health: Dental",
          form: "T1 General",
          payeeMode: "except",
          payees: ["Pharmacey"],
        }),
      ).rejects.toThrow(/Pharmacy/);
    });

    it("refuses only or except with no payee", async () => {
      await expect(
        service.prepare(userId, "add", {
          category: "Health: Dental",
          form: "T1 General",
          payeeMode: "only",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("switches a line from only to except, keeping its payees, and shows what it was", async () => {
      stored = [
        storedLink({ payees: [{ payeeId: "p-clinic", excluded: false }] }),
      ];
      const preview = await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        payeeMode: "except",
      });
      expect(preview.taxLines[0]).toMatchObject({
        payeeMode: "except",
        payeeIds: ["p-clinic"],
        requiredTagIds: ["tag-family"],
      });
      expect(preview.display).toMatchObject({
        payeeMode: "except",
        payeeNames: ["Smile Clinic"],
        previousPayeeMode: "only",
        previousPayeeNames: ["Smile Clinic"],
      });
    });

    it("clears the rule with any, and refuses an update that leaves it as it was", async () => {
      stored = [
        storedLink({ payees: [{ payeeId: "p-clinic", excluded: true }] }),
      ];
      const cleared = await service.prepare(userId, "update", {
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        payeeMode: "any",
      });
      expect(cleared.taxLines[0]).toMatchObject({
        payeeMode: "any",
        payeeIds: [],
      });
      await expect(
        service.prepare(userId, "update", {
          category: "Health: Dental",
          form: "T1 General",
          line: "33099",
          payees: ["Smile Clinic"],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("lists a line's payee rule by name", async () => {
      stored = [
        storedLink({ payees: [{ payeeId: "p-pharm", excluded: true }] }),
      ];
      const listed = await service.list(userId, "Health: Dental");
      expect(listed.lines[0]).toMatchObject({
        payeeMode: "except",
        payees: ["Pharmacy"],
      });
    });
  });
});
