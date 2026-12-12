import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { JointCategoriesService } from "./joint-categories.service";
import { AccountDelegate } from "../delegation/entities/account-delegate.entity";
import { getRequestContext } from "../common/request-context";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("JointCategoriesService", () => {
  let service: JointCategoriesService;
  let jointAccounts: Record<string, jest.Mock>;
  let categoriesService: Record<string, jest.Mock>;
  let delegatesRepo: Record<string, jest.Mock>;
  let crossOwnerAccess: Record<string, jest.Mock>;
  let categoryGroupsService: Record<string, jest.Mock>;
  /** Whether the RLS bypass was open at each step, in call order. */
  let bypassTrace: Array<[string, boolean]>;

  const GRANTEE = "11111111-1111-4111-8111-111111111111";
  const OWNER = "22222222-2222-4222-8222-222222222222";
  const ACCOUNT_ID = "33333333-3333-4333-8333-333333333333";
  const CATEGORY_ID = "44444444-4444-4444-8444-444444444444";

  const access = {
    account: { id: ACCOUNT_ID, userId: OWNER, accountType: "CHEQUING" },
    ownerUserId: OWNER,
    via: "delegation" as const,
  };

  const dto = { name: "Daycare" };

  const trace = (step: string) => {
    bypassTrace = [...bypassTrace, [step, !!getRequestContext()?.system]];
  };

  beforeEach(() => {
    bypassTrace = [];
    delegatesRepo = {
      findOne: jest.fn().mockImplementation(() => {
        trace("capability-read");
        return Promise.resolve({ id: "d1", categoriesCanCreate: true });
      }),
    };
    const scoped = createScopedDbMocks([
      [AccountDelegate, delegatesRepo as never],
    ]);
    jointAccounts = {
      jointAccessFor: jest.fn().mockImplementation(() => {
        trace("account-read");
        return Promise.resolve(access);
      }),
    };
    categoriesService = {
      create: jest.fn().mockImplementation(() => {
        trace("write");
        return Promise.resolve({ id: CATEGORY_ID, userId: OWNER, ...dto });
      }),
    };
    crossOwnerAccess = {
      assertAccessStillHeld: jest.fn().mockResolvedValue(undefined),
    };
    categoryGroupsService = {
      create: jest.fn().mockImplementation(() => {
        trace("group-write");
        return Promise.resolve({ id: "group-1", userId: OWNER, name: "Kids" });
      }),
    };
    service = new JointCategoriesService(
      scoped.dataSource as never,
      jointAccounts as never,
      categoriesService as never,
      crossOwnerAccess as never,
      categoryGroupsService as never,
    );
  });

  /** The `beforeWrite` hook the service handed `CategoriesService.create`. */
  function capturedBeforeWrite(): (m: unknown) => Promise<void> {
    const options = categoriesService.create.mock.calls[0][2];
    return options.beforeWrite;
  }

  it("creates on the OWNER's ledger, not the caller's", async () => {
    const created = await service.create(GRANTEE, ACCOUNT_ID, dto as never);

    expect(categoriesService.create).toHaveBeenCalledWith(OWNER, dto, {
      beforeWrite: expect.any(Function),
    });
    expect(created).toEqual({
      id: CATEGORY_ID,
      userId: OWNER,
      name: "Daycare",
    });
  });

  it("gates the account on READ -- the picker's own gate, not the row-write flags", async () => {
    await service.create(GRANTEE, ACCOUNT_ID, dto as never);

    // "edit" or "create" here would refuse a grantee who may edit the
    // register but not add rows to it, for a capability the owner granted
    // outright; the acting-as POST /categories consults no account grant.
    expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
      GRANTEE,
      ACCOUNT_ID,
      "read",
    );
  });

  it("reads the capability for THIS pair of users, under an active delegation", async () => {
    await service.create(GRANTEE, ACCOUNT_ID, dto as never);

    expect(delegatesRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerUserId: OWNER,
          delegateUserId: GRANTEE,
          status: "active",
        },
      }),
    );
  });

  it("refuses without categoriesCanCreate, before anything is written", async () => {
    delegatesRepo.findOne.mockResolvedValue({
      id: "d1",
      categoriesCanCreate: false,
    });

    await expect(
      service.create(GRANTEE, ACCOUNT_ID, dto as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(categoriesService.create).not.toHaveBeenCalled();
  });

  it("refuses when the delegation is gone, before anything is written", async () => {
    delegatesRepo.findOne.mockResolvedValue(null);

    await expect(
      service.create(GRANTEE, ACCOUNT_ID, dto as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(categoriesService.create).not.toHaveBeenCalled();
  });

  it("refuses an account that is not shared jointly, before anything is written", async () => {
    jointAccounts.jointAccessFor.mockRejectedValue(new NotFoundException());

    await expect(
      service.create(GRANTEE, ACCOUNT_ID, dto as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(delegatesRepo.findOne).not.toHaveBeenCalled();
    expect(categoriesService.create).not.toHaveBeenCalled();
  });

  it("decides authorization before the RLS bypass opens", async () => {
    await service.create(GRANTEE, ACCOUNT_ID, dto as never);

    // Both authorization reads run under the caller's own identity; only the
    // owner-scoped write is inside withSystemContext.
    expect(bypassTrace).toEqual([
      ["account-read", false],
      ["capability-read", false],
      ["write", true],
    ]);
  });

  describe("the in-transaction re-check (INV-DELEGATION-001)", () => {
    let manager: { query: jest.Mock };

    beforeEach(() => {
      manager = {
        query: jest.fn().mockResolvedValue([{ categories_can_create: true }]),
      };
    });

    it("re-asserts the joint READ grant on the write's own manager", async () => {
      await service.create(GRANTEE, ACCOUNT_ID, dto as never);
      await capturedBeforeWrite()(manager);

      expect(crossOwnerAccess.assertAccessStillHeld).toHaveBeenCalledWith(
        manager,
        GRANTEE,
        ACCOUNT_ID,
        "read",
        { joint: true },
      );
    });

    it("re-reads the capability FOR SHARE for this pair of users", async () => {
      await service.create(GRANTEE, ACCOUNT_ID, dto as never);
      await capturedBeforeWrite()(manager);

      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toMatch(/categories_can_create/);
      expect(sql).toMatch(/status = 'active'/);
      expect(sql).toMatch(/FOR SHARE/);
      expect(params).toEqual([OWNER, GRANTEE]);
    });

    it("refuses when the capability was withdrawn after the first check", async () => {
      manager.query.mockResolvedValue([{ categories_can_create: false }]);
      await service.create(GRANTEE, ACCOUNT_ID, dto as never);

      await expect(capturedBeforeWrite()(manager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it("refuses when the delegation is gone after the first check", async () => {
      manager.query.mockResolvedValue([]);
      await service.create(GRANTEE, ACCOUNT_ID, dto as never);

      await expect(capturedBeforeWrite()(manager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it("propagates the grant re-check's refusal without reading further", async () => {
      crossOwnerAccess.assertAccessStillHeld.mockRejectedValue(
        new NotFoundException(),
      );
      await service.create(GRANTEE, ACCOUNT_ID, dto as never);

      await expect(capturedBeforeWrite()(manager)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(manager.query).not.toHaveBeenCalled();
    });
  });

  describe("createGroup (CT-9: the category-create policy)", () => {
    const groupDto = { name: "Kids" };

    it("creates the group on the OWNER's ledger after the same two checks", async () => {
      const created = await service.createGroup(
        GRANTEE,
        ACCOUNT_ID,
        groupDto as never,
      );

      expect(jointAccounts.jointAccessFor).toHaveBeenCalledWith(
        GRANTEE,
        ACCOUNT_ID,
        "read",
      );
      expect(categoryGroupsService.create).toHaveBeenCalledWith(
        OWNER,
        groupDto,
        { beforeWrite: expect.any(Function) },
      );
      expect(created).toEqual({ id: "group-1", userId: OWNER, name: "Kids" });
      expect(bypassTrace).toEqual([
        ["account-read", false],
        ["capability-read", false],
        ["group-write", true],
      ]);
    });

    it("refuses without categoriesCanCreate, before anything is written", async () => {
      delegatesRepo.findOne.mockResolvedValue({
        id: "d1",
        categoriesCanCreate: false,
      });

      await expect(
        service.createGroup(GRANTEE, ACCOUNT_ID, groupDto as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(categoryGroupsService.create).not.toHaveBeenCalled();
    });

    it("re-checks the capability on the write's own manager", async () => {
      await service.createGroup(GRANTEE, ACCOUNT_ID, groupDto as never);
      const { beforeWrite } = categoryGroupsService.create.mock.calls[0][2];
      const manager = {
        query: jest.fn().mockResolvedValue([{ categories_can_create: false }]),
      };

      await expect(beforeWrite(manager)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(crossOwnerAccess.assertAccessStillHeld).toHaveBeenCalledWith(
        manager,
        GRANTEE,
        ACCOUNT_ID,
        "read",
        { joint: true },
      );
    });
  });
});
