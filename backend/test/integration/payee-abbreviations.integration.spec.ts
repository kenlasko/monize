import { ConflictException } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { withUserContext } from "@/common/db/with-context";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import {
  EnforcedIntegrationHarness,
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

// docs/specs/payee-abbreviations.md: PAYEE-ABBR-1 against the real
// enforce_abbreviation_namespace trigger, under enforced RLS.
describe("Payee abbreviations (integration)", () => {
  jest.setTimeout(60000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let payees: PayeesService;
  let categories: CategoriesService;
  let userId: string;
  let otherUserId: string;

  const asUser = <T>(fn: () => Promise<T>, id = userId) =>
    withUserContext(id, fn);
  const storedCodes = async (payeeId: string): Promise<string[]> =>
    (
      await db.query(`SELECT abbreviations FROM payees WHERE id = $1`, [
        payeeId,
      ])
    )[0].abbreviations;
  const payeeCount = async () =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*)::int AS n FROM payees WHERE user_id = $1`,
          [userId],
        )
      )[0].n,
    );
  const constraintOf = (error: unknown) =>
    (error as { driverError?: { constraint?: string } }).driverError
      ?.constraint;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      PayeesModule,
      CategoriesModule,
    ]);
    db = harness.owner;
    payees = harness.module.get(PayeesService);
    categories = harness.module.get(CategoriesService);
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "payee_aliases",
      "payees",
      "categories",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
  });

  it("undo of a delete puts the payee's codes back", async () => {
    const history = harness.module.get(ActionHistoryService, { strict: false });
    const payee = await asUser(() =>
      payees.create(userId, { name: "Home Depot", abbreviations: ["hd"] }),
    );
    await settlePendingHistoryWrites();
    await asUser(() => payees.remove(userId, payee.id));
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));

    expect(await storedCodes(payee.id)).toEqual(["hd"]);
  });

  it("stores a payee's codes trimmed and without repeats", async () => {
    const payee = await asUser(() =>
      payees.create(userId, {
        name: "Home Depot",
        abbreviations: ["hd", "depot"],
      }),
    );
    expect(await storedCodes(payee.id)).toEqual(["hd", "depot"]);
  });

  it("refuses a code another payee holds, ignoring case, and writes nothing", async () => {
    await asUser(() =>
      payees.create(userId, { name: "Home Depot", abbreviations: ["hd"] }),
    );

    await expect(
      asUser(() =>
        payees.create(userId, { name: "Hardware Hut", abbreviations: ["HD"] }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await payeeCount()).toBe(1);
  });

  it("shares one namespace with category abbreviations, both ways", async () => {
    await asUser(() =>
      categories.create(userId, { name: "Groceries", abbreviation: "gr" }),
    );
    const payee = await asUser(() =>
      payees.create(userId, { name: "Home Depot", abbreviations: ["hd"] }),
    );

    await expect(
      asUser(() =>
        payees.update(userId, payee.id, { abbreviations: ["hd", "GR"] }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await storedCodes(payee.id)).toEqual(["hd"]);

    await expect(
      asUser(() =>
        categories.create(userId, { name: "Hardware", abbreviation: "HD" }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("lets another user use the same code", async () => {
    await asUser(() =>
      payees.create(userId, { name: "Home Depot", abbreviations: ["hd"] }),
    );
    const theirs = await asUser(
      () =>
        payees.create(otherUserId, {
          name: "Home Depot",
          abbreviations: ["hd"],
        }),
      otherUserId,
    );
    expect(await storedCodes(theirs.id)).toEqual(["hd"]);
  });

  it("holds the rule for a writer that bypasses the services", async () => {
    const [{ id: payeeId }] = await db.query(
      `INSERT INTO payees (user_id, name, abbreviations)
       VALUES ($1, 'Home Depot', ARRAY['hd']) RETURNING id`,
      [userId],
    );
    await db.query(
      `INSERT INTO categories (user_id, name, category_type, abbreviation)
       VALUES ($1, 'Groceries', 'expense', 'gr')`,
      [userId],
    );

    const clashes = [
      db.query(
        `INSERT INTO payees (user_id, name, abbreviations)
         VALUES ($1, 'Hardware Hut', ARRAY['HD'])`,
        [userId],
      ),
      db.query(`UPDATE payees SET abbreviations = ARRAY['gr'] WHERE id = $1`, [
        payeeId,
      ]),
      db.query(
        `UPDATE payees SET abbreviations = ARRAY['x', 'X'] WHERE id = $1`,
        [payeeId],
      ),
      db.query(`UPDATE categories SET abbreviation = 'Hd' WHERE user_id = $1`, [
        userId,
      ]),
    ];
    for (const clash of clashes) {
      const error = await clash.catch((e: unknown) => e);
      expect(constraintOf(error)).toBe("abbreviation_namespace");
    }
    // A write that leaves the codes alone takes no lock and is not refused.
    await db.query(`UPDATE payees SET notes = 'n' WHERE id = $1`, [payeeId]);
  });

  it("orders two concurrent writers of one code: the second waits, then is refused", async () => {
    const a = db.createQueryRunner();
    const b = db.createQueryRunner();
    await a.connect();
    await b.connect();
    try {
      await a.startTransaction();
      await a.query(
        `INSERT INTO payees (user_id, name, abbreviations)
         VALUES ($1, 'Home Depot', ARRAY['hd'])`,
        [userId],
      );
      await b.startTransaction();
      let settled = false;
      const blocked = b
        .query(
          `INSERT INTO categories (user_id, name, category_type, abbreviation)
           VALUES ($1, 'Hardware', 'expense', 'HD')`,
          [userId],
        )
        .then(
          () => "accepted",
          (e: unknown) => constraintOf(e),
        );
      void blocked.then(() => {
        settled = true;
      });
      await new Promise((r) => setTimeout(r, 500));
      // Still waiting on the first writer's advisory lock.
      expect(settled).toBe(false);
      await a.commitTransaction();
      expect(await blocked).toBe("abbreviation_namespace");
      await b.rollbackTransaction();
    } finally {
      await a.release();
      await b.release();
    }
  });

  it("moves the source's codes to the target of a merge", async () => {
    const target = await asUser(() =>
      payees.create(userId, { name: "Home Depot", abbreviations: ["hd"] }),
    );
    const source = await asUser(() =>
      payees.create(userId, {
        name: "Home Depot #123",
        abbreviations: ["depot"],
      }),
    );

    await asUser(() =>
      payees.mergePayees(userId, {
        targetPayeeId: target.id,
        sourcePayeeId: source.id,
        addAsAlias: false,
      }),
    );
    expect(await storedCodes(target.id)).toEqual(["hd", "depot"]);
  });
});
