import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { todayInTimezone } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { ScheduledTransactionsController } from "@/scheduled-transactions/scheduled-transactions.controller";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { CreateTransactionRuleDto } from "@/transaction-rules/dto/create-transaction-rule.dto";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionRulesService } from "@/transaction-rules/transaction-rules.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-RULE-001: a structural action never runs on a row a non-owner actor
 * writes in the owner's account. The auto-post cron posts as the owner, with
 * no actor of its own, so the actor of an automatic posting is whoever last
 * wrote what it posts: the schedule, and the occurrence's override when it has
 * one. A schedule or override an acting delegate (bills section) wrote is
 * posted with the owner's structural rules skipped, as the delegate's own
 * manual post is; one the owner wrote last runs them. Drives the real hourly
 * cron (`processAutoPostTransactions`) against PostgreSQL, and the controller
 * with an acting identity, as the delegate's request reaches it.
 */
describe("Auto-post of a schedule a delegate wrote (integration)", () => {
  jest.setTimeout(240000);

  const PAYEE = "LOAN PAYMENT 0001";

  let module: TestingModule;
  let dataSource: DataSource;
  let controller: ScheduledTransactionsController;
  let scheduled: ScheduledTransactionsService;
  let rules: TransactionRulesService;
  let ownerId: string;
  let checkingId: string;
  let loanId: string;
  let due: string;

  const asOwner = <T>(fn: () => Promise<T>) => withUserContext(ownerId, fn);
  const delegateReq = () => ({
    user: { id: ownerId, isActing: true, delegationId: "delegation-1" },
  });
  const ownerReq = () => ({ user: { id: ownerId } });

  const scheduleDto = () =>
    ({
      accountId: checkingId,
      name: "Loan",
      payeeName: PAYEE,
      amount: -250,
      currencyCode: "USD",
      frequency: "MONTHLY",
      nextDueDate: due,
      startDate: due,
      autoPost: true,
    }) as never;

  const postedRows = async (scheduleId: string) =>
    dataSource.query(
      `SELECT t.id, t.is_transfer, t.linked_transaction_id
         FROM scheduled_transaction_postings p
         JOIN transactions t ON t.id = p.transaction_id
        WHERE p.scheduled_transaction_id = $1`,
      [scheduleId],
    );

  const loanRows = async (): Promise<number> =>
    Number(
      (
        await dataSource.query(
          `SELECT COUNT(*) AS n FROM transactions WHERE account_id = $1`,
          [loanId],
        )
      )[0].n,
    );

  const runCron = () => scheduled.processAutoPostTransactions();

  /** The owner's own rule: a loan payment becomes a transfer to the loan. */
  const ownerConvertRule = () =>
    asOwner(() =>
      rules.create(ownerId, {
        name: "Loan payments",
        triggers: ["create"],
        condition: { field: "payeeText", op: "contains", value: "LOAN" },
        actions: [{ type: "convert_to_transfer", toAccountId: loanId }],
      } as unknown as CreateTransactionRuleDto),
    );

  const expectPlainPost = async (scheduleId: string) => {
    const posted = await postedRows(scheduleId);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      is_transfer: false,
      linked_transaction_id: null,
    });
    expect(await loanRows()).toBe(0);
  };

  const expectConvertedPost = async (scheduleId: string) => {
    const posted = await postedRows(scheduleId);
    expect(posted).toHaveLength(1);
    expect(posted[0].is_transfer).toBe(true);
    expect(await loanRows()).toBe(1);
  };

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      TransactionRulesModule,
      ScheduledTransactionsModule,
    ]);
    dataSource = module.get(DataSource);
    controller = module.get(ScheduledTransactionsController);
    scheduled = module.get(ScheduledTransactionsService);
    rules = module.get(TransactionRulesService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "transaction_rule_applications",
      "transaction_rules",
      "action_history",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    // No preference row: the cron buckets the user as UTC, and so does this.
    due = todayInTimezone("UTC")!;
    ownerId = (await createTestUserDirect(dataSource)).id;
    checkingId = (
      await createTestAccount(dataSource, ownerId, {
        name: "Checking",
        currencyCode: "USD",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    loanId = (
      await createTestAccount(dataSource, ownerId, {
        name: "Loan",
        accountType: "LOAN",
        currencyCode: "USD",
        openingBalance: -5000,
        currentBalance: -5000,
      })
    ).id;
    await ownerConvertRule();
  });

  it("posts a schedule the delegate created without the owner's structural rules", async () => {
    const created = await asOwner(() =>
      controller.create(delegateReq(), scheduleDto()),
    );
    await runCron();
    await expectPlainPost(created.id);
  });

  it("posts a schedule the delegate edited last without them", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.update(delegateReq(), created.id, { amount: -275 } as never),
    );
    await runCron();
    await expectPlainPost(created.id);
  });

  it("posts an occurrence whose override the delegate wrote without them", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.createOverride(delegateReq(), created.id, {
        originalDate: due,
        overrideDate: due,
        amount: -260,
      } as never),
    );
    await runCron();
    await expectPlainPost(created.id);
  });

  it("posts an occurrence whose override the delegate edited without them", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    const override = await asOwner(() =>
      controller.createOverride(ownerReq(), created.id, {
        originalDate: due,
        overrideDate: due,
        amount: -260,
      } as never),
    );
    await asOwner(() =>
      controller.updateOverride(delegateReq(), created.id, override.id, {
        amount: -265,
      } as never),
    );
    await runCron();
    await expectPlainPost(created.id);
  });

  it("runs the owner's structural rules on a schedule the owner wrote", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    await runCron();
    await expectConvertedPost(created.id);
  });

  it("runs them again once the owner has changed the delegate's schedule", async () => {
    const created = await asOwner(() =>
      controller.create(delegateReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.update(ownerReq(), created.id, { amount: -255 } as never),
    );
    await runCron();
    await expectConvertedPost(created.id);
  });

  // Whose write the posting is follows a change to WHAT it posts. A pause, a
  // resume or a form resent unchanged is not one, in either direction: a
  // delegate who only pauses the owner's loan schedule must not switch the
  // owner's transfer rule off, and the owner pausing the delegate's schedule
  // must not run the owner's rules on the delegate's content.
  it("keeps the owner's rules when the delegate only pauses and resumes the owner's schedule", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.update(delegateReq(), created.id, {
        isActive: false,
      } as never),
    );
    await asOwner(() =>
      controller.update(delegateReq(), created.id, {
        isActive: true,
        reminderDaysBefore: 5,
      } as never),
    );
    await runCron();
    await expectConvertedPost(created.id);
  });

  it("keeps the owner's rules when the delegate resends the owner's schedule unchanged", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.update(delegateReq(), created.id, scheduleDto()),
    );
    await runCron();
    await expectConvertedPost(created.id);
  });

  it("keeps the delegate's schedule the delegate's when the owner only pauses and resumes it", async () => {
    const created = await asOwner(() =>
      controller.create(delegateReq(), scheduleDto()),
    );
    await asOwner(() =>
      controller.update(ownerReq(), created.id, { isActive: false } as never),
    );
    await asOwner(() =>
      controller.update(ownerReq(), created.id, { isActive: true } as never),
    );
    await runCron();
    await expectPlainPost(created.id);
  });

  it("keeps the owner's rules when the delegate only switches an occurrence's auto-post", async () => {
    const created = await asOwner(() =>
      controller.create(ownerReq(), scheduleDto()),
    );
    const override = await asOwner(() =>
      controller.createOverride(ownerReq(), created.id, {
        originalDate: due,
        overrideDate: due,
        amount: -260,
      } as never),
    );
    await asOwner(() =>
      controller.updateOverride(delegateReq(), created.id, override.id, {
        autoPost: true,
        amount: -260,
      } as never),
    );
    await runCron();
    await expectConvertedPost(created.id);
  });
});
