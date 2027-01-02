import { Account } from "../accounts/entities/account.entity";
import { AiReviewRequestsService } from "../ai-review/ai-review-requests.service";
import { Currency } from "../currencies/entities/currency.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { PayeesService } from "../payees/payees.service";
import { Tag } from "../tags/entities/tag.entity";
import { TransactionTag } from "../tags/entities/transaction-tag.entity";
import { TagsService } from "../tags/tags.service";
import { Transaction } from "../transactions/entities/transaction.entity";
import { RuleAction } from "./rule-action.types";
import { RuleConditionNode } from "./rule-condition.types";
import { TransactionRule } from "./transaction-rule.entity";
import { TransactionSplitService } from "../transactions/transaction-split.service";
import { TransactionRulesApplierService } from "./transaction-rules-applier.service";
import { RuleEffects } from "./rule-effects";
import { openRuleTargetsPlanner } from "./rule-target-accounts";
import { lockAccountsForBalanceWrite } from "../common/db/locks";

jest.mock("../common/db/locks", () => ({
  lockTransactionRow: jest.fn().mockResolvedValue({ id: "row" }),
  // The plan's targets, row-locked before the first write (INV-RULE-001).
  lockAccountsForBalanceWrite: jest.fn().mockResolvedValue(undefined),
  lockTransactionRows: jest.fn().mockResolvedValue(new Map()),
  // The category write's shared owner lock (`fitCategory`).
  lockCategoryOwnerShared: jest.fn().mockResolvedValue(undefined),
}));

/**
 * B2: the applier writes the planned structure on the caller's manager and
 * reports the accounts it moved. Anonymized data throughout.
 */
const uuid = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = "user-1";
const OWN = uuid(1);
const LOAN = uuid(2);
const CAT = uuid(4);
const PAYEE_OVER = uuid(5);
const RULE_ID = uuid(11);
const TX = uuid(21);
const COUNTERPART = uuid(31);
const COUNTERPART_2 = uuid(32);

const condition = (pattern: string): RuleConditionNode => ({
  all: [{ field: "payeeText", op: "matches", value: pattern }],
});

const rule = (pattern: string, actions: RuleAction[]): TransactionRule =>
  ({
    id: RULE_ID,
    userId: USER,
    name: "Loan",
    enabled: true,
    position: 0,
    triggers: ["create", "import"],
    condition: condition(pattern),
    actions,
    stopProcessing: false,
    revision: 1,
  }) as TransactionRule;

const row = (over: Partial<Transaction> = {}): Transaction =>
  ({
    id: TX,
    userId: USER,
    accountId: OWN,
    currencyCode: "PLN",
    amount: "-1500.7500",
    isTransfer: false,
    linkedTransactionId: null,
    payeeId: null,
    payeeName: "PRINCIPAL: 1200,50 INTEREST: 300,25PENALTY: 0,00",
    categoryId: null,
    description: null,
    isSplit: false,
    status: "UNRECONCILED",
    transactionDate: "2020-01-15",
    referenceNumber: null,
    ...over,
  }) as Transaction;

function harness(
  rowOver: Partial<Transaction> = {},
  currencyRows: Array<{ code: string; decimalPlaces: number }> = [],
  realValidation = false,
  parentTags: string[] = [],
) {
  const repos = new Map<unknown, unknown>([
    [
      Account,
      {
        find: jest.fn().mockResolvedValue([{ id: LOAN, currencyCode: "PLN" }]),
      },
    ],
    // `convertRowToTransfer` reads the currency's decimal places.
    [
      Currency,
      {
        query: jest.fn().mockResolvedValue(
          currencyRows.map((row) => ({
            code: row.code,
            decimal_places: row.decimalPlaces,
          })),
        ),
      },
    ],
    [
      Category,
      {
        find: jest.fn().mockResolvedValue([]),
        // The write's fit check (`fitCategory`): the user's Expense category.
        findOne: jest.fn(async (opts: { where: { id: string } }) => ({
          id: opts.where.id,
          name: opts.where.id,
          categoryType: "expense",
        })),
      },
    ],
    [Payee, { find: jest.fn().mockResolvedValue([]) }],
    [Tag, { find: jest.fn().mockResolvedValue([]) }],
  ]);
  const m = {
    query: jest.fn(),
    getRepository: jest.fn((entity: unknown) => repos.get(entity)),
    find: jest.fn(async (entity: unknown) =>
      entity === Transaction
        ? [row(rowOver)]
        : entity === Payee
          ? [{ id: PAYEE_OVER, name: "Loan overpayment" }]
          : entity === TransactionTag
            ? parentTags.map((tagId) => ({ transactionId: TX, tagId }))
            : [],
    ),
    findOne: jest.fn(async (entity: unknown) =>
      entity === Transaction
        ? row(rowOver)
        : entity === Account
          ? { id: LOAN, currencyCode: "PLN" }
          : null,
    ),
    create: jest.fn((_e: unknown, data: object) => ({ ...data })),
    save: jest.fn(async (data: object) => ({ ...data, id: COUNTERPART })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue({}),
  };
  const accounts = {
    updateBalance: jest.fn().mockResolvedValue(undefined),
    recalculateCurrentBalance: jest.fn().mockResolvedValue(undefined),
  };
  const splits = {
    validateSplits: jest.fn(),
    createSplits: jest.fn(),
  };
  if (realValidation) {
    // The real validation (it reads no instance state), so a refusal is the
    // split service's own.
    splits.validateSplits.mockImplementation(
      (...args: Parameters<TransactionSplitService["validateSplits"]>) =>
        TransactionSplitService.prototype.validateSplits.apply(
          {} as TransactionSplitService,
          args,
        ),
    );
  }
  const addSplitTags = jest.fn();
  const setSplitTags = jest.fn();
  const setTransactionTags = jest.fn();
  const service = new TransactionRulesApplierService(
    {
      addSplitTags,
      setSplitTags,
      setTransactionTags,
      addTransactionTags: jest.fn(),
      removeTransactionTags: jest.fn(),
    } as unknown as TagsService,
    { enqueue: jest.fn() } as unknown as AiReviewRequestsService,
    { resolveByName: jest.fn() } as unknown as PayeesService,
    accounts as never,
    splits as never,
  );
  return {
    m: m as never,
    mock: m,
    accounts,
    splits,
    service,
    addSplitTags,
    setSplitTags,
    setTransactionTags,
  };
}

const SPLIT: RuleAction = {
  type: "split",
  parts: [
    {
      amount: "{principal}",
      transferAccountId: LOAN,
      payeeId: PAYEE_OVER,
    },
    { amount: "{interest}", categoryId: CAT, description: "interest" },
  ],
};
const SPLIT_PATTERN = "PRINCIPAL: {principal} INTEREST: {interest}PENALTY*";

/** Plan with the real planner, then write. */
async function run(h: ReturnType<typeof harness>, r: TransactionRule) {
  const affected = new Set<string>();
  const [applied] = await h.service.applyToNew(h.m, USER, [TX], "create", {
    rules: [r],
  });
  return { applied, affected };
}

describe("TransactionRulesApplierService structure writes", () => {
  beforeEach(() => jest.clearAllMocks());

  describe("convert_to_transfer", () => {
    const convert = rule("PRINCIPAL: *", [
      { type: "convert_to_transfer", toAccountId: LOAN, clearCategory: true },
    ]);

    it("clears the payee before copying the row to the other account", async () => {
      const source = { payeeId: PAYEE_OVER, description: "Bank memo" };
      const h = harness(source);
      h.mock.update.mockImplementation(async (entity, _where, patch) => {
        if (entity === Transaction) Object.assign(source, patch);
        return { affected: 1 };
      });
      await run(
        h,
        rule("PRINCIPAL: *", [
          {
            type: "convert_to_transfer",
            toAccountId: LOAN,
            clearCategory: true,
            clearPayee: true,
          },
        ]),
      );
      const expected = {
        payeeId: null,
        payeeName: null,
        description: "Bank memo",
      };
      expect(source).toMatchObject(expected);
      expect(h.mock.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining(expected),
      );
    });

    it("creates the counterpart, moves only the target, and reports it", async () => {
      const h = harness({ amount: "-640.1500" as never });
      const { applied } = await run(h, convert);

      expect(h.accounts.updateBalance).toHaveBeenCalledTimes(1);
      expect(h.accounts.updateBalance).toHaveBeenCalledWith(LOAN, 640.15);
      expect(applied.affectedAccountIds).toEqual([LOAN]);
      expect(h.mock.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          accountId: LOAN,
          amount: 640.15,
          isTransfer: true,
        }),
      );
    });

    it("records the counterpart id on the stored trace and the returned effects", async () => {
      const h = harness({ amount: "-640.1500" as never });
      const { applied } = await run(h, convert);

      const expected = {
        kind: "transfer",
        accountId: LOAN,
        clearCategory: true,
        amount: 640.15,
        counterpartIds: [COUNTERPART],
      };
      expect(applied.effects.changes.structure).toEqual(expected);
      const stored = h.mock.insert.mock.calls
        .map((call) => call[1] as Array<{ changes: unknown }>)
        .flat();
      expect(stored).toEqual([
        expect.objectContaining({
          changes: expect.objectContaining({
            structure: { before: null, after: expected },
          }),
        }),
      ]);
    });
    // The plan has applied the conversion's own category choice and every
    // later action's; the write takes what the plan left the row with, even
    // when that is the category the row already held (no net change).
    const legsHold = (h: ReturnType<typeof harness>, categoryId: string) => {
      expect(h.mock.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({ accountId: LOAN, categoryId }),
      );
      expect(h.mock.update).toHaveBeenCalledWith(
        Transaction,
        { id: TX, userId: USER },
        expect.objectContaining({ isTransfer: true, categoryId }),
      );
    };

    it("writes the category it names on both legs when the row already holds it", async () => {
      const h = harness({ amount: "-640.1500" as never, categoryId: CAT });
      await run(
        h,
        rule("PRINCIPAL: *", [
          {
            type: "convert_to_transfer",
            toAccountId: LOAN,
            clearCategory: true,
            categoryId: CAT,
          },
        ]),
      );
      legsHold(h, CAT);
    });

    it("keeps the row's category on both legs when a later rule puts it back", async () => {
      const h = harness({ amount: "-640.1500" as never, categoryId: CAT });
      const putBack = {
        ...rule("PRINCIPAL: *", [
          { type: "set_category", categoryId: CAT, onlyIfEmpty: false },
        ]),
        id: uuid(12),
        position: 1,
      } as TransactionRule;
      // The category `set_category` names is the person's.
      (
        h.mock.getRepository(Category) as unknown as { find: jest.Mock }
      ).find.mockResolvedValue([
        { id: CAT, userId: USER, name: "Loan", parentId: null },
      ]);
      await h.service.applyToNew(h.m, USER, [TX], "create", {
        rules: [convert, putBack],
      });
      legsHold(h, CAT);
    });
  });

  describe("split", () => {
    const split = rule(SPLIT_PATTERN, [SPLIT]);
    it("adds only missing tags on stored lines", async () => {
      const h = harness({ isSplit: true });
      h.mock.query.mockResolvedValue([
        { parent: TX, id: "s1", tags: [uuid(42)] },
        { parent: TX, id: "s2", tags: ["other"] },
      ]);
      await run(
        h,
        rule(SPLIT_PATTERN, [
          { type: "add_tags", tagIds: [uuid(42)], applyToSplits: true },
        ]),
      );
      expect(h.addSplitTags.mock.calls).toEqual([
        [h.m, USER, ["s2"], [uuid(42)]],
      ]);
      expect(h.setSplitTags).not.toHaveBeenCalled();
    });

    it("stores separate history for the split and the rule tagging its new lines", async () => {
      const h = harness({}, [], false, [uuid(42)]);
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      const tagIds = [uuid(42)];
      const tagRule = {
        ...rule(SPLIT_PATTERN, [
          { type: "add_tags", tagIds, applyToSplits: true },
        ]),
        id: uuid(12),
      };
      const [result] = await h.service.applyToNew(h.m, USER, [TX], "create", {
        rules: [split, tagRule],
      });
      expect(result.effects.trace[0].changes.structure?.after).toMatchObject({
        lineIds: ["s1", "s2"],
        counterpartIds: [COUNTERPART],
      });
      expect(result.effects.trace[0].changes.structure?.after).not.toEqual(
        result.effects.changes.structure,
      );
      expect(h.mock.insert).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ ruleId: RULE_ID }),
        expect.objectContaining({
          ruleId: tagRule.id,
          changes: { plannedSplitTagIds: tagIds },
        }),
      ]);
    });

    it("merges shared tags with the individual tags on each line", async () => {
      const h = harness();
      h.splits.createSplits.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);
      await run(
        h,
        rule(SPLIT_PATTERN, [
          { type: "add_tags", tagIds: [uuid(42)], applyToSplits: true },
          {
            type: "split",
            parts: [
              { amount: "{principal}", categoryId: CAT, tagIds: [uuid(41)] },
              { amount: "{interest}", categoryId: CAT, tagIds: [uuid(42)] },
            ],
          },
        ]),
      );
      expect(h.setSplitTags.mock.calls).toEqual([
        ["s1", [uuid(41), uuid(42)], USER, undefined],
        ["s2", [uuid(42)], USER, undefined],
      ]);
    });

    it("tags every created line and its transfer counterpart", async () => {
      const h = harness();
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      await run(
        h,
        rule(SPLIT_PATTERN, [
          SPLIT,
          { type: "add_tags", tagIds: [uuid(42)], applyToSplits: true },
        ]),
      );
      expect(h.setSplitTags.mock.calls).toEqual([
        ["s1", [uuid(42)], USER, undefined],
        ["s2", [uuid(42)], USER, undefined],
      ]);
      expect(h.setTransactionTags).toHaveBeenCalledWith(
        COUNTERPART,
        [uuid(42)],
        USER,
        undefined,
      );
    });

    it("keeps split tags independent and mirrors only the transfer tags", async () => {
      const h = harness();
      const queryRunner = { isTransactionActive: true };
      Object.assign(h.mock, { queryRunner });
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      const { applied } = await run(
        h,
        rule(SPLIT_PATTERN, [
          {
            type: "split",
            parts: [
              {
                amount: "{principal}",
                transferAccountId: LOAN,
                tagIds: [uuid(41)],
              },
              {
                amount: "{interest}",
                categoryId: CAT,
                tagIds: [uuid(42), uuid(43), uuid(42)],
              },
            ],
          },
        ]),
      );
      h.mock.find.mockImplementation(async (entity: unknown) =>
        entity === Tag ? [{ id: uuid(42), name: "Family" }] : [],
      );
      const labels = await h.service.labelsFor(h.m, USER, applied.effects, []);
      expect(labels.tags).toEqual({ [uuid(42)]: "Family" });
      expect(h.setSplitTags.mock.calls).toEqual([
        ["s1", [uuid(41)], USER, queryRunner],
        ["s2", [uuid(42), uuid(43)], USER, queryRunner],
      ]);
      expect(h.setTransactionTags.mock.calls).toEqual([
        [COUNTERPART, [uuid(41)], USER, queryRunner],
      ]);
    });

    it("validates and creates the mapped parts, then flags the row", async () => {
      const h = harness();
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      h.splits.createSplits.mockImplementation(async (...args: unknown[]) => {
        (args[8] as Set<string>).add(LOAN);
        return [
          { id: "s1", linkedTransactionId: COUNTERPART },
          { id: "s2", linkedTransactionId: null },
        ];
      });
      const { applied } = await run(h, split);

      const parts = [
        { amount: -1200.5, transferAccountId: LOAN },
        { amount: -300.25, categoryId: CAT, memo: "interest" },
      ];
      expect(h.splits.validateSplits).toHaveBeenCalledWith(parts, -1500.75, {
        code: "PLN",
        decimalPlaces: null,
      });
      expect(h.splits.createSplits).toHaveBeenCalledWith(
        TX,
        parts,
        USER,
        OWN,
        new Date("2020-01-15"),
        row().payeeName,
        null,
        { parentStatus: "UNRECONCILED" },
        expect.any(Set),
      );
      expect(h.mock.update).toHaveBeenCalledWith(
        Transaction,
        { id: TX, userId: USER },
        { isSplit: true, categoryId: null },
      );
      expect(applied.affectedAccountIds).toEqual([LOAN]);
      expect(applied.effects.changes.structure).toMatchObject({
        kind: "split",
        counterpartIds: [COUNTERPART],
      });
    });

    it("writes a transfer part's payee on its counterpart leg, owner-scoped", async () => {
      const h = harness();
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      await run(h, split);

      expect(h.mock.update).toHaveBeenCalledWith(
        Transaction,
        { id: COUNTERPART, userId: USER },
        { payeeId: PAYEE_OVER, payeeName: "Loan overpayment" },
      );
    });

    it("leaves a counterpart's payee alone when its part names none", async () => {
      const h = harness();
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: COUNTERPART_2 },
      ]);
      const noPayee = rule(SPLIT_PATTERN, [
        {
          type: "split",
          parts: [
            { amount: "{principal}", transferAccountId: LOAN },
            { amount: "{interest}", categoryId: CAT },
          ],
        },
      ]);
      const { applied } = await run(h, noPayee);
      expect(
        h.mock.update.mock.calls.filter(
          (call) =>
            (call[1] as { id: string }).id === COUNTERPART &&
            "payeeId" in (call[2] as object),
        ),
      ).toEqual([]);
      expect(applied.effects.changes.structure).toMatchObject({
        counterpartIds: [COUNTERPART],
      });
    });

    it("hands the split service the row's own payee and status", async () => {
      const h = harness({ payeeId: "payee-set" });
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      await run(h, split);
      expect(h.splits.createSplits).toHaveBeenCalledWith(
        TX,
        expect.anything(),
        USER,
        OWN,
        expect.any(Date),
        row().payeeName,
        "payee-set",
        expect.anything(),
        expect.any(Set),
      );
    });
  });

  describe("split on several rows of one account", () => {
    it("reads the account's currency places once for the whole apply run", async () => {
      const ids = [TX, uuid(22), uuid(23)];
      const h = harness();
      h.mock.find.mockImplementation(async (entity: unknown) =>
        entity === Transaction ? ids.map((id) => row({ id })) : [],
      );
      h.mock.findOne.mockImplementation(
        async (entity: unknown, options?: { where?: { id?: string } }) =>
          entity === Transaction ? row({ id: options?.where?.id ?? TX }) : null,
      );
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: COUNTERPART },
        { id: "s2", linkedTransactionId: null },
      ]);
      const places = (
        h.m as unknown as {
          getRepository: (e: unknown) => { query: jest.Mock };
        }
      ).getRepository(Currency).query;
      places.mockClear();

      const applied = await h.service.applyToNew(h.m, USER, ids, "create", {
        rules: [rule(SPLIT_PATTERN, [SPLIT])],
      });

      expect(applied).toHaveLength(3);
      expect(h.splits.createSplits).toHaveBeenCalledTimes(3);
      expect(h.splits.validateSplits).toHaveBeenCalledTimes(3);
      expect(places).toHaveBeenCalledTimes(1);
    });
  });

  describe("a split part past the row currency's precision", () => {
    const fixed = rule(SPLIT_PATTERN, [
      {
        type: "split",
        parts: [
          { amount: "12.12345", categoryId: CAT },
          { amount: "rest", categoryId: CAT },
        ],
      },
    ]);

    it("is skipped with its reason, so the create goes through unsplit instead of throwing", async () => {
      const h = harness({}, [{ code: "PLN", decimalPlaces: 2 }], true);
      const { applied } = await run(h, fixed);

      expect(h.splits.validateSplits).not.toHaveBeenCalled();
      expect(h.splits.createSplits).not.toHaveBeenCalled();
      expect(applied.effects.changes.structure).toBeUndefined();
      expect(
        applied.effects.trace.flatMap((t) => t.skipped.map((x) => x.reason)),
      ).toEqual(["split_amount_precision"]);
    });

    it("is written when the parts fit the precision", async () => {
      const h = harness({}, [{ code: "PLN", decimalPlaces: 2 }], true);
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: null },
        { id: "s2", linkedTransactionId: null },
      ]);
      await run(
        h,
        rule(SPLIT_PATTERN, [
          {
            type: "split",
            parts: [
              { amount: "12.1234", categoryId: CAT },
              { amount: "rest", categoryId: CAT },
            ],
          },
        ]),
      );

      expect(h.splits.validateSplits).toHaveReturned();
      expect(h.splits.createSplits).toHaveBeenCalledTimes(1);
    });
  });

  describe("split on a coin account", () => {
    const BTC = [{ code: "BTC", decimalPlaces: 8 }];
    const split = rule(SPLIT_PATTERN, [
      {
        type: "split",
        parts: [
          { amount: "{principal}", categoryId: CAT },
          { amount: "{interest}", categoryId: CAT, description: "interest" },
        ],
      },
    ]);

    it("validates an eight-place line against the parent currency's places", async () => {
      const h = harness(
        {
          currencyCode: "BTC",
          amount: "-0.00000008" as never,
          payeeName: "PRINCIPAL: 0,00000005 INTEREST: 0,00000003PENALTY: 0,00",
        },
        BTC,
        true,
      );
      h.splits.createSplits.mockResolvedValue([
        { id: "s1", linkedTransactionId: null },
        { id: "s2", linkedTransactionId: null },
      ]);
      await run(h, split);

      expect(h.splits.validateSplits).toHaveBeenCalledWith(
        [
          { amount: -0.00000005, categoryId: CAT },
          { amount: -0.00000003, categoryId: CAT, memo: "interest" },
        ],
        -0.00000008,
        { code: "BTC", decimalPlaces: 8 },
      );
      expect(h.splits.validateSplits).toHaveReturned();
      expect(h.splits.createSplits).toHaveBeenCalledTimes(1);
    });

    it("refuses a nine-place line before anything is written", async () => {
      const h = harness(
        { currencyCode: "BTC", amount: "-0.00000008" as never },
        BTC,
        true,
      );
      const plan = {
        kind: "split" as const,
        parts: [
          {
            amount: -0.000000051,
            categoryId: CAT,
            transferAccountId: null,
            memo: null,
            payeeId: null,
          },
          {
            amount: -0.000000029,
            categoryId: CAT,
            transferAccountId: null,
            memo: null,
            payeeId: null,
          },
        ],
      };

      await expect(
        (
          h.service as unknown as {
            writeSplit: (
              m: unknown,
              userId: string,
              id: string,
              plan: unknown,
            ) => Promise<unknown>;
          }
        ).writeSplit(h.m, USER, TX, plan),
      ).rejects.toThrow(/splits\[0\]\.amount.*more decimal places than BTC/);
      expect(h.splits.createSplits).not.toHaveBeenCalled();
      expect(h.mock.update).not.toHaveBeenCalled();
    });
  });

  /**
   * INV-RULE-001: the plan read its target accounts without a lock. They are
   * row-locked before the first write and read again; one closed since is a
   * skipped action (`transfer_account_unavailable`), never a failed create.
   */
  describe("a target account closed between the plan and the write", () => {
    const convert = rule("PRINCIPAL: *", [
      { type: "convert_to_transfer", toAccountId: LOAN, clearCategory: true },
    ]);
    /** The plan's read finds the loan open; the read under the lock, closed. */
    const closedUnderLock = (h: ReturnType<typeof harness>) => {
      const accounts = h.mock.getRepository(Account) as { find: jest.Mock };
      accounts.find
        .mockResolvedValueOnce([{ id: LOAN, currencyCode: "PLN" }])
        .mockResolvedValueOnce([]);
    };

    afterEach(() => {
      (lockAccountsForBalanceWrite as jest.Mock).mockReset();
      (lockAccountsForBalanceWrite as jest.Mock).mockResolvedValue(undefined);
    });

    it("locks the rules' open targets, owner-scoped, before the row's first rule write", async () => {
      const h = harness({ amount: "-640.1500" as never });
      const order: string[] = [];
      (lockAccountsForBalanceWrite as jest.Mock).mockImplementation(
        async () => {
          order.push("lock");
        },
      );
      for (const write of ["save", "update", "insert"] as const) {
        const original = h.mock[write].getMockImplementation() as (
          ...a: unknown[]
        ) => Promise<never>;
        h.mock[write].mockImplementation((async (...args: unknown[]) => {
          order.push(write);
          return original(...args);
        }) as never);
      }

      // The conversion's payee is written in the patch, before the structure.
      await run(
        h,
        rule("PRINCIPAL: *", [
          {
            type: "convert_to_transfer",
            toAccountId: LOAN,
            clearCategory: true,
            payeeId: PAYEE_OVER,
          },
        ]),
      );

      // The planner's lock comes first, before any write; the conversion
      // takes the same lock again before it reads the target (re-entrant in
      // one transaction), never another account.
      expect((lockAccountsForBalanceWrite as jest.Mock).mock.calls).toEqual([
        [h.m, [LOAN], USER],
        [h.m, [LOAN], USER],
      ]);
      expect(order[0]).toBe("lock");
      expect(order).toEqual(
        expect.arrayContaining(["update", "save", "insert"]),
      );
    });

    it("skips a conversion whose target closed: no counterpart, no balance, the create stands", async () => {
      const h = harness({ amount: "-640.1500" as never });
      closedUnderLock(h);

      const { applied } = await run(h, convert);

      expect(h.mock.save).not.toHaveBeenCalled();
      expect(h.accounts.updateBalance).not.toHaveBeenCalled();
      expect(applied.affectedAccountIds).toEqual([]);
      expect(applied.effects.changes.structure).toBeUndefined();
      expect(applied.effects.trace[0].skipped).toEqual([
        expect.objectContaining({
          type: "convert_to_transfer",
          reason: "transfer_account_unavailable",
        }),
      ]);
    });

    it("skips a split whose transfer part targets it: no lines written", async () => {
      const h = harness();
      closedUnderLock(h);

      const { applied } = await run(h, rule(SPLIT_PATTERN, [SPLIT]));

      expect(h.splits.createSplits).not.toHaveBeenCalled();
      expect(applied.affectedAccountIds).toEqual([]);
      expect(applied.effects.trace[0].skipped).toEqual([
        expect.objectContaining({
          type: "split",
          reason: "transfer_account_unavailable",
        }),
      ]);
    });

    it("plans no second time when the target is open under the lock", async () => {
      const h = harness({ amount: "-640.1500" as never });
      const planned = jest.spyOn(h.service, "planResolved");

      await run(h, convert);

      expect(planned).toHaveBeenCalledTimes(1);
    });
  });

  /** The planner behind `applyToNew` over several rows of one call. */
  describe("openRuleTargetsPlanner", () => {
    const A = uuid(41);
    const B = uuid(42);
    const transferTo = (accountId: string): RuleEffects =>
      ({
        changes: {
          structure: {
            kind: "transfer",
            accountId,
            clearCategory: true,
            amount: 1,
          },
        },
      }) as unknown as RuleEffects;
    const plain = { changes: {} } as unknown as RuleEffects;
    const manager = (open: string[]) => ({
      getRepository: jest.fn(() => ({
        find: jest.fn().mockResolvedValue(open.map((id) => ({ id }))),
      })),
    });
    const offered = new Map([
      [B, { currencyCode: "PLN" }],
      [A, { currencyCode: "PLN" }],
    ]);

    afterEach(() => (lockAccountsForBalanceWrite as jest.Mock).mockClear());

    it("takes no lock for a plan with no structure", async () => {
      const plan = openRuleTargetsPlanner(
        manager([A, B]) as never,
        USER,
        offered,
      );
      expect(await plan(async () => plain)).toBe(plain);
      expect(lockAccountsForBalanceWrite).not.toHaveBeenCalled();
    });

    it("locks every offered target in one statement, once for all the rows of the call", async () => {
      const m = manager([A, B]);
      const plan = openRuleTargetsPlanner(m as never, USER, offered);

      await plan(async () => transferTo(B));
      await plan(async () => transferTo(A));

      expect(lockAccountsForBalanceWrite).toHaveBeenCalledTimes(1);
      expect(lockAccountsForBalanceWrite).toHaveBeenCalledWith(
        m,
        expect.arrayContaining([A, B]),
        USER,
      );
    });

    it("plans again without a target found closed, and the later rows never see it", async () => {
      const plan = openRuleTargetsPlanner(manager([A]) as never, USER, offered);
      const seen: string[][] = [];
      const planner = async (accounts: ReadonlyMap<string, unknown>) => {
        seen.push([...accounts.keys()]);
        return accounts.has(B) ? transferTo(B) : transferTo(A);
      };

      expect(await plan(planner)).toEqual(transferTo(A));
      await plan(planner);

      expect(seen).toEqual([[B, A], [A], [A]]);
    });
  });

  it("a rule without a structural action writes no structure and reports no account", async () => {
    const h = harness();
    const [applied] = await h.service.applyToNew(h.m, USER, [TX], "create", {
      rules: [
        rule("PRINCIPAL*", [
          { type: "set_category", categoryId: CAT, onlyIfEmpty: false },
        ]),
      ],
    });
    expect(applied.affectedAccountIds).toEqual([]);
    expect(h.accounts.updateBalance).not.toHaveBeenCalled();
    expect(h.splits.createSplits).not.toHaveBeenCalled();
  });

  it("applyToNewTransfer never writes a structure (refused on a transfer leg)", async () => {
    const h = harness({ isTransfer: true, linkedTransactionId: "other" });
    const loaded = jest.spyOn(h.service, "loadRulesFor").mockResolvedValue([
      rule("*", [
        {
          type: "convert_to_transfer",
          toAccountId: LOAN,
          clearCategory: true,
        },
      ]),
    ]);
    const applied = await h.service.applyToNewTransfer(h.m, {
      fromLegId: TX,
      toLegId: uuid(22),
      fromOwnerId: USER,
      toOwnerId: USER,
    });
    expect(loaded).toHaveBeenCalled();
    expect(applied.every((a) => a.affectedAccountIds.length === 0)).toBe(true);
    expect(h.accounts.updateBalance).not.toHaveBeenCalled();
    expect(h.splits.createSplits).not.toHaveBeenCalled();
    expect(h.mock.create).not.toHaveBeenCalled();
  });
});
