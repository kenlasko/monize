jest.mock("../../common/db/scoped-db", () =>
  jest
    .requireActual("../../test-helpers/scoped-db-testing")
    .scopedDbMockModule(),
);
jest.mock("./quick-add-candidates", () => ({
  ...jest.requireActual("./quick-add-candidates"),
  loadQuickAddCandidates: jest.fn(),
  loadOwnedPayee: jest.fn(),
  loadUsage: jest.fn(),
  loadPayeeHistory: jest.fn(),
  loadCategoryPayeeHistory: jest.fn(),
  loadMostRecentAccountId: jest.fn(),
}));

import * as candidatesModule from "./quick-add-candidates";
import { QuickAddInterpretService } from "./quick-add-interpret.service";
import {
  CHQ,
  EMPLOYER,
  LOBLAWS,
  QuickAddUsageTable,
  SAV,
  TODAY,
  USER,
  buildQuickAddService,
  candidates,
  dto,
  useSuiteClock,
} from "./__fixtures__/quick-add-interpret";

const loaders = jest.mocked(candidatesModule);

/**
 * A payee nothing typed decided is suggested from the category's recent rows
 * (#3192): `44.55 groceries` names no payee, so the payee last used for
 * Groceries is the guess and the category's other recent payees lead the
 * payee chip's list.
 */
describe("QuickAddInterpretService: the payee from the category", () => {
  let service: QuickAddInterpretService;
  let usage: QuickAddUsageTable;

  beforeEach(() => {
    useSuiteClock();
    jest.clearAllMocks();
    ({ service, usage } = buildQuickAddService(loaders));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("guesses the category's most recent payee and lists the others first", async () => {
    loaders.loadCategoryPayeeHistory.mockResolvedValue([
      "p-tim",
      LOBLAWS.id,
      "p-timbuktu",
    ]);

    const result = await service.interpret(USER, dto("44.55 groceries"));

    expect(result.payee).toEqual({
      value: { id: "p-tim", name: "Tim Hortons" },
      source: "inferred",
      ambiguous: false,
      alternatives: [
        { id: LOBLAWS.id, name: "Loblaws" },
        { id: "p-timbuktu", name: "Timbuktu" },
      ],
    });
    expect(result.category).toMatchObject({
      value: { id: "c-groc" },
      source: "typed",
    });
    expect(result.memo).toBeNull();
    expect(loaders.loadCategoryPayeeHistory).toHaveBeenCalledWith(
      expect.anything(),
      USER,
      "c-groc",
      TODAY,
    );
  });

  it("leaves the account and kind to what they were with no payee", async () => {
    loaders.loadCategoryPayeeHistory.mockResolvedValue([LOBLAWS.id]);
    // Loblaws' own rows, were they read, would say Chequing and deposits.
    loaders.loadPayeeHistory.mockResolvedValue({
      recent: [
        { accountId: CHQ, amount: 10 },
        { accountId: CHQ, amount: 10 },
      ],
      categoryIds: [],
    });

    const result = await service.interpret(
      USER,
      dto("44.55 groceries", { contextAccountId: SAV }),
    );

    expect(result.payee.value?.id).toBe(LOBLAWS.id);
    expect(loaders.loadPayeeHistory).not.toHaveBeenCalled();
    expect(result.account).toMatchObject({
      value: { id: SAV },
      source: "default",
    });
    expect(result.kind).toMatchObject({ value: "payment", source: "default" });
  });

  it("reads only rows dated on or before the reader's today", async () => {
    await service.interpret(USER, dto("44.55 groceries"));

    expect(loaders.loadCategoryPayeeHistory).toHaveBeenCalledWith(
      expect.anything(),
      USER,
      "c-groc",
      TODAY,
    );
  });

  it("keeps a typed word that also names a payee ahead of the guess", async () => {
    const base = candidates();
    loaders.loadQuickAddCandidates.mockResolvedValue(
      candidates({
        payees: [
          ...base.payees,
          { id: "p-groc", name: "Groc", defaultCategoryId: null, aliases: [] },
        ],
        categories: base.categories.map((c) =>
          c.id === "c-groc" ? { ...c, abbreviation: "groc" } : c,
        ),
      }),
    );
    loaders.loadCategoryPayeeHistory.mockResolvedValue([LOBLAWS.id, "p-groc"]);

    const result = await service.interpret(USER, dto("44.55 groc"));

    expect(result.category.value?.id).toBe("c-groc");
    expect(result.payee).toEqual({
      value: null,
      source: "none",
      ambiguous: false,
      alternatives: [
        { id: "p-groc", name: "Groc" },
        { id: LOBLAWS.id, name: "Loblaws" },
      ],
    });
  });

  it("skips a recent payee the reader no longer has active", async () => {
    loaders.loadCategoryPayeeHistory.mockResolvedValue([
      "p-retired",
      EMPLOYER.id,
    ]);

    const result = await service.interpret(USER, dto("44.55 groceries"));

    expect(result.payee).toMatchObject({
      value: { id: EMPLOYER.id, name: EMPLOYER.name },
      source: "inferred",
      alternatives: [],
    });
  });

  it("suggests from a pinned category", async () => {
    loaders.loadCategoryPayeeHistory.mockResolvedValue([LOBLAWS.id]);

    const result = await service.interpret(
      USER,
      dto("44.55", { pins: { categoryId: "c-food" } }),
    );

    expect(loaders.loadCategoryPayeeHistory).toHaveBeenCalledWith(
      expect.anything(),
      USER,
      "c-food",
      TODAY,
    );
    expect(result.payee).toMatchObject({
      value: { id: LOBLAWS.id },
      source: "inferred",
    });
  });

  it("reads the typed category the fill takes when the text names several", async () => {
    const base = candidates();
    loaders.loadQuickAddCandidates.mockResolvedValue(
      candidates({
        categories: [
          ...base.categories,
          {
            id: "c-home-groc",
            name: "Groceries",
            path: "Home: Groceries",
            categoryType: "expense",
          },
        ],
      }),
    );
    usage.category_id = new Map([["c-home-groc", 9]]);
    loaders.loadCategoryPayeeHistory.mockResolvedValue([LOBLAWS.id]);

    const result = await service.interpret(USER, dto("44.55 groceries"));

    expect(result.category.value?.id).toBe("c-home-groc");
    expect(loaders.loadCategoryPayeeHistory).toHaveBeenCalledWith(
      expect.anything(),
      USER,
      "c-home-groc",
      TODAY,
    );
  });

  it("leaves the payee as it was when the category has no recent payee", async () => {
    const result = await service.interpret(USER, dto("44.55 groceries"));

    expect(loaders.loadCategoryPayeeHistory).toHaveBeenCalledTimes(1);
    expect(result.payee).toMatchObject({ value: null, source: "none" });
  });

  it.each([
    ["a typed payee", dto("44.55 loblaws groceries")],
    ["a new payee's name", dto("44.55 groceries corner store")],
    [
      "a pinned payee",
      dto("44.55 groceries", { pins: { payeeId: LOBLAWS.id } }),
    ],
    [
      "a pinned new name",
      dto("44.55 groceries", { pins: { payeeName: "Corner Store" } }),
    ],
    ["a cleared payee", dto("44.55 groceries", { pins: { clear: ["payee"] } })],
    ["no category", dto("44.55")],
    [
      "a cleared category",
      dto("44.55 groceries", { pins: { clear: ["category"] } }),
    ],
    [
      "a transfer",
      dto("500 chequing to savings", { pins: { categoryId: "c-food" } }),
    ],
  ])("reads no category history beside %s", async (_label, request) => {
    loaders.loadCategoryPayeeHistory.mockResolvedValue([EMPLOYER.id]);

    const result = await service.interpret(USER, request);

    expect(loaders.loadCategoryPayeeHistory).not.toHaveBeenCalled();
    expect(result.payee.value?.id ?? null).not.toBe(EMPLOYER.id);
  });
});
