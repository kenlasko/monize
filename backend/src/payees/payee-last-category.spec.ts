import { Test, TestingModule } from "@nestjs/testing";
import { NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { PayeeDetailService } from "./payee-detail.service";
import { PayeesService } from "./payees.service";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER_ID = "user-1";
const PAYEE_ID = "payee-1";

/**
 * The payee's last-used category (issue #2615): what the transaction form
 * offers for a payee that has no default category. The SQL itself is proven
 * against PostgreSQL in `payee-last-category.integration.spec.ts`; this spec
 * holds the clauses the answer depends on and the shape of the reply.
 */
describe("PayeeDetailService.getLastUsedCategory", () => {
  let service: PayeeDetailService;
  let payeesService: Record<string, jest.Mock>;
  let mockDataSource: DataSourceMock;
  let txManager: ManagerMock;

  function queryBuilder(row: unknown) {
    return {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue(row),
    };
  }

  beforeEach(async () => {
    payeesService = {
      findOne: jest.fn().mockResolvedValue({ id: PAYEE_ID, userId: USER_ID }),
    };
    const { manager, dataSource } = createScopedDbMocks([]);
    txManager = manager;
    mockDataSource = dataSource;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayeeDetailService,
        { provide: DataSource, useValue: mockDataSource },
        { provide: PayeesService, useValue: payeesService },
      ],
    }).compile();
    service = module.get(PayeeDetailService);
  });

  it("refuses a payee the caller does not own before reading anything", async () => {
    payeesService.findOne.mockRejectedValue(new NotFoundException());

    await expect(
      service.getLastUsedCategory(USER_ID, PAYEE_ID),
    ).rejects.toThrow(NotFoundException);
    expect(txManager.createQueryBuilder).not.toHaveBeenCalled();
  });

  it("answers the category of the newest categorized ordinary row", async () => {
    const qb = queryBuilder({ categoryId: "cat-groceries" });
    txManager.createQueryBuilder.mockReturnValue(qb);

    await expect(
      service.getLastUsedCategory(USER_ID, PAYEE_ID),
    ).resolves.toEqual({ categoryId: "cat-groceries" });

    const clauses = qb.andWhere.mock.calls.map((call) => call[0]);
    expect(clauses).toEqual(
      expect.arrayContaining([
        "t.payee_id = :payeeId",
        "t.category_id IS NOT NULL",
        "(t.status IS NULL OR t.status <> 'VOID')",
        "t.parent_transaction_id IS NULL",
        "t.is_split = false",
        "t.is_transfer = false",
      ]),
    );
    // The register's newest-first order, then one row.
    expect(qb.orderBy).toHaveBeenCalledWith(
      "t.transactionDate",
      "DESC",
      undefined,
    );
    expect(qb.addOrderBy).toHaveBeenCalledWith("t.createdAt", "DESC");
    expect(qb.limit).toHaveBeenCalledWith(1);
  });

  it("answers null when the payee has no categorized ordinary row", async () => {
    txManager.createQueryBuilder.mockReturnValue(queryBuilder(undefined));

    await expect(
      service.getLastUsedCategory(USER_ID, PAYEE_ID),
    ).resolves.toEqual({ categoryId: null });
  });

  it("narrows the rows to an acting delegate's READ-granted accounts", async () => {
    const qb = queryBuilder(undefined);
    txManager.createQueryBuilder.mockReturnValue(qb);

    await service.getLastUsedCategory(USER_ID, PAYEE_ID, ["acc-a"]);

    expect(qb.andWhere).toHaveBeenCalledWith(
      "t.account_id IN (:...delegateScopeAccountIds)",
      { delegateScopeAccountIds: ["acc-a"] },
    );
  });

  it("matches nothing for a delegate granted no account", async () => {
    const qb = queryBuilder(undefined);
    txManager.createQueryBuilder.mockReturnValue(qb);

    await expect(
      service.getLastUsedCategory(USER_ID, PAYEE_ID, []),
    ).resolves.toEqual({ categoryId: null });
    expect(qb.andWhere).toHaveBeenCalledWith("1 = 0");
  });
});
