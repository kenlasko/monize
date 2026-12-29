import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  SAVED_FILTER_NAME_UNIQUE_INDEX,
  SavedFilter,
} from "./entities/saved-filter.entity";
import { MAX_SAVED_FILTERS_PER_SURFACE } from "./saved-filter.types";
import { SavedFiltersService } from "./saved-filters.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const AT = new Date("2026-12-28T12:00:00Z");

const row = (over: Partial<SavedFilter> = {}): SavedFilter => ({
  id: "f-1",
  userId: USER,
  surface: "transactions",
  name: "Eating out",
  filters: { search: "lunch" },
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const view = (over: Partial<SavedFilter> = {}) => {
  const { userId: _userId, ...rest } = row(over);
  return rest;
};

function uniqueViolation(constraint: string): QueryFailedError {
  const error = new QueryFailedError("INSERT", [], new Error("duplicate"));
  Object.assign(error, { driverError: { code: "23505", constraint } });
  return error;
}

describe("SavedFiltersService", () => {
  let service: SavedFiltersService;
  let repo: Record<string, jest.Mock>;
  let qb: Record<string, jest.Mock>;

  beforeEach(() => {
    qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([row()]),
    };
    repo = {
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn().mockResolvedValue(row()),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve(row(data))),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qb),
    };
    const scoped = createScopedDbMocks([[SavedFilter, repo]]);
    service = new SavedFiltersService(scoped.dataSource as never);
  });

  it("lists one page's filters by name, ignoring case, without the owner", async () => {
    await expect(service.list(USER, "transactions")).resolves.toEqual([view()]);
    expect(qb.where).toHaveBeenCalledWith("f.userId = :userId", {
      userId: USER,
    });
    expect(qb.andWhere).toHaveBeenCalledWith("f.surface = :surface", {
      surface: "transactions",
    });
    expect(qb.orderBy).toHaveBeenCalledWith("LOWER(f.name)", "ASC");
  });

  describe("create", () => {
    const dto = {
      surface: "bills" as const,
      name: "Rent",
      filters: { search: "rent" },
    };

    it("stores it as the caller's and answers without the owner", async () => {
      await expect(service.create(USER, dto)).resolves.toEqual(view(dto));
      expect(repo.save).toHaveBeenCalledWith({ userId: USER, ...dto });
    });

    it("stores each id as PostgreSQL spells it, so a payee merge finds it", async () => {
      const id = "6a7b8c9d-0000-4000-8000-000000000001";
      const filters = { payeeIds: [id.toUpperCase()], search: "ABC" };
      const stored = { payeeIds: [id], search: "ABC" };
      await service.create(USER, { ...dto, filters });
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ filters: stored }),
      );
      await service.update(USER, "f-1", { filters });
      expect(repo.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ filters: stored }),
      );
    });

    it("refuses one more than a page can keep, before writing", async () => {
      repo.count.mockResolvedValue(MAX_SAVED_FILTERS_PER_SURFACE);
      await expect(service.create(USER, dto)).rejects.toThrow(
        new BadRequestException(
          "This page already has 100 saved filters, the most it can keep. Delete one you no longer use, then save this one.",
        ),
      );
      expect(repo.count).toHaveBeenCalledWith({
        where: { userId: USER, surface: "bills" },
      });
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("answers a taken name with a 409 that names it", async () => {
      repo.save.mockRejectedValue(
        uniqueViolation(SAVED_FILTER_NAME_UNIQUE_INDEX),
      );
      await expect(service.create(USER, dto)).rejects.toThrow(
        new ConflictException(
          'This page already has a saved filter named "Rent". Choose another name.',
        ),
      );
    });

    it("does not take another database error for a taken name", async () => {
      const other = uniqueViolation("saved_filters_pkey");
      repo.save.mockRejectedValue(other);
      await expect(service.create(USER, dto)).rejects.toBe(other);
    });
  });

  describe("update", () => {
    it("changes only what was sent, on the locked row of the caller", async () => {
      await expect(
        service.update(USER, "f-1", { name: "Lunch" }),
      ).resolves.toEqual(view({ name: "Lunch" }));
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: "f-1", userId: USER },
        lock: { mode: "pessimistic_write" },
      });
      expect(repo.save).toHaveBeenCalledWith(row({ name: "Lunch" }));

      await service.update(USER, "f-1", { filters: { search: "dinner" } });
      expect(repo.save).toHaveBeenLastCalledWith(
        row({ filters: { search: "dinner" } }),
      );
    });

    it("refuses a request that changes nothing", async () => {
      for (const dto of [{}, { name: null, filters: null }]) {
        await expect(
          service.update(USER, "f-1", dto as never),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(repo.findOne).not.toHaveBeenCalled();
    });

    it("answers 404 for a row that is not the caller's", async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(
        service.update(USER, "f-2", { name: "Lunch" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("answers a taken name with a 409", async () => {
      repo.save.mockRejectedValue(
        uniqueViolation(SAVED_FILTER_NAME_UNIQUE_INDEX),
      );
      await expect(
        service.update(USER, "f-1", { name: "Rent" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it("deletes the caller's row, and answers 404 for any other", async () => {
    await expect(service.remove(USER, "f-1")).resolves.toBeUndefined();
    expect(repo.delete).toHaveBeenCalledWith({ id: "f-1", userId: USER });

    repo.delete.mockResolvedValue({ affected: 0 });
    await expect(service.remove(USER, "f-2")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
