import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

/**
 * The factories stamp `created_at` from the JavaScript clock, so a spec that
 * fakes `Date` gets rows created at its faked instant rather than at the
 * database's real time. Without this, a spec faking a date in an earlier month
 * broke as soon as the real calendar moved past it (user-today-bounds, on
 * 2026-12-01): an account with no transactions opened after the faked today.
 */
describe("test factories follow the faked clock (integration)", () => {
  jest.setTimeout(60000);

  // Years before any real run, so the database's own clock can never match.
  const FAKED = "2019-03-15T10:00:00.000Z";

  let module: TestingModule;
  let dataSource: DataSource;

  beforeAll(async () => {
    jest.useFakeTimers({
      now: new Date(FAKED),
      doNotFake: [
        "nextTick",
        "setImmediate",
        "clearImmediate",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "queueMicrotask",
        "hrtime",
        "performance",
      ],
    });
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    jest.useRealTimers();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "payees",
      "categories",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
  });

  it("creates users, accounts, categories and payees at the faked instant", async () => {
    const userId = (await createTestUserDirect(dataSource)).id;
    const accountId = (await createTestAccount(dataSource, userId)).id;
    const categoryId = (await createTestCategory(dataSource, userId)).id;
    const payeeId = (await createTestPayee(dataSource, userId)).id;

    const createdAt = async (table: string, id: string) => {
      const [row] = await dataSource.query(
        `SELECT created_at FROM ${table} WHERE id = $1`,
        [id],
      );
      return new Date(row.created_at).toISOString();
    };

    expect(await createdAt("users", userId)).toBe(FAKED);
    expect(await createdAt("accounts", accountId)).toBe(FAKED);
    expect(await createdAt("categories", categoryId)).toBe(FAKED);
    expect(await createdAt("payees", payeeId)).toBe(FAKED);
  });
});
