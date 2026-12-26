import { readdirSync, readFileSync } from "fs";
import { join } from "path";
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
 * An investment pair is one account, so excluding it from net worth excludes
 * both halves (issue #3299): the flag used to stay on the half that was
 * edited, and the cash beside an excluded brokerage still counted.
 */
describe("Net-worth exclusion of an investment pair (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let accounts: AccountsService;
  let history: ActionHistoryService;
  let userId: string;
  let cashId: string;
  let brokerageId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const flags = async () => {
    const flagOf = async (id: string) =>
      (await db.manager.findOneByOrFail(Account, { id })).excludeFromNetWorth;
    return {
      brokerage: await flagOf(brokerageId),
      cash: await flagOf(cashId),
    };
  };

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
    const pair = (await asUser(() =>
      accounts.create(userId, {
        name: "RRSP",
        accountType: AccountType.INVESTMENT,
        currencyCode: "USD",
        createInvestmentPair: true,
      } as never),
    )) as { cashAccount: Account; brokerageAccount: Account };
    cashId = pair.cashAccount.id;
    brokerageId = pair.brokerageAccount.id;
  });

  it("is set and cleared on both halves, from either half", async () => {
    await asUser(() =>
      accounts.update(userId, brokerageId, { excludeFromNetWorth: true }),
    );
    expect(await flags()).toEqual({ brokerage: true, cash: true });

    await asUser(() =>
      accounts.update(userId, cashId, { excludeFromNetWorth: false }),
    );
    expect(await flags()).toEqual({ brokerage: false, cash: false });
  });

  it("is undone and redone on both halves", async () => {
    await asUser(() =>
      accounts.update(userId, brokerageId, { excludeFromNetWorth: true }),
    );
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));
    expect(await flags()).toEqual({ brokerage: false, cash: false });

    await settlePendingHistoryWrites();
    await asUser(() => history.redo(userId));
    expect(await flags()).toEqual({ brokerage: true, cash: true });
  });

  it("gives the cash half back its own exclusion when undone", async () => {
    // As a user could store it before the halves were kept in step.
    await db.query(
      `UPDATE accounts SET exclude_from_net_worth = true WHERE id = $1`,
      [cashId],
    );
    await asUser(() =>
      accounts.update(userId, brokerageId, { excludeFromNetWorth: true }),
    );
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));
    expect(await flags()).toEqual({ brokerage: false, cash: true });

    await settlePendingHistoryWrites();
    await asUser(() => history.redo(userId));
    expect(await flags()).toEqual({ brokerage: true, cash: true });
  });

  describe("the migration that heals pairs saved before", () => {
    const heal = async (
      migration = "_investment_pair_net_worth_exclusion.sql",
    ) => {
      const dir = join(__dirname, "../../../database/migrations");
      const file = readdirSync(dir).find((name) => name.endsWith(migration))!;
      await db.query(readFileSync(join(dir, file), "utf8"));
    };
    const store = (id: string, excluded: boolean) =>
      db.query(
        `UPDATE accounts SET exclude_from_net_worth = $2 WHERE id = $1`,
        [id, excluded],
      );

    it("excludes the cash beside an excluded brokerage, closed or not", async () => {
      await store(brokerageId, true);
      await db.query(`UPDATE accounts SET is_closed = true`);
      await heal();
      expect(await flags()).toEqual({ brokerage: true, cash: true });
    });

    describe("for a grantee who excluded a shared brokerage", () => {
      const JOINT = "_joint_pair_net_worth_exclusion.sql";
      let granteeId: string;
      let delegationId: string;

      const share = (id: string, joint = true) =>
        db.query(
          `INSERT INTO account_delegate_grants
             (delegation_id, account_id, can_read, is_joint)
           VALUES ($1, $2, true, $3)`,
          [delegationId, id, joint],
        );
      const exclude = (id: string) =>
        db.query(
          `INSERT INTO delegate_net_worth_exclusions (delegate_user_id, account_id)
           VALUES ($1, $2)`,
          [granteeId, id],
        );
      const excluded = async () =>
        (
          await db.query(
            `SELECT account_id FROM delegate_net_worth_exclusions
              WHERE delegate_user_id = $1`,
            [granteeId],
          )
        )
          .map((row: { account_id: string }) => row.account_id)
          .sort();

      beforeEach(async () => {
        granteeId = (await createTestUserDirect(db)).id;
        [{ id: delegationId }] = await db.query(
          `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
           VALUES ($1, $2, 'active') RETURNING id`,
          [userId, granteeId],
        );
        await share(brokerageId);
      });

      it("excludes the cash shared with them as joint too, once", async () => {
        await share(cashId);
        await exclude(brokerageId);
        await heal(JOINT);
        await heal(JOINT);
        expect(await excluded()).toEqual([brokerageId, cashId].sort());
        // The owner's own setting is another matter.
        expect(await flags()).toEqual({ brokerage: false, cash: false });
      });

      it("leaves cash that is not shared as joint alone", async () => {
        await share(cashId, false);
        await exclude(brokerageId);
        await heal(JOINT);
        expect(await excluded()).toEqual([brokerageId]);
      });

      it("leaves the brokerage alone when only the cash is excluded", async () => {
        await share(cashId);
        await exclude(cashId);
        await heal(JOINT);
        expect(await excluded()).toEqual([cashId]);
      });
    });

    it("leaves a brokerage alone when only its cash is excluded", async () => {
      await store(cashId, true);
      await heal();
      expect(await flags()).toEqual({ brokerage: false, cash: true });
    });
  });
});
