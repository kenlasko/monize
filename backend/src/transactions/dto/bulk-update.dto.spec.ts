import "reflect-metadata";
import { validate, ValidationError } from "class-validator";
import { plainToInstance } from "class-transformer";
import { BulkUpdateDto, MAX_FILTER_IDS } from "./bulk-update.dto";

function buildDto(data: any): BulkUpdateDto {
  return plainToInstance(BulkUpdateDto, data, {
    enableImplicitConversion: true,
  });
}

/** Constraint names anywhere in the (nested) error tree. */
function constraintNames(errors: ValidationError[]): string[] {
  return errors.flatMap((e) => [
    ...Object.keys(e.constraints ?? {}),
    ...constraintNames(e.children ?? []),
  ]);
}

const uuid = "d290f1ee-6c54-4b01-90e6-d701748f0851";

describe("BulkUpdateDto filter fields", () => {
  it.each(["ids", "filter"])(
    "validates nested report scope and filters for %s mode",
    async (mode) => {
      const dto = buildDto({
        mode,
        transactionIds: [uuid],
        categoryId: uuid,
        filters: { tagIds: ["not-a-uuid"] },
        reportCategoryScope: { reportSide: "both" },
      });
      expect(constraintNames(await validate(dto))).toEqual(
        expect.arrayContaining(["isUuid", "isEnum"]),
      );
    },
  );

  it("accepts amountFrom, amountTo and tagIds", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: {
        // amountTo 0 on purpose: a defined-but-falsy bound is still a bound.
        amountFrom: -250.75,
        amountTo: 0,
        tagIds: [uuid],
      },
      description: "x",
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it("rejects more tagIds than the register can send", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: {
        tagIds: Array.from({ length: MAX_FILTER_IDS + 1 }, () => uuid),
      },
      description: "x",
    });

    const errors = await validate(dto);

    expect(constraintNames(errors)).toContain("arrayMaxSize");
  });

  it("accepts as many tagIds as the register can send", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: {
        tagIds: Array.from({ length: MAX_FILTER_IDS }, () => uuid),
      },
      description: "x",
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it("rejects a non-UUID tagId", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: { tagIds: ["not-a-uuid"] },
      description: "x",
    });

    const errors = await validate(dto);

    expect(constraintNames(errors)).toContain("isUuid");
  });

  it("rejects a non-numeric amountFrom", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: { amountFrom: "lots" },
      description: "x",
    });

    const errors = await validate(dto);

    expect(constraintNames(errors)).toContain("isNumber");
  });

  it.each(["any", "in", "out"])(
    "accepts %s as the direction of both amount ranges",
    async (direction) => {
      const dto = buildDto({
        mode: "filter",
        filters: { amountDirection: direction },
        amountFilterDirection: direction,
        description: "x",
      });

      expect(await validate(dto)).toHaveLength(0);
    },
  );

  it.each(["both", "", null])(
    "refuses %j as the direction of either amount range",
    async (direction) => {
      const inFilters = buildDto({
        mode: "filter",
        filters: { amountDirection: direction },
        description: "x",
      });
      const beside = buildDto({
        mode: "ids",
        transactionIds: [uuid],
        amountFilterDirection: direction,
        description: "x",
      });

      expect(constraintNames(await validate(inFilters))).toEqual(["isIn"]);
      expect(constraintNames(await validate(beside))).toEqual(["isIn"]);
    },
  );

  // The register's status, entry-currency, attachment and KEY:VALUE tag
  // filters ride on a select-all; without them the command reached the rows
  // those filters hid. The global pipe forbids unknown fields, so a filter
  // the DTO does not declare is refused rather than ignored.
  it("accepts the register's status, currency, attachment and tag-key filters", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: {
        statuses: ["CLEARED", "UNRECONCILED"],
        originalCurrencyCodes: ["USD"],
        hasAttachments: false,
        tagKey: "country",
        tagKeyOp: "contains",
        tagKeyValue: "can",
      },
      description: "x",
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    [{ statuses: ["SETTLED"] }, "isEnum"],
    [{ statuses: Array.from({ length: 21 }, () => "CLEARED") }, "arrayMaxSize"],
    [
      { originalCurrencyCodes: Array.from({ length: 101 }, () => "USD") },
      "arrayMaxSize",
    ],
    [{ originalCurrencyCodes: ["X".repeat(11)] }, "maxLength"],
    [{ tagKey: "k".repeat(101) }, "maxLength"],
    [{ tagKeyOp: "startsWith" }, "isIn"],
    [{ tagKeyValue: "v".repeat(201) }, "maxLength"],
  ])("bounds the register filter %j", async (filters, constraint) => {
    const dto = buildDto({ mode: "filter", filters, description: "x" });

    expect(constraintNames(await validate(dto))).toContain(constraint);
  });

  // Every request-supplied array is bounded; these three id lists and the
  // tags a bulk update sets were not.
  it.each([
    [
      "accountIds",
      { filters: { accountIds: Array(MAX_FILTER_IDS + 1).fill(uuid) } },
    ],
    [
      "categoryIds",
      { filters: { categoryIds: Array(MAX_FILTER_IDS + 1).fill(uuid) } },
    ],
    [
      "payeeIds",
      { filters: { payeeIds: Array(MAX_FILTER_IDS + 1).fill(uuid) } },
    ],
    ["tagIds (set)", { tagIds: Array(101).fill(uuid) }],
  ])("bounds %s", async (_name, body) => {
    const dto = buildDto({ mode: "filter", description: "x", ...body });

    expect(constraintNames(await validate(dto))).toContain("arrayMaxSize");
  });

  // The register's own list request cannot carry more UUIDs in one list than
  // fit in Node's 16 KiB header limit (37 bytes each with the comma), so the
  // bulk filter accepts no more than that: each id costs a category walk and
  // a query parameter, and a larger cap only amplifies one request.
  it("caps an id list at what the register's list request can carry", () => {
    expect(MAX_FILTER_IDS).toBe(442);
  });

  it("accepts the largest bounded id lists", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: {
        accountIds: Array(MAX_FILTER_IDS).fill(uuid),
        categoryIds: [...Array(MAX_FILTER_IDS - 1).fill(uuid), "uncategorized"],
        payeeIds: Array(MAX_FILTER_IDS).fill(uuid),
      },
      tagIds: Array(100).fill(uuid),
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it("bounds the length of a category filter id", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: { categoryIds: ["c".repeat(41)] },
      description: "x",
    });

    expect(constraintNames(await validate(dto))).toContain("maxLength");
  });
});

describe("BulkUpdateDto categoryFilterIds", () => {
  it("accepts categoryFilterIds in ids mode, pseudo-ids included", async () => {
    // The active category filter rides along in BOTH selection modes; the
    // pseudo-ids are legal here and stripped server-side.
    const dto = buildDto({
      mode: "ids",
      transactionIds: [uuid],
      categoryFilterIds: [uuid, "uncategorized", "transfer"],
      categoryId: uuid,
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it("rejects more categoryFilterIds than the register can send", async () => {
    const dto = buildDto({
      mode: "ids",
      transactionIds: [uuid],
      categoryFilterIds: Array.from({ length: MAX_FILTER_IDS + 1 }, () => uuid),
      categoryId: uuid,
    });

    const errors = await validate(dto);

    expect(constraintNames(errors)).toContain("arrayMaxSize");
  });

  // page.tsx sends the register's whole category filter as categoryFilterIds;
  // capped at 100, a select-all under a 150-category filter the register
  // listed was refused.
  it("accepts as many categoryFilterIds as the register can send", async () => {
    const dto = buildDto({
      mode: "filter",
      filters: { categoryIds: Array.from({ length: 150 }, () => uuid) },
      categoryFilterIds: Array.from({ length: MAX_FILTER_IDS }, () => uuid),
      categoryId: uuid,
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it("accepts a budget float filter in the selection and as the line restriction", async () => {
    const dto = buildDto({
      mode: "filter",
      categoryId: uuid,
      filters: { floatBudgetId: uuid, floatCategoryId: "uncategorized" },
      floatFilter: { floatBudgetId: uuid, floatCategoryId: uuid },
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    ["a breakdown row with no budget", { floatCategoryId: uuid }],
    ["a budget that is no UUID", { floatBudgetId: "budget-1" }],
    [
      "a row that is no category",
      { floatBudgetId: uuid, floatCategoryId: "Dining" },
    ],
    [
      "the uncategorized row in another case",
      { floatBudgetId: uuid, floatCategoryId: "UNCATEGORIZED" },
    ],
  ])("refuses %s in the selection's filters", async (_label, filters) => {
    const dto = buildDto({ mode: "filter", categoryId: uuid, filters });

    expect(constraintNames(await validate(dto)).length).toBeGreaterThan(0);
  });

  it("refuses a line restriction with no budget", async () => {
    const dto = buildDto({
      mode: "ids",
      transactionIds: [uuid],
      categoryId: uuid,
      floatFilter: { floatCategoryId: uuid },
    });

    expect(constraintNames(await validate(dto))).toContain("isUuid");
  });

  it("accepts a Sankey transfer filter in the selection and as the line restriction", async () => {
    const flow = { flowNode: "class:savings", flowAccountIds: [uuid] };
    const dto = buildDto({
      mode: "filter",
      categoryId: uuid,
      filters: flow,
      flowFilter: { ...flow, flowNode: `account:${uuid}` },
    });

    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    ["a node with no accounts", { flowNode: "class:savings" }],
    ["accounts with no node", { flowAccountIds: [uuid] }],
    ["no accounts", { flowNode: "class:savings", flowAccountIds: [] }],
    ["an unknown node", { flowNode: "class:cards", flowAccountIds: [uuid] }],
  ])("refuses a Sankey transfer filter with %s", async (_label, flow) => {
    const selection = buildDto({
      mode: "filter",
      categoryId: uuid,
      filters: flow,
    });
    const restriction = buildDto({
      mode: "ids",
      transactionIds: [uuid],
      categoryId: uuid,
      flowFilter: flow,
    });

    for (const dto of [selection, restriction]) {
      expect(constraintNames(await validate(dto)).length).toBeGreaterThan(0);
    }
  });
});
