import * as pg from "pg";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * `main.ts` makes PostgreSQL DATE (OID 1082) come back as text, so at runtime
 * `Account.paymentStartDate`, `dateAcquired` and `closedDate` are 'YYYY-MM-DD'.
 * The update path wrote `new Date(dto.x)` (UTC midnight), which TypeORM
 * serializes with LOCAL getters: one day early on a server west of Greenwich.
 * Run with `TZ=America/New_York` to see the old code fail; under CI's `TZ=UTC`
 * the source scan in `payment-frequency.timezone.spec.ts` holds the rule.
 */
describe("Account DATE columns round-trip as text (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let accounts: AccountsService;
  let userId: string;
  let accountId: string;
  const previousDateParser = pg.types.getTypeParser(1082);

  beforeAll(async () => {
    // What main.ts installs at boot; the integration harness does not.
    pg.types.setTypeParser(1082, (val: string) => val);
    module = await createIntegrationModule([AccountsModule]);
    db = module.get(DataSource);
    accounts = module.get(AccountsService);
  });

  afterAll(async () => {
    pg.types.setTypeParser(1082, previousDateParser);
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await createTestAccount(db, userId, {
        name: "Loan",
        accountType: "LOAN",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
  });

  const stored = async (column: string) =>
    (
      await db.query(
        `SELECT TO_CHAR(${column}, 'YYYY-MM-DD') AS d FROM accounts WHERE id = $1`,
        [accountId],
      )
    )[0].d;

  it("stores the requested payment start date and acquisition date on the same day", async () => {
    await withUserContext(userId, () =>
      accounts.update(userId, accountId, {
        paymentStartDate: "2026-01-15",
        dateAcquired: "2026-03-01",
      }),
    );

    expect(await stored("payment_start_date")).toBe("2026-01-15");
    expect(await stored("date_acquired")).toBe("2026-03-01");
  });

  it("derives the term end date from the stored start date", async () => {
    await withUserContext(userId, () =>
      accounts.update(userId, accountId, {
        paymentStartDate: "2026-01-31",
        termMonths: 1,
      }),
    );

    expect(await stored("payment_start_date")).toBe("2026-01-31");
    expect(await stored("term_end_date")).toBe("2026-02-28");
  });

  it("stores the closing day as the server's local calendar day", async () => {
    await withUserContext(userId, () => accounts.close(userId, accountId));

    const local = new Date();
    const ymd = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    expect(await stored("closed_date")).toBe(ymd);
  });
});
