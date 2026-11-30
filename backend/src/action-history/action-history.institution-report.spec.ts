import { ConflictException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { ActionHistoryService } from "./action-history.service";
import { ActionHistory } from "./entities/action-history.entity";
import { Institution } from "../institutions/entities/institution.entity";
import { InvestmentReport } from "../investment-reports/entities/investment-report.entity";
import { tr } from "../i18n/translate";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
// Passes the fallback through, as the real `tr` does without a request context,
// and records the key it was asked for.
jest.mock("../i18n/translate", () => ({
  tr: jest.fn((_key: string, fallback: string) => fallback),
}));

/**
 * Institutions and investment reports record create, update and delete
 * entries. Undo takes the newest entry whatever it is, so an entry type the
 * undo cannot handle refused every Undo (409) until it aged out, and every
 * older action with it.
 */
describe("ActionHistoryService: institution and investment report entries", () => {
  const userId = "user-1";
  let service: ActionHistoryService;
  let repo: Record<string, jest.Mock>;
  let manager: Record<string, jest.Mock>;

  const entry = (overrides: Partial<ActionHistory>): ActionHistory =>
    ({
      id: "h1",
      userId,
      entityId: "e1",
      beforeData: null,
      afterData: null,
      relatedEntities: null,
      isUndone: false,
      description: "An action",
      createdAt: new Date(),
      ...overrides,
    }) as ActionHistory;

  /** The calls to `manager.update` other than the entry's own isUndone flip. */
  const entityUpdates = () =>
    manager.update.mock.calls.filter(([target]) => target !== ActionHistory);

  const queriesMatching = (pattern: RegExp) =>
    manager.query.mock.calls.filter(([sql]) => pattern.test(String(sql)));

  beforeEach(async () => {
    jest.clearAllMocks();
    repo = { findOne: jest.fn() };
    const scoped = createScopedDbMocks([[ActionHistory, repo]]);
    manager = scoped.manager;
    manager.update.mockResolvedValue({ affected: 1 });
    manager.delete.mockResolvedValue({ affected: 1 });
    // Every read answers "no rows": the row lock of a reference check finds
    // nothing to check, and nothing points at the record.
    manager.query.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        ActionHistoryService,
        { provide: DataSource, useValue: scoped.dataSource },
      ],
    }).compile();
    service = module.get(ActionHistoryService);
  });

  describe("institution", () => {
    const snapshot = {
      id: "inst-1",
      name: "TD Canada Trust",
      website: "https://td.com",
      country: "CA",
    };

    it("undoes a create without refusing the entry type", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "create",
          afterData: snapshot,
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(manager.delete).toHaveBeenCalledWith(Institution, {
        id: "inst-1",
      });
      expect(manager.update).toHaveBeenCalledWith(ActionHistory, "h1", {
        isUndone: true,
      });
    });

    it("refuses the undo of a create while accounts are assigned to it, before any write", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "create",
          afterData: snapshot,
        }),
      );
      manager.query.mockImplementation(async (sql: string) => {
        if (/FROM institutions[\s\S]*FOR UPDATE/.test(sql)) {
          return [{ name: "TD Canada Trust" }];
        }
        if (/FROM accounts[\s\S]*institution_id = \$2/.test(sql)) {
          return [{ id: "acct-1" }];
        }
        return [];
      });

      const error = await service.undo(userId).catch((e) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({
        errorCode: "RECORD_IN_USE",
        errors: [expect.objectContaining({ count: 1, ids: ["acct-1"] })],
      });
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it("undoes an edit by restoring the earlier name, website and country", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "update",
          beforeData: snapshot,
          afterData: { ...snapshot, name: "TD", country: null },
        }),
      );

      await service.undo(userId);

      const updates = entityUpdates();
      expect(updates).toHaveLength(1);
      expect(updates[0][0]).toBe(Institution);
      expect(updates[0][1]).toBe("inst-1");
      expect(updates[0][2]).toEqual({
        name: "TD Canada Trust",
        website: "https://td.com",
        country: "CA",
      });
    });

    it("clears the cached logo when the undo puts back another website, so the row never shows the other site's icon", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "update",
          beforeData: snapshot,
          afterData: { ...snapshot, website: "https://rbc.com" },
        }),
      );

      await service.undo(userId);

      const updates = entityUpdates();
      expect(updates).toContainEqual([
        Institution,
        { id: "inst-1", userId },
        {
          logoData: null,
          logoContentType: null,
          hasLogo: false,
          logoFetchedAt: null,
        },
      ]);
    });

    it("never writes logo columns from a snapshot", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "update",
          beforeData: {
            ...snapshot,
            hasLogo: true,
            logoData: "AAEC",
            logoContentType: "image/png",
          },
          afterData: { ...snapshot, name: "TD" },
        }),
      );

      await service.undo(userId);

      const [[, , fields]] = entityUpdates();
      expect(fields).not.toHaveProperty("hasLogo");
      expect(fields).not.toHaveProperty("logoData");
      expect(fields).not.toHaveProperty("logoContentType");
    });

    it("undoes a delete by re-inserting the row without logo bytes and re-linking the accounts that are still unassigned", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "delete",
          beforeData: { ...snapshot, accountIds: ["acct-1", "acct-2"] },
        }),
      );

      await service.undo(userId);

      const [insert] = queriesMatching(/INSERT INTO "institutions"/);
      expect(insert).toBeDefined();
      expect(insert[0]).not.toContain("logo");
      expect(insert[0]).not.toContain("account_ids");
      expect(insert[1]).toEqual(
        expect.arrayContaining(["inst-1", userId, "TD Canada Trust"]),
      );
      const [relink] = queriesMatching(/UPDATE accounts/);
      expect(relink[0]).toContain("institution_id IS NULL");
      expect(relink[0]).toContain("user_id = $2");
      expect(relink[1]).toEqual(["inst-1", userId, ["acct-1", "acct-2"]]);
    });

    it("re-links nothing for a delete that unlinked no account", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "delete",
          beforeData: snapshot,
        }),
      );

      await service.undo(userId);

      expect(queriesMatching(/INSERT INTO "institutions"/)).toHaveLength(1);
      expect(queriesMatching(/UPDATE accounts/)).toHaveLength(0);
    });

    describe("a name another institution holds now", () => {
      /** Another of the user's institutions answers the name check. */
      const nameTaken = () =>
        manager.query.mockImplementation(async (sql: string) =>
          /FROM institutions WHERE user_id = \$1 AND name = \$2/.test(sql)
            ? [{ id: "inst-2" }]
            : [],
        );

      const expectRefusedBeforeAnyWrite = async (
        run: Promise<unknown>,
        name: string,
      ) => {
        const error: unknown = await run.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toBe(
          `Institution with name "${name}" already exists`,
        );
        expect(tr).toHaveBeenCalledWith(
          "errors.institutions.nameConflict",
          expect.any(String),
          { name },
        );
        const [check] = queriesMatching(/name = \$2/);
        expect(check[1]).toEqual([userId, name, "inst-1"]);
        expect(queriesMatching(/INSERT|UPDATE/)).toHaveLength(0);
        expect(manager.update).not.toHaveBeenCalled();
        expect(manager.delete).not.toHaveBeenCalled();
      };

      it("refuses the undo of a delete with the service's name-conflict message, writing nothing", async () => {
        repo.findOne.mockResolvedValue(
          entry({
            entityType: "institution",
            entityId: "inst-1",
            action: "delete",
            beforeData: { ...snapshot, accountIds: ["acct-1"] },
          }),
        );
        nameTaken();

        await expectRefusedBeforeAnyWrite(
          service.undo(userId),
          "TD Canada Trust",
        );
      });

      it("refuses the undo of a rename back to a name now taken, writing nothing", async () => {
        repo.findOne.mockResolvedValue(
          entry({
            entityType: "institution",
            entityId: "inst-1",
            action: "update",
            beforeData: snapshot,
            afterData: { ...snapshot, name: "TD" },
          }),
        );
        nameTaken();

        await expectRefusedBeforeAnyWrite(
          service.undo(userId),
          "TD Canada Trust",
        );
      });

      it("refuses the redo of a create the same way", async () => {
        repo.findOne.mockResolvedValue(
          entry({
            entityType: "institution",
            entityId: "inst-1",
            action: "create",
            afterData: snapshot,
            isUndone: true,
          }),
        );
        nameTaken();

        await expectRefusedBeforeAnyWrite(
          service.redo(userId),
          "TD Canada Trust",
        );
      });
    });

    it("redoes a create by re-inserting the row", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "create",
          afterData: snapshot,
          isUndone: true,
        }),
      );

      const result = await service.redo(userId);

      expect(result.description).toContain("Redone");
      expect(queriesMatching(/INSERT INTO "institutions"/)).toHaveLength(1);
      expect(manager.update).toHaveBeenCalledWith(ActionHistory, "h1", {
        isUndone: false,
      });
    });

    it("redoes an edit by writing the later values and clearing the earlier website's logo", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "update",
          beforeData: snapshot,
          afterData: { ...snapshot, website: "https://rbc.com" },
          isUndone: true,
        }),
      );

      await service.redo(userId);

      const updates = entityUpdates();
      expect(updates[0][2]).toEqual(
        expect.objectContaining({ website: "https://rbc.com" }),
      );
      expect(updates[1][2]).toEqual(
        expect.objectContaining({ hasLogo: false, logoData: null }),
      );
    });

    it("redoes a delete as the delete did, unlinking its accounts without refusing", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "institution",
          entityId: "inst-1",
          action: "delete",
          beforeData: { ...snapshot, accountIds: ["acct-1"] },
          isUndone: true,
        }),
      );
      manager.query.mockImplementation(async (sql: string) =>
        /FROM accounts/.test(sql) ? [{ id: "acct-1" }] : [],
      );

      await service.redo(userId);

      expect(manager.delete).toHaveBeenCalledWith(Institution, {
        id: "inst-1",
      });
      expect(queriesMatching(/FOR UPDATE/)).toHaveLength(0);
    });
  });

  describe("investment_report", () => {
    const config = {
      columns: ["symbol", "quantity"],
      accountIds: [],
      sortColumn: null,
      sortDirection: "ASC",
      asOfDate: null,
    };
    const snapshot = {
      id: "rep-1",
      userId,
      name: "Holdings",
      description: null,
      icon: null,
      backgroundColor: null,
      groupBy: "NONE",
      config,
      isFavourite: false,
      sortOrder: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    it("undoes a create without refusing the entry type", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "create",
          afterData: snapshot,
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(manager.delete).toHaveBeenCalledWith(InvestmentReport, {
        id: "rep-1",
      });
    });

    it("undoes an edit by restoring the earlier columns, config included", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "update",
          beforeData: snapshot,
          afterData: {
            ...snapshot,
            name: "Renamed",
            groupBy: "ACCOUNT",
            config: { ...config, columns: ["symbol"] },
          },
        }),
      );

      await service.undo(userId);

      const [[target, id, fields]] = entityUpdates();
      expect(target).toBe(InvestmentReport);
      expect(id).toBe("rep-1");
      expect(fields).toEqual({
        name: "Holdings",
        description: null,
        icon: null,
        backgroundColor: null,
        groupBy: "NONE",
        config,
        isFavourite: false,
        sortOrder: 0,
      });
    });

    it("undoes a delete by re-inserting the row", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "delete",
          beforeData: snapshot,
        }),
      );

      await service.undo(userId);

      const [insert] = queriesMatching(/INSERT INTO "investment_reports"/);
      expect(insert[0]).toContain('"config"');
      expect(insert[0]).toContain('"group_by"');
      expect(insert[1]).toEqual(
        expect.arrayContaining(["rep-1", userId, "Holdings", config]),
      );
    });

    it("redoes a create by re-inserting the row", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "create",
          afterData: snapshot,
          isUndone: true,
        }),
      );

      await service.redo(userId);

      expect(queriesMatching(/INSERT INTO "investment_reports"/)).toHaveLength(
        1,
      );
    });

    it("redoes an edit by writing the later values", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "update",
          beforeData: snapshot,
          afterData: { ...snapshot, name: "Renamed" },
          isUndone: true,
        }),
      );

      await service.redo(userId);

      const [[, , fields]] = entityUpdates();
      expect(fields).toEqual(expect.objectContaining({ name: "Renamed" }));
    });

    it("redoes a delete by removing the row again", async () => {
      repo.findOne.mockResolvedValue(
        entry({
          entityType: "investment_report",
          entityId: "rep-1",
          action: "delete",
          beforeData: snapshot,
          isUndone: true,
        }),
      );

      await service.redo(userId);

      expect(manager.delete).toHaveBeenCalledWith(InvestmentReport, {
        id: "rep-1",
      });
    });
  });

  it("still refuses an entry type it does not know, naming it", async () => {
    repo.findOne.mockResolvedValue(
      entry({ entityType: "no_such_type", action: "create" }),
    );

    const error = await service.undo(userId).catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.message).toContain("no_such_type");
  });
});
