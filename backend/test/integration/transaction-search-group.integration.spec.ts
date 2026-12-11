import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { Account } from "@/accounts/entities/account.entity";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { applyParsedSearch } from "@/transactions/apply-transaction-search";
import { parseTransactionSearch } from "@/transactions/transaction-search-query.util";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/** `group:` matches the EFFECTIVE category group, at both grains. */
describe("transaction search group: (integration)", () => {
  const EN = { numberFormat: "en-US", dateFormat: "YYYY-MM-DD" };
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let account: Account;
  const labels = new Map<string, string>();
  const splitLabels = new Map<string, string>();

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    dataSource = module.get(DataSource);
    await cleanTables(dataSource, [
      "transaction_splits",
      "transactions",
      "categories",
      "category_groups",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    account = await createTestAccount(dataSource, userId, {
      name: "Chequing",
      currencyCode: "USD",
    });

    const groupRows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO category_groups (user_id, name) VALUES ($1, 'Automobile Expenses'), ($1, 'Home') RETURNING id`,
      [userId],
    );
    const [autoGroup, homeGroup] = groupRows.map((r) => r.id);
    const withGroup = (id: string, groupId: string) =>
      dataSource.query(
        `UPDATE categories SET category_group_id = $2 WHERE id = $1`,
        [id, groupId],
      );

    // Transport (group Automobile Expenses) > Fuel (inherits) > Premium (inherits);
    // Utilities (group Home); Other has no group anywhere.
    const transport = await createTestCategory(dataSource, userId, {
      name: "Transport",
    });
    await withGroup(transport.id, autoGroup);
    const fuel = await createTestCategory(dataSource, userId, {
      name: "Fuel",
      parentId: transport.id,
    });
    const premium = await createTestCategory(dataSource, userId, {
      name: "Premium",
      parentId: fuel.id,
    });
    const utilities = await createTestCategory(dataSource, userId, {
      name: "Utilities",
    });
    await withGroup(utilities.id, homeGroup);
    const other = await createTestCategory(dataSource, userId, {
      name: "Other",
    });

    const save = async (label: string, fields: Partial<Transaction>) => {
      const row = await dataSource.manager.save(
        dataSource.manager.create(Transaction, {
          userId,
          accountId: account.id,
          currencyCode: "USD",
          transactionDate: "2026-03-10",
          amount: -10,
          ...fields,
        }),
      );
      labels.set(row.id, label);
      return row;
    };
    await save("Direct", { categoryId: transport.id });
    await save("Child", { categoryId: fuel.id });
    await save("Grandchild", { categoryId: premium.id });
    await save("Home", { categoryId: utilities.id });
    await save("Ungrouped", { categoryId: other.id });
    const split = await save("Split", { isSplit: true, amount: -30 });
    for (const [name, categoryId] of [
      ["Fuel", fuel.id],
      ["Other", other.id],
    ] as const) {
      const line = await dataSource.manager.save(
        dataSource.manager.create(TransactionSplit, {
          transactionId: split.id,
          categoryId,
          amount: -15,
        }),
      );
      splitLabels.set(line.id, `Split/${name}`);
    }
  });

  afterAll(async () => {
    await module.close();
  });

  async function transactions(input: string): Promise<string[]> {
    const qb = dataSource
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id", "id")
      .where("t.userId = :userId", { userId });
    applyParsedSearch(qb, parseTransactionSearch(input, EN), {
      transaction: "t",
      grain: "transaction",
      paramPrefix: "srch",
    });
    const rows: Array<{ id: string }> = await qb.getRawMany();
    return rows.map((r) => labels.get(r.id) as string).sort();
  }

  async function splitRows(input: string): Promise<string[]> {
    const qb = dataSource
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .leftJoin("t.splits", "ts")
      .select("t.id", "tid")
      .addSelect("ts.id", "sid")
      .where("t.userId = :userId", { userId });
    applyParsedSearch(qb, parseTransactionSearch(input, EN), {
      transaction: "t",
      splits: "ts",
      grain: "split",
      paramPrefix: "srch",
    });
    const rows: Array<{ tid: string; sid: string | null }> =
      await qb.getRawMany();
    return rows
      .map((r) =>
        r.sid
          ? (splitLabels.get(r.sid) as string)
          : (labels.get(r.tid) as string),
      )
      .sort();
  }

  it.each<[string, string[]]>([
    ["group:auto", ["Child", "Direct", "Grandchild", "Split"]],
    ["group:AUTOMOBILE", ["Child", "Direct", "Grandchild", "Split"]],
    [
      'group:="Automobile Expenses"',
      ["Child", "Direct", "Grandchild", "Split"],
    ],
    ["group:=auto", []],
    ["group:auto*", ["Child", "Direct", "Grandchild", "Split"]],
    ["group:home", ["Home"]],
    ["-group:auto", ["Home", "Ungrouped"]],
    ["group:auto -group:home", ["Child", "Direct", "Grandchild", "Split"]],
  ])("transaction grain %j", async (input, expected) => {
    await expect(transactions(input)).resolves.toEqual(expected);
  });

  it("split grain hydrates only the matching split line", async () => {
    await expect(splitRows("group:auto")).resolves.toEqual([
      "Child",
      "Direct",
      "Grandchild",
      "Split/Fuel",
    ]);
  });
});
