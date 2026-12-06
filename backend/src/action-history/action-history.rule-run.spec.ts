import { ConflictException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { ActionHistoryService } from "./action-history.service";
import { ActionHistory } from "./entities/action-history.entity";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import { NetWorthService } from "../net-worth/net-worth.service";
import {
  RULE_RUN_ENTITY_TYPE,
  assertRuleRunRedoable,
  undoRuleRun,
} from "./rule-run-undo";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("./rule-run-undo", () => ({
  RULE_RUN_ENTITY_TYPE: "transaction_rule_run",
  undoRuleRun: jest.fn(),
  assertRuleRunRedoable: jest.fn(),
}));
jest.mock("../loan-installments/reprice-template", () => ({
  repriceSettledLoanTemplates: jest.fn().mockResolvedValue(undefined),
}));

/** A manual rule run is one entry; undo and redo route it to `undoRuleRun`. */
describe("ActionHistoryService: transaction rule run entries", () => {
  const userId = "user-1";
  let service: ActionHistoryService;
  let repo: Record<string, jest.Mock>;
  let manager: Record<string, jest.Mock>;
  let netWorth: { triggerDebouncedRecalc: jest.Mock };
  let dataSource: { transaction: jest.Mock };

  const entry = {
    id: "h1",
    userId,
    entityType: RULE_RUN_ENTITY_TYPE,
    entityId: "rule-1",
    action: "bulk_update",
    beforeData: { transactions: [{ id: "t1", categoryId: null }] },
    afterData: { transactions: [{ id: "t1", categoryId: "c1" }] },
    isUndone: false,
    description: 'Ran rule "R" on 1 transaction',
  } as unknown as ActionHistory;

  beforeEach(async () => {
    jest.clearAllMocks();
    // What the real undo returns: nothing moved, nothing released.
    (undoRuleRun as jest.Mock).mockResolvedValue({
      affectedAccountIds: new Set<string>(),
      settledScheduleIds: new Set<string>(),
    });
    repo = { findOne: jest.fn() };
    const scoped = createScopedDbMocks([[ActionHistory, repo]]);
    manager = scoped.manager;
    dataSource = scoped.dataSource;
    manager.update.mockResolvedValue({ affected: 1 });
    netWorth = { triggerDebouncedRecalc: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        ActionHistoryService,
        { provide: DataSource, useValue: scoped.dataSource },
        { provide: NetWorthService, useValue: netWorth },
      ],
    }).compile();
    service = module.get(ActionHistoryService);
  });

  it("undo hands the entry, as recorded, to undoRuleRun and marks it undone", async () => {
    repo.findOne.mockResolvedValue(entry);

    const result = await service.undo(userId);

    expect(undoRuleRun).toHaveBeenCalledTimes(1);
    expect(undoRuleRun).toHaveBeenCalledWith(
      entry,
      manager,
      expect.any(Object),
    );
    expect(result.description).toContain("Undone");
    expect(manager.update).toHaveBeenCalledWith(ActionHistory, "h1", {
      isUndone: true,
    });
  });

  it("reprices the schedules the undo released claims on, after the commit", async () => {
    repo.findOne.mockResolvedValue(entry);
    const order: string[] = [];
    (undoRuleRun as jest.Mock).mockResolvedValue({
      affectedAccountIds: new Set<string>(),
      settledScheduleIds: new Set(["st-1"]),
    });
    manager.update.mockImplementation(async () => {
      order.push("mark-undone");
      return { affected: 1 };
    });
    (repriceSettledLoanTemplates as jest.Mock).mockImplementation(async () => {
      order.push("reprice");
    });

    await service.undo(userId);

    expect(repriceSettledLoanTemplates).toHaveBeenCalledWith(
      expect.anything(),
      ["st-1"],
    );
    // After the entry is marked undone inside the transaction, never inside it.
    expect(order).toEqual(["mark-undone", "reprice"]);
  });

  it("reprices nothing for an undo that released no claim", async () => {
    repo.findOne.mockResolvedValue(entry);
    await service.undo(userId);
    expect(repriceSettledLoanTemplates).toHaveBeenCalledWith(
      expect.anything(),
      [],
    );
  });

  it("recomputes the net worth of every account the undo moved, after the commit (INV-CACHE-001)", async () => {
    repo.findOne.mockResolvedValue(entry);
    const order: string[] = [];
    (undoRuleRun as jest.Mock).mockResolvedValue({
      affectedAccountIds: new Set(["acct-loan", "acct-savings"]),
      settledScheduleIds: new Set<string>(),
    });
    // The transaction's callback returning is its commit.
    const transaction = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction.mockImplementation(async (...args: unknown[]) => {
      const result = await transaction(...args);
      order.push("commit");
      return result;
    });
    netWorth.triggerDebouncedRecalc.mockImplementation((accountId: string) => {
      order.push(`recompute:${accountId}`);
    });

    await service.undo(userId);

    expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledTimes(2);
    expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
      "acct-loan",
      userId,
    );
    expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
      "acct-savings",
      userId,
    );
    // After the commit, never inside the transaction.
    expect(order).toEqual([
      "commit",
      "recompute:acct-loan",
      "recompute:acct-savings",
    ]);
  });

  it("recomputes no net worth for an undo that moved no balance", async () => {
    repo.findOne.mockResolvedValue(entry);
    await service.undo(userId);
    expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
  });

  it("recomputes no net worth for an undo that was refused", async () => {
    repo.findOne.mockResolvedValue(entry);
    (undoRuleRun as jest.Mock).mockImplementation(async () => {
      throw new ConflictException({
        errorCode: "RULE_RUN_UNDO_STRUCTURE_CHANGED",
      });
    });

    await expect(service.undo(userId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
  });

  it("redo replays the after side: before and after are swapped", async () => {
    repo.findOne.mockResolvedValue({ ...entry, isUndone: true });

    await service.redo(userId);

    const replayed = (undoRuleRun as jest.Mock).mock.calls[0][0];
    expect(replayed.beforeData).toEqual(entry.afterData);
    expect(replayed.action).toBe("bulk_update");
    expect(manager.update).toHaveBeenCalledWith(ActionHistory, "h1", {
      isUndone: false,
    });
  });

  it("redo asks whether the recorded run can be replayed, before it swaps anything", async () => {
    repo.findOne.mockResolvedValue({ ...entry, isUndone: true });
    (assertRuleRunRedoable as jest.Mock).mockImplementation(() => {
      throw new ConflictException({ errorCode: "RULE_RUN_REDO_STRUCTURAL" });
    });

    await expect(service.redo(userId)).rejects.toMatchObject({
      response: { errorCode: "RULE_RUN_REDO_STRUCTURAL" },
    });
    // The original entry, not the swapped one, and nothing replayed or marked.
    expect(
      (assertRuleRunRedoable as jest.Mock).mock.calls[0][0].beforeData,
    ).toEqual(entry.beforeData);
    expect(undoRuleRun).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  describe("the balance writer handed to the undo", () => {
    const balances = async () => {
      repo.findOne.mockResolvedValue(entry);
      await service.undo(userId);
      return (undoRuleRun as jest.Mock).mock.calls[0][2] as {
        updateBalance: (accountId: string, amount: number) => Promise<unknown>;
        recalculateCurrentBalance: (
          userId: string,
          accountId: string,
        ) => Promise<unknown>;
      };
    };

    it("moves a balance by an atomic delta scoped to the action's user", async () => {
      const writer = await balances();
      manager.query.mockResolvedValue([]);
      await writer.updateBalance("acct-loan", -640.15);

      const [sql, params] = manager.query.mock.calls[
        manager.query.mock.calls.length - 1
      ] as [string, unknown[]];
      // No re-rounding at four places: a coin leg's satoshis reach the
      // balance (INV-MONEY-001).
      expect(sql).toContain("current_balance = current_balance + $1");
      expect(sql).not.toMatch(/ROUND/);
      expect(sql).toContain("user_id = $3");
      expect(params).toEqual([-640.15, "acct-loan", userId]);
    });

    it("recomputes a balance absolutely, under the account lock", async () => {
      const writer = await balances();
      manager.query.mockResolvedValue([]);
      manager.query.mockClear();
      await writer.recalculateCurrentBalance(userId, "acct-loan");

      const statements = manager.query.mock.calls.map(
        (call) => call[0] as string,
      );
      expect(statements[0]).toContain("FOR UPDATE");
      expect(statements.some((sql) => sql.includes("opening_balance"))).toBe(
        true,
      );
    });
  });

  it("a refusal from the undo leaves the entry as it was", async () => {
    repo.findOne.mockResolvedValue(entry);
    (undoRuleRun as jest.Mock).mockRejectedValue(
      new ConflictException("locked"),
    );

    await expect(service.undo(userId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(manager.update).not.toHaveBeenCalled();
  });
});
