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
  let transportId: string;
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
    transportId = transport.id;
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
    // A negated group term keeps a row with no category at all: a plain
    // uncategorized row, and a split whose only line has none.
    await save("Uncategorized", {});
    const bare = await save("Split bare", { isSplit: true, amount: -5 });
    const bareLine = await dataSource.manager.save(
      dataSource.manager.create(TransactionSplit, {
        transactionId: bare.id,
        categoryId: null,
        amount: -5,
      }),
    );
    splitLabels.set(bareLine.id, "Split bare/none");
  });

  afterAll(async () => {
    await module.close();
  });

  /**
   * The ids the search keeps among `owners`' rows (the searcher's own by
   * default); a joint register's scope widens to the owner's rows the same way.
   */
  async function transactions(
    input: string,
    owners: string[] = [userId],
  ): Promise<string[]> {
    const qb = dataSource
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id", "id")
      .where("t.userId IN (:...owners)", { owners });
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
    ["-group:auto", ["Home", "Split bare", "Uncategorized", "Ungrouped"]],
    ["-group:*", ["Split bare", "Uncategorized", "Ungrouped"]],
    ["group:auto -group:home", ["Child", "Direct", "Grandchild", "Split"]],
    // A value list: any one of the groups.
    [
      'group:="Automobile Expenses"|"Home"',
      ["Child", "Direct", "Grandchild", "Home", "Split"],
    ],
    ['group:="home"|"nothing"', ["Home"]],
    ['group:"auto"|"hom"', ["Child", "Direct", "Grandchild", "Home", "Split"]],
    [
      '-group:="Automobile Expenses"|"Home"',
      ["Split bare", "Uncategorized", "Ungrouped"],
    ],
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

  it("split grain reads a value list against each line", async () => {
    await expect(
      splitRows('group:="Home"|"Automobile Expenses"'),
    ).resolves.toEqual(["Child", "Direct", "Grandchild", "Home", "Split/Fuel"]);
  });

  it("split grain keeps the uncategorized lines under a negated term", async () => {
    await expect(splitRows("-group:*")).resolves.toEqual([
      "Split bare/none",
      "Split/Other",
      "Uncategorized",
      "Ungrouped",
    ]);
  });

  /**
   * The group set is uncorrelated, so it binds its own owner rather than
   * leaning on row-level security, which this suite runs without
   * (`RLS_MODE=off`, the default). A second user holds a same-named group;
   * the rows planted across tenants below are what an unscoped set would
   * attribute to the wrong owner's group. Last in the file: its rows would
   * otherwise join the negated cases above.
   */
  describe("owner scoping", () => {
    let otherId: string;

    beforeAll(async () => {
      otherId = (await createTestUserDirect(dataSource)).id;
      const otherAccount = await createTestAccount(dataSource, otherId, {
        name: "Other chequing",
        currencyCode: "USD",
      });
      const [{ id: otherGroup }]: Array<{ id: string }> =
        await dataSource.query(
          `INSERT INTO category_groups (user_id, name) VALUES ($1, 'Automobile Expenses') RETURNING id`,
          [otherId],
        );
      const car = await createTestCategory(dataSource, otherId, {
        name: "Car",
      });
      await dataSource.query(
        `UPDATE categories SET category_group_id = $2 WHERE id = $1`,
        [car.id, otherGroup],
      );
      // The other user's category hung under this user's grouped parent.
      const stray = await createTestCategory(dataSource, otherId, {
        name: "Stray",
        parentId: transportId,
      });

      const save = async (
        label: string,
        owner: string,
        accountId: string,
        categoryId: string,
      ) => {
        const row = await dataSource.manager.save(
          dataSource.manager.create(Transaction, {
            userId: owner,
            accountId,
            currencyCode: "USD",
            transactionDate: "2026-03-10",
            amount: -10,
            categoryId,
          }),
        );
        labels.set(row.id, label);
      };
      await save("Other/Car", otherId, otherAccount.id, car.id);
      await save("Other/Stray", otherId, otherAccount.id, stray.id);
      // This user's row naming the other user's grouped category.
      await save("Planted", userId, account.id, car.id);
    });

    it("never matches a category through another owner's group", async () => {
      await expect(transactions("group:auto")).resolves.toEqual([
        "Child",
        "Direct",
        "Grandchild",
        "Split",
      ]);
    });

    it("matches each row against its own owner's categories", async () => {
      await expect(transactions("group:auto", [otherId])).resolves.toEqual([
        "Other/Car",
      ]);
      // A scope spanning both owners (a joint register's widened scope):
      // every row is read against the groups of the user who owns it.
      await expect(
        transactions("group:auto", [userId, otherId]),
      ).resolves.toEqual([
        "Child",
        "Direct",
        "Grandchild",
        "Other/Car",
        "Split",
      ]);
    });
  });
});
