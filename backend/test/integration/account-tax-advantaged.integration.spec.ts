import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * The tax-advantaged account flag (issue #3002) round-trips through create and
 * edit, on a single account and on both halves of an investment pair, and an
 * edit's undo puts it back. The Tax Summary reads it (CT-7, INV-TAXSUM-001;
 * `tax-summary-v2.integration.spec.ts`).
 */
describe("Tax-advantaged account flag (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let accounts: AccountsService;
  let history: ActionHistoryService;
  let userId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const flagOf = async (id: string) =>
    (await db.manager.findOneByOrFail(Account, { id })).isTaxAdvantaged;

  beforeAll(async () => {
    module = await createIntegrationModule([AccountsModule]);
    db = module.get(DataSource);
    accounts = module.get(AccountsService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, ["action_history", "accounts", "users"]);
    userId = (await createTestUserDirect(db)).id;
  });

  it("defaults to false, and is stored on create and changed on edit", async () => {
    const plain = (await asUser(() =>
      accounts.create(userId, {
        name: "Chequing",
        accountType: AccountType.CHEQUING,
        currencyCode: "USD",
      } as never),
    )) as Account;
    const rrsp = (await asUser(() =>
      accounts.create(userId, {
        name: "RRSP",
        accountType: AccountType.SAVINGS,
        currencyCode: "USD",
        isTaxAdvantaged: true,
      } as never),
    )) as Account;

    expect(await flagOf(plain.id)).toBe(false);
    expect(await flagOf(rrsp.id)).toBe(true);

    await asUser(() =>
      accounts.update(userId, rrsp.id, { isTaxAdvantaged: false }),
    );
    expect(await flagOf(rrsp.id)).toBe(false);
  });

  it("flags both halves of an investment pair, on create and on edit", async () => {
    const { cashAccount, brokerageAccount } = (await asUser(() =>
      accounts.create(userId, {
        name: "RRSP",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        createInvestmentPair: true,
        isTaxAdvantaged: true,
      } as never),
    )) as { cashAccount: Account; brokerageAccount: Account };

    expect(await flagOf(cashAccount.id)).toBe(true);
    expect(await flagOf(brokerageAccount.id)).toBe(true);

    await asUser(() =>
      accounts.update(userId, brokerageAccount.id, { isTaxAdvantaged: false }),
    );
    expect(await flagOf(cashAccount.id)).toBe(false);
    expect(await flagOf(brokerageAccount.id)).toBe(false);
  });

  it("undo of an edit restores the flag", async () => {
    const rrsp = (await asUser(() =>
      accounts.create(userId, {
        name: "RRSP",
        accountType: AccountType.SAVINGS,
        currencyCode: "USD",
      } as never),
    )) as Account;
    await asUser(() =>
      accounts.update(userId, rrsp.id, { isTaxAdvantaged: true }),
    );
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));

    expect(await flagOf(rrsp.id)).toBe(false);
  });

  it("undo of a pair's edit restores the flag on both halves", async () => {
    const { cashAccount, brokerageAccount } = (await asUser(() =>
      accounts.create(userId, {
        name: "RRSP",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        createInvestmentPair: true,
      } as never),
    )) as { cashAccount: Account; brokerageAccount: Account };
    await asUser(() =>
      accounts.update(userId, brokerageAccount.id, { isTaxAdvantaged: true }),
    );
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));

    expect(await flagOf(brokerageAccount.id)).toBe(false);
    expect(await flagOf(cashAccount.id)).toBe(false);

    await settlePendingHistoryWrites();
    await asUser(() => history.redo(userId));

    expect(await flagOf(brokerageAccount.id)).toBe(true);
    expect(await flagOf(cashAccount.id)).toBe(true);
  });
});
