import { DataSource } from "typeorm";

import { BudgetGeneratorService } from "@/budgets/budget-generator.service";
import { BudgetWizardDraftsService } from "@/budgets/budget-wizard-drafts.service";
import { BudgetsModule } from "@/budgets/budgets.module";
import { ApplyGeneratedBudgetDto } from "@/budgets/dto/apply-generated-budget.dto";
import { SaveBudgetWizardDraftDto } from "@/budgets/dto/save-budget-wizard-draft.dto";
import { withUserContext } from "@/common/db/with-context";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";

const DRAFT = "11111111-1111-4111-8111-111111111111";
const OTHER_DRAFT = "22222222-2222-4222-8222-222222222222";
const TAB_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TAB_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/**
 * The wizard's draft against PostgreSQL as the unprivileged runtime role: one
 * draft per person, one budget per draft (INV-BUDGET-008), and the
 * row-level-security policy. A mocked repository can show none of them.
 */
describe("Budget wizard draft (integration)", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let drafts: BudgetWizardDraftsService;
  let generator: BudgetGeneratorService;
  let userId: string;
  let otherUserId: string;
  let categoryId: string;

  const asUser = <T>(fn: () => Promise<T>, id = userId): Promise<T> =>
    withUserContext(id, fn);
  const save = (
    over: Partial<SaveBudgetWizardDraftDto> = {},
    { id = DRAFT, owner = userId } = {},
  ) =>
    asUser(
      () =>
        drafts.save(owner, id, {
          sessionId: TAB_A,
          baseRevision: 0,
          revision: 1,
          formatVersion: 1,
          payload: { step: 1 },
          ...over,
        }),
      owner,
    );
  const apply = (over: Partial<ApplyGeneratedBudgetDto> = {}) =>
    asUser(() =>
      generator.apply(userId, {
        name: "Household",
        periodStart: "2026-12-01",
        currencyCode: "USD",
        categories: [{ categoryId, amount: 250 }],
        draft: { id: DRAFT, revision: 1 },
        ...over,
      }),
    );
  const budgetCount = async () =>
    Number((await db.query(`SELECT COUNT(*) AS n FROM budgets`))[0].n);
  const openDrafts = async () =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*) AS n FROM budget_wizard_drafts WHERE closed_at IS NULL`,
        )
      )[0].n,
    );
  const refusal = (errorCode: string) => ({
    status: 409,
    response: expect.objectContaining({ errorCode }),
  });

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([BudgetsModule]);
    db = harness.owner;
    drafts = harness.module.get(BudgetWizardDraftsService);
    generator = harness.module.get(BudgetGeneratorService);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "budget_wizard_drafts",
      "budget_categories",
      "budgets",
      "categories",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
    categoryId = (
      await db.query(
        `INSERT INTO categories (user_id, name) VALUES ($1, 'Groceries') RETURNING id`,
        [userId],
      )
    )[0].id;
  });

  it("keeps the payload's lists in order and answers the newest save", async () => {
    const payload = {
      step: 2,
      state: {
        lines: [
          ["z", { amount: 12.34 }],
          ["a", { amount: 0 }],
        ],
      },
    };
    const first = await save();
    const second = await save({ baseRevision: 1, revision: 2, payload });

    expect(first.updatedAt).toBeInstanceOf(Date);
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(
      first.updatedAt.getTime(),
    );
    await expect(asUser(() => drafts.find(userId))).resolves.toEqual({
      id: DRAFT,
      sessionId: TAB_A,
      revision: 2,
      formatVersion: 1,
      payload,
      updatedAt: second.updatedAt,
    });
    expect(await budgetCount()).toBe(0);
  });

  it("holds one draft per person, however the first saves are timed", async () => {
    const results = await Promise.allSettled([
      save(),
      save({ sessionId: TAB_B }, { id: OTHER_DRAFT }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const refused = results.find((r) => r.status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject(
      refusal("BUDGET_DRAFT_EXISTS"),
    );
    expect(await openDrafts()).toBe(1);
  });

  it("refuses a second tab built on a revision another tab has replaced", async () => {
    await save();
    await save({ sessionId: TAB_B, baseRevision: 1, revision: 2 });
    await expect(
      save({ baseRevision: 1, revision: 2, payload: { step: 9 } }),
    ).rejects.toMatchObject(refusal("BUDGET_DRAFT_CHANGED"));
    expect((await asUser(() => drafts.find(userId)))?.payload).toEqual({
      step: 1,
    });
  });

  it("answers a save that is sent again as it did the first time", async () => {
    const first = await save();
    await expect(save()).resolves.toEqual(first);
    const second = await save({ baseRevision: 1, revision: 2 });
    await expect(save({ baseRevision: 1, revision: 2 })).resolves.toEqual(
      second,
    );
    // An older one, or another tab's of the same number, is still refused.
    await expect(save()).rejects.toMatchObject(refusal("BUDGET_DRAFT_CHANGED"));
    await expect(
      save({ sessionId: TAB_B, baseRevision: 1, revision: 2 }),
    ).rejects.toMatchObject(refusal("BUDGET_DRAFT_CHANGED"));
  });

  it("is seen, saved over and discarded by its owner alone", async () => {
    await save();
    await expect(
      asUser(() => drafts.find(otherUserId), otherUserId),
    ).resolves.toBeNull();
    // Named by id, as the policy's own test: the service filters by owner too.
    await expect(
      asUser(() => drafts.find(userId), otherUserId),
    ).resolves.toBeNull();
    await expect(
      save({ payload: { step: 9 } }, { owner: otherUserId }),
    ).rejects.toMatchObject(refusal("BUDGET_DRAFT_EXISTS"));
    await asUser(() => drafts.remove(otherUserId, DRAFT, 1), otherUserId);
    expect((await asUser(() => drafts.find(userId)))?.payload).toEqual({
      step: 1,
    });

    await asUser(() => drafts.remove(userId, DRAFT, 1));
    expect(await openDrafts()).toBe(0);
  });

  it("keeps nothing a person entered once a draft is over, and no way back", async () => {
    await save();
    await asUser(() => drafts.remove(userId, DRAFT, 1));
    await expect(asUser(() => drafts.find(userId))).resolves.toBeNull();
    const [row] = await db.query(`SELECT payload FROM budget_wizard_drafts`);
    expect(row.payload).toBeNull();
    // The first save's own twin, delayed on the way until now.
    await expect(save()).rejects.toMatchObject(refusal("BUDGET_DRAFT_GONE"));

    // The person's next draft takes the place.
    await expect(save({}, { id: OTHER_DRAFT })).resolves.toMatchObject({
      id: OTHER_DRAFT,
    });
    await expect(save()).rejects.toMatchObject(refusal("BUDGET_DRAFT_EXISTS"));
  });

  describe("creating the budget", () => {
    it("takes the draft with it, and a retry creates no second one", async () => {
      await save();
      await expect(apply()).resolves.toMatchObject({ name: "Household" });
      expect(await openDrafts()).toBe(0);

      await expect(apply()).rejects.toMatchObject(refusal("BUDGET_DRAFT_GONE"));
      await expect(save()).rejects.toMatchObject(refusal("BUDGET_DRAFT_GONE"));
      expect(await openDrafts()).toBe(0);
      expect(await budgetCount()).toBe(1);
    });

    it("creates one budget from two requests at once", async () => {
      await save();
      const gate = await holdLock(
        db,
        `SELECT id FROM budget_wizard_drafts WHERE id = $1 FOR UPDATE`,
        [DRAFT],
      );
      const both = Promise.allSettled([apply(), apply()]);
      try {
        await waitForLockWaiters(db, 2);
      } finally {
        await gate.release();
      }
      const results = await both;
      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const refused = results.find((r) => r.status === "rejected");
      expect((refused as PromiseRejectedResult).reason).toMatchObject(
        refusal("BUDGET_DRAFT_GONE"),
      );
      expect(await budgetCount()).toBe(1);
    });

    it("keeps the draft when the budget is refused", async () => {
      await save();
      await expect(
        apply({ categories: [{ categoryId: OTHER_DRAFT, amount: 1 }] }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await openDrafts()).toBe(1);
      expect(await budgetCount()).toBe(0);
    });

    it("refuses a tab showing older choices than the draft holds", async () => {
      await save();
      await save({ sessionId: TAB_B, baseRevision: 1, revision: 2 });
      await expect(apply()).rejects.toMatchObject(
        refusal("BUDGET_DRAFT_CHANGED"),
      );
      expect(await openDrafts()).toBe(1);
      expect(await budgetCount()).toBe(0);
    });

    it("still creates one from a request that names no draft", async () => {
      await apply({ draft: undefined });
      expect(await budgetCount()).toBe(1);
    });
  });
});
