import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import type {
  CreateInvestmentTransactionDescriptor,
  SplitRowDescriptor,
  UpdateTransactionDescriptor,
} from "@/ai/actions/ai-action.types";
import type { AiReviewTradeInput } from "@/ai-review/ai-review-work.types";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { findAccountReferences } from "@/accounts/account-references";
import { findCategoryReferences } from "@/categories/category-references";
import { findSecurityReferences } from "@/securities/security-references";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import { findPayeeReferences } from "@/payees/payee-references";
import { TagsModule } from "@/tags/tags.module";
import { TagsService } from "@/tags/tags.service";
import { withUserContext } from "@/common/db/with-context";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

// Audit #2365 (a), #2027: the usage count a list shows and the references a
// delete refuses for are one set. A record used only by a schedule or a budget
// line must not read 0 while its delete answers 409 "in use".
describe("usage counts agree with the delete guard (integration)", () => {
  let module: TestingModule;
  let db: DataSource;
  let categories: CategoriesService;
  let payees: PayeesService;
  let tags: TagsService;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([
      CategoriesModule,
      PayeesModule,
      TagsModule,
    ]);
    db = module.get(DataSource);
    categories = module.get(CategoriesService);
    payees = module.get(PayeesService);
    tags = module.get(TagsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "ai_review_requests",
      "email_receipt_parsers",
      "transaction_rules",
      "custom_reports",
      "budget_categories",
      "budgets",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "transactions",
      "tags",
      "securities",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId)).id;
  });

  const seedSchedule = async (opts: {
    categoryId?: string | null;
    payeeId?: string | null;
    tagIds?: string[];
  }): Promise<string> => {
    const [row] = await db.query(
      `INSERT INTO scheduled_transactions (user_id, account_id, name, amount,
         currency_code, frequency, next_due_date, start_date, category_id,
         payee_id, tag_ids)
       VALUES ($1, $2, 'Rent', -500, 'USD', 'MONTHLY', '2026-12-01',
               '2026-12-01', $3, $4, $5::jsonb)
       RETURNING id`,
      [
        userId,
        accountId,
        opts.categoryId ?? null,
        opts.payeeId ?? null,
        JSON.stringify(opts.tagIds ?? []),
      ],
    );
    return row.id;
  };

  const listedCategory = async (id: string) =>
    (
      await withUserContext(userId, () =>
        categories.findAll(userId, false, { withUsage: true }),
      )
    ).find((c) => c.id === id);
  const listedPayee = async (id: string) =>
    (
      await withUserContext(userId, () =>
        payees.findAll(userId, undefined, { withUsage: true }),
      )
    ).find((p) => p.id === id);
  const guardCount = async (
    find: typeof findCategoryReferences | typeof findPayeeReferences,
    id: string,
  ) =>
    withUserContext(userId, () =>
      withScopedDb(db, async (m) =>
        (await find(m, userId, id)).reduce((n, r) => n + r.count, 0),
      ),
    );

  it("counts a category used only by a schedule", async () => {
    const category = await createTestCategory(db, userId);
    await seedSchedule({ categoryId: category.id });

    expect((await listedCategory(category.id))?.usageCount).toBe(1);
    expect(await guardCount(findCategoryReferences, category.id)).toBe(1);
  });

  it("counts a category used only by a budget line", async () => {
    const category = await createTestCategory(db, userId);
    const [budget] = await db.query(
      `INSERT INTO budgets (user_id, name, period_start, currency_code)
       VALUES ($1, 'B', '2026-01-01', 'USD') RETURNING id`,
      [userId],
    );
    await db.query(
      `INSERT INTO budget_categories (budget_id, category_id, amount) VALUES ($1, $2, 100)`,
      [budget.id, category.id],
    );

    expect((await listedCategory(category.id))?.usageCount).toBe(1);
    expect(await guardCount(findCategoryReferences, category.id)).toBe(1);
  });

  it("counts a payee used only by a schedule", async () => {
    const payee = await createTestPayee(db, userId);
    await seedSchedule({ payeeId: payee.id });

    expect((await listedPayee(payee.id))?.usageCount).toBe(1);
    expect(await guardCount(findPayeeReferences, payee.id)).toBe(1);
  });

  it("counts a tag used only in scheduled_transactions.tag_ids", async () => {
    const [tag] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'T') RETURNING id`,
      [userId],
    );
    await seedSchedule({ tagIds: [tag.id] });

    const counts = await withUserContext(userId, () =>
      tags.getAllTransactionCounts(userId),
    );
    expect(counts[tag.id]).toBe(1);
  });

  it("counts a rule or report naming the record once, as the guard does", async () => {
    const category = await createTestCategory(db, userId);
    const payee = await createTestPayee(db, userId);
    const [tag] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'R') RETURNING id`,
      [userId],
    );
    const condition = JSON.stringify({ payeeId: payee.id, tagIds: [tag.id] });
    const actions = JSON.stringify([
      { categoryId: category.id, again: category.id, tagId: tag.id },
    ]);
    await db.query(
      `INSERT INTO transaction_rules (user_id, name, position, condition, actions)
       VALUES ($1, 'r', 1, $2::jsonb, $3::jsonb)`,
      [userId, condition, actions],
    );
    await db.query(
      `INSERT INTO custom_reports (user_id, name, filters)
       VALUES ($1, 'rep', $2::jsonb)`,
      [userId, JSON.stringify({ categoryIds: [category.id], tags: [tag.id] })],
    );

    // The rule counts once however many times it names the category.
    expect(await guardCount(findCategoryReferences, category.id)).toBe(2);
    expect((await listedCategory(category.id))?.usageCount).toBe(2);
    expect(await guardCount(findPayeeReferences, payee.id)).toBe(1);
    expect((await listedPayee(payee.id))?.usageCount).toBe(1);

    const counts = await withUserContext(userId, () =>
      tags.getAllTransactionCounts(userId),
    );
    expect(counts[tag.id]).toBe(2);
    const impact = await withUserContext(userId, () =>
      tags.getDeleteImpact(userId, tag.id),
    );
    expect(impact).toMatchObject({ rules: 1, customReports: 1 });
  });

  it("counts a receipt profile that names the category at a field, not one whose sample text holds the id", async () => {
    const named = await createTestCategory(db, userId);
    const mentioned = await createTestCategory(db, userId);
    await db.query(
      `INSERT INTO email_receipt_parsers (user_id, name, from_domains, definition)
       VALUES ($1, 'named', ARRAY['shop.example.com'], $2::jsonb),
              ($1, 'text only', ARRAY['shop.example.com'], $3::jsonb)`,
      [
        userId,
        JSON.stringify({
          version: 2,
          categoryRules: [{ categoryId: named.id, match: "x" }],
          defaultCategoryId: named.id.toUpperCase(),
        }),
        JSON.stringify({
          version: 2,
          total: [`Order ${mentioned.id}: {amount}`],
          defaultCategoryId: named.id,
        }),
      ],
    );

    // Two profiles name `named` (one counts once despite two fields); the
    // other's free text holding `mentioned`'s id is not a reference.
    expect(await guardCount(findCategoryReferences, named.id)).toBe(2);
    expect((await listedCategory(named.id))?.usageCount).toBe(2);
    expect(await guardCount(findCategoryReferences, mentioned.id)).toBe(0);
    expect((await listedCategory(mentioned.id))?.usageCount).toBe(0);
  });

  describe("a security named by a scheduled override's investment line", () => {
    const seedSecurity = async (): Promise<string> => {
      const [row] = await db.query(
        `INSERT INTO securities (user_id, symbol, name, currency_code)
         VALUES ($1, 'GUARD', 'Guard Co', 'USD') RETURNING id`,
        [userId],
      );
      return row.id;
    };
    const seedOverride = (
      scheduleId: string,
      securityId: string,
      originalDate: string,
      isSplit: boolean | null,
    ) =>
      db.query(
        `INSERT INTO scheduled_transaction_overrides (scheduled_transaction_id,
           original_date, override_date, is_split, splits)
         VALUES ($1, $2, $2, $3, $4::jsonb)`,
        [
          scheduleId,
          originalDate,
          isSplit,
          JSON.stringify([
            {
              amount: -10,
              splitKind: "investment",
              categoryId: null,
              investment: { action: "BUY", securityId },
            },
          ]),
        ],
      );
    const refusals = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findSecurityReferences(m, userId, id)),
      );

    it("refuses a pending override line, naming the kind and count", async () => {
      const securityId = await seedSecurity();
      const scheduleId = await seedSchedule({});
      await seedOverride(scheduleId, securityId, "2027-01-01", true);
      expect(await refusals(securityId)).toEqual([
        { kind: "scheduledTransactions", count: 1 },
      ]);
      // The id is matched in either case.
      expect(await refusals(securityId.toUpperCase())).toHaveLength(1);
    });

    it("does not count a past override or one that never posts its splits", async () => {
      const securityId = await seedSecurity();
      const scheduleId = await seedSchedule({}); // next due 2026-12-01
      await seedOverride(scheduleId, securityId, "2026-01-01", true);
      await seedOverride(scheduleId, securityId, "2027-02-01", false);
      expect(await refusals(securityId)).toEqual([]);
    });

    it("counts a schedule that names the security in its own column and in an override once", async () => {
      const securityId = await seedSecurity();
      const scheduleId = await seedSchedule({});
      await db.query(
        `UPDATE scheduled_transactions SET investment_security_id = $1 WHERE id = $2`,
        [securityId, scheduleId],
      );
      await seedOverride(scheduleId, securityId, "2027-01-01", true);
      expect(await refusals(securityId)).toEqual([
        { kind: "scheduledTransactions", count: 1 },
      ]);
    });
  });

  describe("an account named by a receipt profile", () => {
    const seedParser = (definition: unknown) =>
      db.query(
        `INSERT INTO email_receipt_parsers (user_id, name, from_domains, definition)
         VALUES ($1, 'p', ARRAY['shop.example.com'], $2::jsonb)`,
        [userId, JSON.stringify(definition)],
      );
    const refusals = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findAccountReferences(m, userId, id)),
      );

    it("refuses an account at a trade account rule or the trade default", async () => {
      const ruled = await createTestAccount(db, userId);
      const defaulted = await createTestAccount(db, userId);
      await seedParser({
        version: 2,
        trade: {
          accountRules: [{ accountId: ruled.id, match: "x" }],
          defaultAccountId: defaulted.id,
        },
      });
      expect(await refusals(ruled.id)).toEqual([
        { kind: "emailReceiptParsers", count: 1 },
      ]);
      expect(await refusals(defaulted.id)).toEqual([
        { kind: "emailReceiptParsers", count: 1 },
      ]);
    });

    it("does not refuse an account whose id only appears in free text", async () => {
      const mentioned = await createTestAccount(db, userId);
      await seedParser({
        version: 2,
        total: [`Account ${mentioned.id}: {amount}`],
      });
      expect(await refusals(mentioned.id)).toEqual([]);
    });
  });

  // A request still waiting for approval would write the id its proposal names
  // (INV-ACCOUNTDELETE-001); an applied, rejected or expired one writes nothing.
  describe("a category or an account named by an AI review proposal", () => {
    const seedRequest = async (
      status: string,
      proposal: unknown,
      kind = "transaction_review",
    ) => {
      let transactionId: string | null = null;
      if (kind !== "email_trade") {
        [{ id: transactionId }] = await db.query(
          `INSERT INTO transactions (user_id, account_id, transaction_date, amount, currency_code)
           VALUES ($1, $2, '2026-12-01', -5, 'USD') RETURNING id`,
          [userId, accountId],
        );
      }
      await db.query(
        `INSERT INTO ai_review_requests (user_id, transaction_id, kind, instruction, status, proposal)
         VALUES ($1, $2, $3, 'x', $4, $5::jsonb)`,
        [userId, transactionId, kind, status, JSON.stringify(proposal)],
      );
    };
    const categoryRefs = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findCategoryReferences(m, userId, id)),
      );
    const accountRefs = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findAccountReferences(m, userId, id)),
      );
    // Typed on the real descriptor and trade shapes, so renaming a field the
    // guard's JSON paths read breaks this file's compile, not only the guard.
    const update = (
      categoryId: string | null,
      splitId?: string,
    ): {
      action: {
        descriptor: Pick<UpdateTransactionDescriptor, "type" | "categoryId"> &
          Partial<{
            splits: Pick<SplitRowDescriptor, "categoryId" | "amount">[];
          }>;
      };
    } => ({
      action: {
        descriptor: {
          type: "update_transaction",
          categoryId,
          splits: splitId ? [{ categoryId: splitId, amount: -5 }] : undefined,
        },
      },
    });
    const tradeFor = (
      accountId: string,
    ): { trade: Pick<AiReviewTradeInput, "accountId"> } => ({
      trade: { accountId },
    });

    // The ids are stored together with the `proposed` status (`submitProposal`);
    // a released request keeps only its agent note, which names no record.
    it.each(["proposed"])(
      "refuses a category named by a %s request, in the list count too",
      async (status) => {
        const category = await createTestCategory(db, userId);
        const split = await createTestCategory(db, userId);
        await seedRequest(status, update(null, split.id));
        await seedRequest(status, update(category.id));
        expect(await categoryRefs(category.id)).toEqual([
          { kind: "aiReviewProposals", count: 1 },
        ]);
        expect(await categoryRefs(split.id)).toEqual([
          { kind: "aiReviewProposals", count: 1 },
        ]);
        expect((await listedCategory(category.id))?.usageCount).toBe(1);
        expect((await listedCategory(split.id))?.usageCount).toBe(1);
      },
    );

    it.each(["applied", "rejected", "expired"])(
      "does not refuse for a %s request",
      async (status) => {
        const category = await createTestCategory(db, userId);
        await seedRequest(status, update(category.id));
        expect(await categoryRefs(category.id)).toEqual([]);
        expect((await listedCategory(category.id))?.usageCount).toBe(0);
      },
    );

    it.each(["pending", "claimed"])(
      "does not refuse for a %s request holding only an agent note",
      async (status) => {
        const category = await createTestCategory(db, userId);
        await seedRequest(status, { agentNote: { note: category.id } });
        expect(await categoryRefs(category.id)).toEqual([]);
      },
    );

    it("does not refuse for a proposed request past its expiry the sweep has not marked", async () => {
      const category = await createTestCategory(db, userId);
      await seedRequest("proposed", update(category.id));
      await db.query(
        `UPDATE ai_review_requests SET expires_at = now() - interval '1 minute'`,
      );
      expect(await categoryRefs(category.id)).toEqual([]);
      expect((await listedCategory(category.id))?.usageCount).toBe(0);
    });

    it("does not refuse for an id only in the proposal's free text", async () => {
      const category = await createTestCategory(db, userId);
      await seedRequest("proposed", {
        ...update(null),
        input: { description: category.id },
      });
      expect(await categoryRefs(category.id)).toEqual([]);
    });

    it("refuses an account named by a waiting trade proposal, not a final one", async () => {
      const waiting = await createTestAccount(db, userId);
      const done = await createTestAccount(db, userId);
      await seedRequest("proposed", tradeFor(waiting.id), "email_trade");
      await seedRequest("applied", tradeFor(done.id), "email_trade");
      expect(await accountRefs(waiting.id)).toEqual([
        { kind: "aiReviewProposals", count: 1 },
      ]);
      expect(await accountRefs(done.id)).toEqual([]);
    });

    const payeeRefs = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findPayeeReferences(m, userId, id)),
      );
    const securityRefs = (id: string) =>
      withUserContext(userId, () =>
        withScopedDb(db, (m) => findSecurityReferences(m, userId, id)),
      );
    const withPayee = (
      payeeId: string,
    ): {
      action: {
        descriptor: Pick<UpdateTransactionDescriptor, "type" | "payeeId">;
      };
    } => ({ action: { descriptor: { type: "update_transaction", payeeId } } });
    const withSecurity = (
      securityId: string,
    ): {
      action: {
        descriptor: Pick<
          CreateInvestmentTransactionDescriptor,
          "type" | "securityId"
        >;
      };
    } => ({
      action: {
        descriptor: { type: "create_investment_transaction", securityId },
      },
    });

    it("refuses a payee named by a waiting proposal, in the list count too, not a final one", async () => {
      const waiting = await createTestPayee(db, userId);
      const done = await createTestPayee(db, userId);
      await seedRequest("proposed", withPayee(waiting.id));
      await seedRequest("rejected", withPayee(done.id));
      expect(await payeeRefs(waiting.id)).toEqual([
        { kind: "aiReviewProposals", count: 1 },
      ]);
      expect((await listedPayee(waiting.id))?.usageCount).toBe(1);
      expect(await payeeRefs(done.id)).toEqual([]);
      expect((await listedPayee(done.id))?.usageCount).toBe(0);
    });

    it("does not refuse a payee whose id is only in the proposal's free text", async () => {
      const payee = await createTestPayee(db, userId);
      await seedRequest("proposed", {
        ...withPayee("x"),
        input: { description: payee.id },
      });
      expect(await payeeRefs(payee.id)).toEqual([]);
    });

    it("refuses a security named by a waiting trade proposal, not a final one", async () => {
      const insert = async (symbol: string) =>
        (
          await db.query(
            `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
             VALUES ($1, $2, $2, 'STOCK', 'USD') RETURNING id`,
            [userId, symbol],
          )
        )[0].id as string;
      const waiting = await insert("AIRW");
      const done = await insert("AIRD");
      await seedRequest("proposed", withSecurity(waiting), "email_trade");
      await seedRequest("applied", withSecurity(done), "email_trade");
      expect(await securityRefs(waiting)).toEqual([
        { kind: "aiReviewProposals", count: 1 },
      ]);
      expect(await securityRefs(done)).toEqual([]);
    });
  });

  it("counts a schedule override naming the category", async () => {
    const category = await createTestCategory(db, userId);
    const scheduleId = await seedSchedule({});
    await db.query(
      `INSERT INTO scheduled_transaction_overrides (scheduled_transaction_id,
         original_date, override_date, category_id)
       VALUES ($1, '2027-01-01', '2027-01-01', $2)`,
      [scheduleId, category.id],
    );

    expect(await guardCount(findCategoryReferences, category.id)).toBe(1);
    expect((await listedCategory(category.id))?.usageCount).toBe(1);
  });

  it("leaves usageCount out of the plain lists", async () => {
    const category = await createTestCategory(db, userId);
    const plain = (
      await withUserContext(userId, () => categories.findAll(userId))
    ).find((c) => c.id === category.id);
    expect(plain).not.toHaveProperty("usageCount");
  });

  it("does not count another user's rule, report or schedule", async () => {
    const other = (await createTestUserDirect(db)).id;
    const [tag] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'Mine') RETURNING id`,
      [userId],
    );
    // The other user's rows name this user's tag id (RLS is off by default).
    await db.query(
      `INSERT INTO transaction_rules (user_id, name, position, condition, actions)
       VALUES ($1, 'x', 1, '{}'::jsonb, $2::jsonb)`,
      [other, JSON.stringify([{ tagId: tag.id }])],
    );
    await db.query(
      `INSERT INTO custom_reports (user_id, name, filters) VALUES ($1, 'x', $2::jsonb)`,
      [other, JSON.stringify({ tags: [tag.id] })],
    );

    const impact = await withUserContext(userId, () =>
      tags.getDeleteImpact(userId, tag.id),
    );
    expect(impact).toMatchObject({ rules: 0, customReports: 0 });
    const counts = await withUserContext(userId, () =>
      tags.getAllTransactionCounts(userId),
    );
    expect(counts[tag.id]).toBeUndefined();
  });

  it("splits a category's usage into what a reassign can move", async () => {
    const budgetOnly = await createTestCategory(db, userId);
    const [budget] = await db.query(
      `INSERT INTO budgets (user_id, name, period_start, currency_code)
       VALUES ($1, 'B', '2026-01-01', 'USD') RETURNING id`,
      [userId],
    );
    await db.query(
      `INSERT INTO budget_categories (budget_id, category_id, amount) VALUES ($1, $2, 100)`,
      [budget.id, budgetOnly.id],
    );
    const scheduled = await createTestCategory(db, userId);
    await seedSchedule({ categoryId: scheduled.id });

    expect(
      await withUserContext(userId, () =>
        categories.getUsage(userId, budgetOnly.id),
      ),
    ).toEqual({ count: 1, movableCount: 0 });
    expect(
      await withUserContext(userId, () =>
        categories.getUsage(userId, scheduled.id),
      ),
    ).toEqual({ count: 1, movableCount: 1 });
  });

  it("matches an upper-case id in a rule the same way in the list and the guard", async () => {
    const category = await createTestCategory(db, userId);
    const [tag] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'U') RETURNING id`,
      [userId],
    );
    await db.query(
      `INSERT INTO transaction_rules (user_id, name, position, condition, actions)
       VALUES ($1, 'r', 1, '{}'::jsonb, $2::jsonb)`,
      [
        userId,
        JSON.stringify([
          {
            categoryId: category.id.toUpperCase(),
            tagId: tag.id.toUpperCase(),
          },
        ]),
      ],
    );

    expect(await guardCount(findCategoryReferences, category.id)).toBe(1);
    expect((await listedCategory(category.id))?.usageCount).toBe(1);
    // The delete impact reads the id in either case, too.
    for (const id of [tag.id, tag.id.toUpperCase()]) {
      const impact = await withUserContext(userId, () =>
        tags.getDeleteImpact(userId, id),
      );
      expect(impact.rules).toBe(1);
    }
    const counts = await withUserContext(userId, () =>
      tags.getAllTransactionCounts(userId),
    );
    expect(counts[tag.id]).toBe(1);
  });
});
