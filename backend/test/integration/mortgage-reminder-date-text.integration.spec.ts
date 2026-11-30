import * as pg from "pg";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { MortgageReminderService } from "@/accounts/mortgage-reminder.service";
import { EmailService } from "@/notifications/email.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * `main.ts` makes PostgreSQL DATE (OID 1082) come back as text, so at runtime
 * `Account.termEndDate` is 'YYYY-MM-DD' (the entity used to type it `Date`).
 * The renewal reminder called `formatDateYMD` (UTC getters) on it, threw as soon
 * as a mortgage entered its 60-day window, and sent nothing. Unit specs hand the
 * service a mock row, so only a real read with the runtime parser shows it.
 */
describe("Mortgage renewal reminder over a real DATE column (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let service: MortgageReminderService;
  let email: EmailService;
  let sendMail: jest.SpyInstance;

  const previousDateParser = pg.types.getTypeParser(1082);

  beforeAll(async () => {
    // What main.ts installs at boot; the integration harness does not.
    pg.types.setTypeParser(1082, (val: string) => val);
    module = await createIntegrationModule([AccountsModule]);
    db = module.get(DataSource);
    service = module.get(MortgageReminderService);
    email = module.get(EmailService);
  });

  afterAll(async () => {
    pg.types.setTypeParser(1082, previousDateParser);
    await module.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await cleanTables(db, [
      "job_claims",
      "action_history",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    jest.spyOn(email, "getStatus").mockReturnValue({ configured: true });
    sendMail = jest.spyOn(email, "sendMail").mockResolvedValue(undefined);
  });

  it("sends one notice for a mortgage whose term ends within 60 days", async () => {
    const user = await createTestUserDirect(db);
    const account = await createTestAccount(db, user.id, {
      name: "Home Mortgage",
      accountType: "MORTGAGE",
    });
    await db.query(
      `UPDATE accounts SET term_end_date = CURRENT_DATE + 30 WHERE id = $1`,
      [account.id],
    );

    await service.checkMortgageRenewals();

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0]).toBe(user.email);
  });
});
