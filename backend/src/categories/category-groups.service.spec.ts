import { ConflictException, NotFoundException } from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { CategoryGroupsService } from "./category-groups.service";
import { CategoryGroup } from "./entities/category-group.entity";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";

const group = (over: Partial<CategoryGroup> = {}): CategoryGroup => ({
  id: "g-1",
  userId: USER,
  name: "Kids",
  description: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...over,
});

function uniqueViolation(constraint: string): QueryFailedError {
  const error = new QueryFailedError("INSERT", [], new Error("duplicate"));
  Object.assign(error, { driverError: { code: "23505", constraint } });
  return error;
}

describe("CategoryGroupsService", () => {
  let service: CategoryGroupsService;
  let repo: Record<string, jest.Mock>;
  let manager: ManagerMock;
  let conflicting: CategoryGroup | null;
  let qb: Record<string, jest.Mock>;

  beforeEach(() => {
    conflicting = null;
    qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn(() => Promise.resolve(conflicting)),
    };
    repo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "g-new", ...data })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qb),
    };
    const scoped = createScopedDbMocks([[CategoryGroup, repo]]);
    manager = scoped.manager;
    manager.query.mockResolvedValue([]);
    service = new CategoryGroupsService(scoped.dataSource as never);
  });

  describe("findAll", () => {
    it("lists the groups with how many categories name each as their own", async () => {
      repo.find.mockResolvedValue([
        group(),
        group({ id: "g-2", name: "Pets" }),
      ]);
      manager.query
        .mockResolvedValueOnce([{ id: "g-1", n: 3 }])
        .mockResolvedValueOnce([{ id: "g-2", n: 2 }]);

      const result = await service.findAll(USER);

      expect(result).toEqual([
        expect.objectContaining({
          id: "g-1",
          name: "Kids",
          categoryCount: 3,
          customReportCount: 0,
        }),
        expect.objectContaining({
          id: "g-2",
          name: "Pets",
          categoryCount: 0,
          customReportCount: 2,
        }),
      ]);
      const [reportSql, reportParams] = manager.query.mock.calls[1];
      expect(reportSql).toMatch(/FROM custom_reports r/);
      expect(reportSql).toMatch(/WHERE r\.user_id = \$1/);
      expect(reportParams).toEqual([USER]);
      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER } }),
      );
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toMatch(/GROUP BY category_group_id/);
      expect(params).toEqual([USER]);
    });

    it("reads no counts when there is no group", async () => {
      await expect(service.findAll(USER)).resolves.toEqual([]);
      expect(manager.query).not.toHaveBeenCalled();
    });
  });

  describe("findOne", () => {
    it("404s a group that is not the caller's", async () => {
      await expect(service.findOne(USER, "g-x")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: "g-x", userId: USER },
      });
    });
  });

  describe("create", () => {
    it("creates the group on the caller's ledger", async () => {
      const saved = await service.create(USER, {
        name: "Kids",
        description: "School and daycare",
      });

      expect(repo.save).toHaveBeenCalledWith({
        userId: USER,
        name: "Kids",
        description: "School and daycare",
      });
      expect(saved.id).toBe("g-new");
    });

    it("answers 409 for a name another group has, ignoring case, before writing", async () => {
      conflicting = group({ name: "kids" });

      await expect(
        service.create(USER, { name: "KIDS" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(qb.andWhere).toHaveBeenCalledWith("LOWER(g.name) = LOWER(:name)", {
        name: "KIDS",
      });
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("answers 409 when a concurrent create wins the unique index", async () => {
      repo.save.mockRejectedValue(
        uniqueViolation("uq_category_groups_user_name"),
      );

      await expect(
        service.create(USER, { name: "Kids" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("lets another unique violation through unchanged", async () => {
      const other = uniqueViolation("some_other_index");
      repo.save.mockRejectedValue(other);

      await expect(service.create(USER, { name: "Kids" })).rejects.toBe(other);
    });

    it("runs beforeWrite first, and a refusal there writes nothing", async () => {
      const refusal = new Error("revoked");

      await expect(
        service.create(
          USER,
          { name: "Kids" },
          { beforeWrite: () => Promise.reject(refusal) },
        ),
      ).rejects.toBe(refusal);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    it("renames a group, excluding itself from the name check", async () => {
      repo.findOne.mockResolvedValue(group());

      await service.update(USER, "g-1", { name: "Children" });

      expect(qb.andWhere).toHaveBeenCalledWith("g.id != :excludeId", {
        excludeId: "g-1",
      });
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: "g-1", name: "Children" }),
      );
    });

    it("answers 409 for a name another group has", async () => {
      repo.findOne.mockResolvedValue(group());
      conflicting = group({ id: "g-2", name: "Pets" });

      await expect(
        service.update(USER, "g-1", { name: "pets" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("clears the description with null", async () => {
      repo.findOne.mockResolvedValue(group({ description: "old" }));

      await service.update(USER, "g-1", { description: null });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ description: null }),
      );
      expect(qb.getOne).not.toHaveBeenCalled();
    });

    it("404s another user's group", async () => {
      await expect(
        service.update(USER, "g-x", { name: "X" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    const answer = (reports: { id: string }[], categories: number) =>
      manager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("SELECT r.id FROM custom_reports")
            ? reports
            : sql.includes("FROM categories")
              ? [{ n: categories }]
              : [],
        ),
      );

    it("locks the group, counts its categories and deletes it", async () => {
      repo.findOne.mockResolvedValue(group());
      answer([], 4);

      await expect(service.remove(USER, "g-1")).resolves.toEqual({
        categoriesCleared: 4,
        customReportsCleared: 0,
      });
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: "g-1", userId: USER },
        lock: { mode: "pessimistic_write" },
      });
      const [reportSql, reportParams] = manager.query.mock.calls[0];
      expect(reportSql).toMatch(/FOR UPDATE/);
      expect(reportParams).toEqual([USER, "g-1"]);
      const [sql, params] = manager.query.mock.calls[1];
      expect(sql).toMatch(/category_group_id = \$2/);
      expect(params).toEqual([USER, "g-1"]);
      expect(repo.delete).toHaveBeenCalledWith({ id: "g-1", userId: USER });
    });

    it("answers 409 with the count when saved reports filter on the group, and writes nothing", async () => {
      repo.findOne.mockResolvedValue(group());
      answer([{ id: "r-1" }, { id: "r-2" }], 1);

      const refused = service.remove(USER, "g-1");

      await expect(refused).rejects.toBeInstanceOf(ConflictException);
      await expect(refused).rejects.toThrow(/2 saved custom reports/);
      expect(repo.delete).not.toHaveBeenCalled();
      expect(
        manager.query.mock.calls.some(([sql]: [string]) =>
          sql.startsWith("UPDATE custom_reports"),
        ),
      ).toBe(false);
    });

    it("with clearReferences, removes the id from each report's filter, then deletes", async () => {
      repo.findOne.mockResolvedValue(
        group({ id: "AAAAAAAA-0000-0000-0000-000000000001" }),
      );
      answer([{ id: "r-1" }, { id: "r-2" }], 0);

      await expect(
        service.remove(USER, "AAAAAAAA-0000-0000-0000-000000000001", true),
      ).resolves.toEqual({ categoriesCleared: 0, customReportsCleared: 2 });

      const scrub = manager.query.mock.calls.find(([sql]: [string]) =>
        sql.startsWith("UPDATE custom_reports"),
      );
      // Matched case-insensitively: a filter may hold the id in either case.
      expect(scrub?.[1]).toEqual([
        USER,
        "aaaaaaaa-0000-0000-0000-000000000001",
        ["r-1", "r-2"],
      ]);
      expect(repo.delete).toHaveBeenCalled();
    });

    it("404s another user's group and deletes nothing", async () => {
      await expect(service.remove(USER, "g-x")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.delete).not.toHaveBeenCalled();
    });
  });
});
