import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import type { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import { RetirementPlanProjectionsService } from "./retirement-plan-projections.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "11111111-1111-4111-8111-111111111111";
const CHEQUING = "aaaaaaaa-0000-4000-8000-000000000001";
const RRSP = "aaaaaaaa-0000-4000-8000-000000000002";

describe("RetirementPlanProjectionsService", () => {
  const repo = { find: jest.fn() };
  const manager = {
    query: jest.fn(),
    getRepository: jest.fn((entity: unknown) => {
      if (entity !== ScheduledTransaction) throw new Error("unexpected entity");
      return repo;
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
  };
  const occurrences = { expand: jest.fn() };
  const service = new RetirementPlanProjectionsService(
    dataSource as never,
    occurrences as unknown as ScheduledOccurrenceService,
  );
  const accounts = [{ accountId: RRSP, validFrom: null, validTo: null }];
  const window = { from: "2026-03-02", through: "2027-03-01" };

  const row = {
    id: "st-1",
    name: "RRSP top-up",
    accountId: CHEQUING,
    transferAccountId: RRSP,
    payeeId: null,
    payeeName: null,
    payee: null,
    frequency: "MONTHLY",
    isSplit: false,
    isInvestment: false,
    amountIsEstimated: false,
    originalCurrencyCode: null,
  } as unknown as ScheduledTransaction;
  const idle = { ...row, id: "st-2", name: "Idle" } as ScheduledTransaction;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("reads nothing for a plan with no accounts", async () => {
    await expect(
      service.scheduledContributions(USER, [], window),
    ).resolves.toEqual({ legs: [], schedules: [] });
    expect(manager.query).not.toHaveBeenCalled();
    expect(occurrences.expand).not.toHaveBeenCalled();
  });

  it("expands nothing when no schedule names a plan account", async () => {
    manager.query.mockResolvedValueOnce([]);
    await expect(
      service.scheduledContributions(USER, accounts, window),
    ).resolves.toEqual({ legs: [], schedules: [] });
    expect(occurrences.expand).not.toHaveBeenCalled();
  });

  it("expands the candidates over the window through the occurrence contract and keeps the schedules with a leg", async () => {
    manager.query
      .mockResolvedValueOnce([{ id: "st-1" }, { id: "st-2" }])
      .mockResolvedValueOnce([{ id: "ov-1" }]);
    repo.find.mockResolvedValue([row, idle]);
    occurrences.expand.mockResolvedValue([
      {
        scheduledTransactionId: "st-1",
        dueDate: "2026-08-15",
        amount: -500,
        directionAmount: -500,
        currencyCode: "CAD",
        overrideId: "ov-1",
        estimated: false,
        schedule: row,
        transferLines: [],
        transferLinesUnknown: false,
        categoryId: null,
      },
    ]);

    const result = await service.scheduledContributions(USER, accounts, window);

    const [candidateSql, candidateParams] = manager.query.mock.calls[0];
    expect(candidateSql).toContain("st.is_investment = FALSE");
    expect(candidateParams).toEqual([USER, [RRSP]]);
    expect(manager.query.mock.calls[1][1]).toEqual([["st-1", "st-2"]]);
    expect(occurrences.expand).toHaveBeenCalledWith(USER, [row, idle], {
      from: "2026-03-02",
      through: "2027-03-01",
    });
    expect(result.legs).toEqual([
      expect.objectContaining({
        scheduledTransactionId: "st-1",
        amount: 500,
        followsBase: false,
      }),
    ]);
    expect(result.schedules.map((s) => s.scheduledTransactionId)).toEqual([
      "st-1",
    ]);
  });

  it("answers no legs when the candidates have no occurrence in the window", async () => {
    manager.query
      .mockResolvedValueOnce([{ id: "st-1" }])
      .mockResolvedValueOnce([]);
    repo.find.mockResolvedValue([]);

    await expect(
      service.scheduledContributions(USER, accounts, window),
    ).resolves.toEqual({ legs: [], schedules: [] });
    expect(occurrences.expand).not.toHaveBeenCalled();
  });
});
