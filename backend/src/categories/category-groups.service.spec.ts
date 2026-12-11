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
      manager.query.mockResolvedValue([{ id: "g-1", n: 3 }]);

      const result = await service.findAll(USER);

      expect(result).toEqual([
        expect.objectContaining({ id: "g-1", name: "Kids", categoryCount: 3 }),
        expect.objectContaining({ id: "g-2", name: "Pets", categoryCount: 0 }),
      ]);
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
    it("locks the group, counts its categories and deletes it", async () => {
      repo.findOne.mockResolvedValue(group());
      manager.query.mockResolvedValue([{ n: 4 }]);

      await expect(service.remove(USER, "g-1")).resolves.toEqual({
        categoriesCleared: 4,
      });
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: "g-1", userId: USER },
        lock: { mode: "pessimistic_write" },
      });
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toMatch(/category_group_id = \$2/);
      expect(params).toEqual([USER, "g-1"]);
      expect(repo.delete).toHaveBeenCalledWith({ id: "g-1", userId: USER });
    });

    it("404s another user's group and deletes nothing", async () => {
      await expect(service.remove(USER, "g-x")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.delete).not.toHaveBeenCalled();
    });
  });
});
