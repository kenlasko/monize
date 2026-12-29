import { IsNull, QueryFailedError } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { BudgetWizardDraftsService } from "./budget-wizard-drafts.service";
import {
  BUDGET_WIZARD_DRAFT_PRIMARY_KEY,
  BUDGET_WIZARD_DRAFT_USER_CONSTRAINT,
  BudgetWizardDraft,
} from "./entities/budget-wizard-draft.entity";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const AT = new Date("2026-12-29T10:42:00Z");

const row = (over: Partial<BudgetWizardDraft> = {}): BudgetWizardDraft => ({
  id: "d-1",
  userId: USER,
  sessionId: "tab-a",
  revision: 5,
  formatVersion: 1,
  payload: { step: 1 },
  createdAt: AT,
  updatedAt: AT,
  closedAt: null,
  ...over,
});

const closed = (id: string) => row({ id, payload: null, closedAt: AT });

const save = {
  sessionId: "tab-a",
  baseRevision: 5,
  revision: 6,
  formatVersion: 1,
  payload: { step: 2 },
};

function uniqueViolation(constraint: string): QueryFailedError {
  const error = new QueryFailedError("INSERT", [], new Error("duplicate"));
  Object.assign(error, { driverError: { code: "23505", constraint } });
  return error;
}

const refusal = (errorCode: string) => ({
  status: 409,
  response: expect.objectContaining({ errorCode }),
});

describe("BudgetWizardDraftsService", () => {
  let repo: Record<string, jest.Mock>;
  let service: BudgetWizardDraftsService;

  beforeEach(() => {
    repo = {
      findOne: jest.fn().mockResolvedValue(row()),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve(row(data))),
      insert: jest.fn((data) => {
        Object.assign(data, { createdAt: AT, updatedAt: AT });
        return Promise.resolve();
      }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const { dataSource } = createScopedDbMocks([[BudgetWizardDraft, repo]]);
    service = new BudgetWizardDraftsService(dataSource as never);
  });

  it("answers the caller's draft without saying whose it is", async () => {
    await expect(service.find(USER)).resolves.toEqual({
      id: "d-1",
      sessionId: "tab-a",
      revision: 5,
      formatVersion: 1,
      payload: { step: 1 },
      updatedAt: AT,
    });
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { userId: USER, closedAt: IsNull() },
    });
    repo.findOne.mockResolvedValue(null);
    await expect(service.find(USER)).resolves.toBeNull();
  });

  it("reads the row under a lock before it overwrites it", async () => {
    await expect(service.save(USER, "d-1", save)).resolves.toEqual({
      id: "d-1",
      revision: 6,
      updatedAt: AT,
    });
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { userId: USER },
      lock: { mode: "pessimistic_write" },
    });
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ revision: 6, payload: { step: 2 } }),
    );
  });

  it.each([
    ["another tab that resumed this revision", { sessionId: "tab-b" }],
    [
      "the same wizard after a save whose answer was lost",
      { baseRevision: 4, revision: 6 },
    ],
  ])("lets %s follow it", async (_label, change) => {
    await expect(
      service.save(USER, "d-1", { ...save, ...change }),
    ).resolves.toMatchObject({ revision: 6 });
  });

  it.each([
    [
      "another tab built on an older revision",
      { sessionId: "tab-b", baseRevision: 4 },
    ],
    ["a delayed save, older than the stored one", { revision: 4 }],
    [
      "another tab's save of the same number",
      { sessionId: "tab-b", revision: 5 },
    ],
  ])("refuses %s, writing nothing", async (_label, change) => {
    await expect(
      service.save(USER, "d-1", { ...save, ...change }),
    ).rejects.toMatchObject(refusal("BUDGET_DRAFT_CHANGED"));
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("answers the stored save again when it is sent again, writing nothing", async () => {
    await expect(
      service.save(USER, "d-1", { ...save, baseRevision: 4, revision: 5 }),
    ).resolves.toEqual({ id: "d-1", revision: 5, updatedAt: AT });
    expect(repo.save).not.toHaveBeenCalled();
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["a save that follows it", save, closed("d-1")],
    [
      "its own first save, delayed until now",
      { ...save, baseRevision: 0, revision: 1 },
      closed("d-1"),
    ],
    ["a save once a later draft took its place", save, closed("d-2")],
    ["a save with no row at all", save, null],
  ])(
    "does not bring back a draft that was used or discarded: %s",
    async (_label, dto, stored) => {
      repo.findOne.mockResolvedValue(stored);
      await expect(service.save(USER, "d-1", dto)).rejects.toMatchObject(
        refusal("BUDGET_DRAFT_GONE"),
      );
      expect(repo.insert).not.toHaveBeenCalled();
      expect(repo.save).not.toHaveBeenCalled();
      expect(repo.delete).not.toHaveBeenCalled();
    },
  );

  describe("a first save", () => {
    const first = { ...save, baseRevision: 0, revision: 1 };

    beforeEach(() => repo.findOne.mockResolvedValue(null));

    it("inserts the row", async () => {
      await expect(service.save(USER, "d-1", first)).resolves.toEqual({
        id: "d-1",
        revision: 1,
        updatedAt: AT,
      });
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("takes the place of a draft that is over", async () => {
      repo.findOne.mockResolvedValue(closed("d-0"));
      await expect(service.save(USER, "d-1", first)).resolves.toMatchObject({
        id: "d-1",
        revision: 1,
      });
      expect(repo.delete).toHaveBeenCalledWith({ id: "d-0", userId: USER });
      expect(repo.insert).toHaveBeenCalledTimes(1);
    });

    it("is refused while the person has another draft", async () => {
      repo.findOne.mockResolvedValue(row({ id: "d-0" }));
      await expect(service.save(USER, "d-1", first)).rejects.toMatchObject(
        refusal("BUDGET_DRAFT_EXISTS"),
      );
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it("is refused when another first save won the race", async () => {
      repo.insert.mockRejectedValue(
        uniqueViolation(BUDGET_WIZARD_DRAFT_USER_CONSTRAINT),
      );
      await expect(service.save(USER, "d-1", first)).rejects.toMatchObject(
        refusal("BUDGET_DRAFT_EXISTS"),
      );
    });

    it("follows its own earlier save that was still on its way", async () => {
      repo.insert.mockRejectedValue(
        uniqueViolation(BUDGET_WIZARD_DRAFT_PRIMARY_KEY),
      );
      repo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(row({ revision: 1 }));
      await expect(
        service.save(USER, "d-1", { ...first, revision: 2 }),
      ).resolves.toMatchObject({ revision: 2 });
    });

    it("passes any other failure on", async () => {
      repo.insert.mockRejectedValue(uniqueViolation("something_else"));
      await expect(service.save(USER, "d-1", first)).rejects.toBeInstanceOf(
        QueryFailedError,
      );
      expect(repo.insert).toHaveBeenCalledTimes(1);
    });
  });

  it("discards only the caller's own, and twice is no error", async () => {
    await service.remove(USER, "d-1", 5);
    expect(repo.update).toHaveBeenCalledWith(
      { id: "d-1", userId: USER, closedAt: IsNull() },
      { payload: null, closedAt: expect.any(Date) },
    );
    repo.update.mockClear();
    for (const gone of [null, closed("d-1"), row({ id: "d-2" })]) {
      repo.findOne.mockResolvedValue(gone);
      await expect(service.remove(USER, "d-1", 5)).resolves.toBeUndefined();
    }
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("does not discard work another device saved since", async () => {
    await expect(service.remove(USER, "d-1", 4)).rejects.toMatchObject(
      refusal("BUDGET_DRAFT_CHANGED"),
    );
    expect(repo.update).not.toHaveBeenCalled();
  });
});
