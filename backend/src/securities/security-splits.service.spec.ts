import { Test, TestingModule } from "@nestjs/testing";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { DataSource, QueryFailedError } from "typeorm";
import { SecuritySplitsService } from "./security-splits.service";
import { SecuritiesService } from "./securities.service";
import {
  SECURITY_SPLIT_UNIQUE,
  SecuritySplitSource,
} from "./entities/security-split.entity";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SECURITY_ID = "22222222-2222-4222-8222-222222222222";
const SPLIT_ID = "33333333-3333-4333-8333-333333333333";

jest.mock("../common/db/scoped-db", () => ({
  withScopedDb: (_dataSource: unknown, fn: (m: unknown) => unknown) =>
    fn((global as never as { __manager: unknown }).__manager),
}));

function violationOf(constraint: string): QueryFailedError {
  const driverError = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint,
  });
  return new QueryFailedError("INSERT", [], driverError);
}

describe("SecuritySplitsService", () => {
  let service: SecuritySplitsService;
  let securitiesService: { findOne: jest.Mock };
  let repo: Record<string, jest.Mock>;

  const dto = { splitDate: "2022-07-18", newShares: 20, oldShares: 1 };

  function imported(overrides: Record<string, unknown> = {}) {
    return {
      id: SPLIT_ID,
      userId: USER_ID,
      securityId: SECURITY_ID,
      splitDate: "2022-07-18",
      newShares: 3,
      oldShares: 2,
      source: SecuritySplitSource.MICROSOFT_MONEY,
      ...overrides,
    };
  }

  beforeEach(async () => {
    repo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: unknown) => Promise.resolve(data)),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    (global as never as { __manager: unknown }).__manager = {
      getRepository: () => repo,
    };
    securitiesService = {
      findOne: jest.fn().mockResolvedValue({ id: SECURITY_ID }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SecuritySplitsService,
        { provide: DataSource, useValue: {} },
        { provide: SecuritiesService, useValue: securitiesService },
      ],
    }).compile();
    service = module.get(SecuritySplitsService);
  });

  it.each([
    ["findAll", () => service.findAll(USER_ID, SECURITY_ID)],
    ["create", () => service.create(USER_ID, SECURITY_ID, dto)],
    ["update", () => service.update(USER_ID, SECURITY_ID, SPLIT_ID, dto)],
    ["remove", () => service.remove(USER_ID, SECURITY_ID, SPLIT_ID)],
  ])(
    "%s refuses another user's security before touching a row",
    async (_name, call) => {
      securitiesService.findOne.mockRejectedValue(new NotFoundException());

      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
      for (const method of ["find", "findOne", "save", "delete"]) {
        expect(repo[method]).not.toHaveBeenCalled();
      }
    },
  );

  it("lists the security's splits newest first", async () => {
    await service.findAll(USER_ID, SECURITY_ID);

    expect(repo.find).toHaveBeenCalledWith({
      where: { userId: USER_ID, securityId: SECURITY_ID },
      order: { splitDate: "DESC" },
    });
  });

  it("records a split entered by hand as the two numbers given", async () => {
    await service.create(USER_ID, SECURITY_ID, {
      splitDate: "2020-08-31",
      newShares: 1,
      oldShares: 3,
    });

    expect(repo.save).toHaveBeenCalledWith({
      userId: USER_ID,
      securityId: SECURITY_ID,
      splitDate: "2020-08-31",
      newShares: 1,
      oldShares: 3,
      source: SecuritySplitSource.MANUAL,
    });
  });

  describe("a second split on one date", () => {
    it("is a 409 on create and on update", async () => {
      repo.save.mockRejectedValue(violationOf(SECURITY_SPLIT_UNIQUE));
      repo.findOne.mockResolvedValue(imported());

      await expect(
        service.create(USER_ID, SECURITY_ID, dto),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service.update(USER_ID, SECURITY_ID, SPLIT_ID, dto),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("does not claim the date is taken for any other failure", async () => {
      const other = violationOf("some_other_index");
      repo.save.mockRejectedValue(other);

      await expect(service.create(USER_ID, SECURITY_ID, dto)).rejects.toBe(
        other,
      );
    });
  });

  describe("update", () => {
    it("makes a corrected import the person's own entry", async () => {
      repo.findOne.mockResolvedValue(imported());

      await service.update(USER_ID, SECURITY_ID, SPLIT_ID, { newShares: 5 });

      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: SPLIT_ID, userId: USER_ID, securityId: SECURITY_ID },
        // A delete or another edit at the same moment waits, so `save` never
        // writes back an entry that is gone or columns that have moved on.
        lock: { mode: "pessimistic_write" },
      });
      expect(repo.save).toHaveBeenCalledWith(
        imported({ newShares: 5, source: SecuritySplitSource.MANUAL }),
      );
    });

    it("keeps where it came from when the form resends the same values", async () => {
      const stored = imported();
      repo.findOne.mockResolvedValue(stored);

      const result = await service.update(USER_ID, SECURITY_ID, SPLIT_ID, {
        splitDate: "2022-07-18",
        newShares: 3,
        oldShares: 2,
      });

      expect(result).toBe(stored);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("reads a null as a field left alone, since no column is clearable", async () => {
      repo.findOne.mockResolvedValue(imported());

      await service.update(USER_ID, SECURITY_ID, SPLIT_ID, {
        splitDate: null as never,
        oldShares: 1,
      });

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ splitDate: "2022-07-18", oldShares: 1 }),
      );
    });

    it("is a 404 for a split that is not there", async () => {
      await expect(
        service.update(USER_ID, SECURITY_ID, SPLIT_ID, dto),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("deletes only within the user and the security", async () => {
      await service.remove(USER_ID, SECURITY_ID, SPLIT_ID);

      expect(repo.delete).toHaveBeenCalledWith({
        id: SPLIT_ID,
        userId: USER_ID,
        securityId: SECURITY_ID,
      });
    });

    it("is a 404 when nothing was deleted", async () => {
      repo.delete.mockResolvedValue({ affected: 0 });

      await expect(
        service.remove(USER_ID, SECURITY_ID, SPLIT_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
