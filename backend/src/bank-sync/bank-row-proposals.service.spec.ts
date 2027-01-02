import { ConfigService } from "@nestjs/config";
import { AccountType } from "../accounts/entities/account.entity";
import { AiActionBuilderService } from "../ai/actions/ai-action-builder.service";
import { AiActionSigningService } from "../ai/actions/ai-action-signing.service";
import { AiReviewRequest } from "../ai-review/ai-review-request.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import * as pairs from "./bank-row-pairs";
import type { WaitingPair } from "./bank-row-pairs";
import { DEFAULT_BANK_ROW_REASON } from "./bank-row-decisions.types";
import { BankRowProposalsService } from "./bank-row-proposals.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const ACCOUNT = "a0000000-0000-4000-8000-000000000001";
const ROW = "b0000000-0000-4000-8000-000000000001";
const ROW_2 = "b0000000-0000-4000-8000-000000000002";
const TX = "c0000000-0000-4000-8000-000000000001";
const REQUEST = "d0000000-0000-4000-8000-000000000001";
const PROPOSER = {
  key: "pat:1",
  source: "mcp" as const,
  name: "Claude Desktop",
};

function pair(
  id = ROW,
  existing: Partial<WaitingPair["existing"]> = {},
): WaitingPair {
  return {
    row: {
      id,
      bankAccountId: "bank-1",
      accountId: ACCOUNT,
      accountType: AccountType.CHEQUING,
      currencyCode: "PLN",
      externalKey: `ref:${id}`,
      transactionDate: "2026-12-10",
      amount: -50,
      payeeText: "SHOP 1",
      description: "Card",
      referenceNumber: "BANK-1",
    },
    existing: {
      id: TX,
      transactionDate: "2026-12-08",
      amount: -50,
      payeeName: "Shop",
      categoryName: "Food",
      description: null,
      referenceNumber: null,
      status: TransactionStatus.UNRECONCILED,
      isTransfer: false,
      isSplit: false,
      transferAccountName: null,
      transferAccountId: null,
      externalId: "secret-fitid",
      ...existing,
    },
  };
}

describe("BankRowProposalsService", () => {
  const { manager, dataSource } = createScopedDbMocks();
  const requests = { enqueueBankMatch: jest.fn() };
  const signing = new AiActionSigningService({
    get: () => "test-secret-key-at-least-32-chars-long!!",
  } as unknown as ConfigService);
  const service = new BankRowProposalsService(
    dataSource as never,
    requests as never,
    new AiActionBuilderService(signing),
  );
  let load: jest.SpyInstance;
  let loadProposed: jest.SpyInstance;
  let answers: [string, unknown[]][];

  beforeEach(() => {
    jest.clearAllMocks();
    load = jest.spyOn(pairs, "loadWaitingPairs").mockResolvedValue([pair()]);
    loadProposed = jest
      .spyOn(pairs, "loadProposedPair")
      .mockResolvedValue(pair());
    answers = [];
    manager.query.mockImplementation(
      async (sql: string) =>
        answers.find(([needle]) => String(sql).includes(needle))?.[1] ?? [],
    );
    requests.enqueueBankMatch.mockResolvedValue({ id: REQUEST });
  });

  afterEach(() => {
    load.mockRestore();
    loadProposed.mockRestore();
  });

  describe("list", () => {
    const accounts = (rows: unknown[]) =>
      answers.push(["b.held_duplicate_count AS held", rows]);

    it("shows each row beside its entry, and neither the ledger key nor the entry's external id", async () => {
      accounts([{ account_id: ACCOUNT, name: "Checking", held: 1, stored: 1 }]);
      const listed = await service.list(USER);
      expect(listed.rows).toEqual([
        {
          rowId: ROW,
          account: "Checking",
          bankRow: {
            date: "2026-12-10",
            amount: "-50.0000",
            currencyCode: "PLN",
            payee: "SHOP 1",
            description: "Card",
            reference: "BANK-1",
          },
          registerEntry: {
            transactionId: TX,
            date: "2026-12-08",
            payee: "Shop",
            category: "Food",
            description: null,
            reference: null,
            status: "UNRECONCILED",
            isTransfer: false,
            isSplit: false,
            transferAccount: null,
          },
          daysApart: 2,
          allowedDecisions: ["merge", "keep", "except"],
          proposal: "none",
        },
      ]);
      const text = JSON.stringify(listed);
      expect(text).not.toContain("ref:");
      expect(text).not.toContain("secret-fitid");
    });

    it("puts the rows with an open proposal last and says what the person turned down", async () => {
      accounts([{ account_id: ACCOUNT, name: "Checking", held: 2, stored: 2 }]);
      answers.push([
        "DISTINCT ON",
        [
          { row_id: ROW, state: "waiting" },
          { row_id: ROW_2, state: "dismissed" },
        ],
      ]);
      load.mockResolvedValue([pair(ROW), pair(ROW_2)]);
      expect(
        (await service.list(USER)).rows.map((r) => [r.rowId, r.proposal]),
      ).toEqual([
        [ROW_2, "dismissed"],
        [ROW, "waiting"],
      ]);
    });

    it("names the accounts whose held rows are not stored, and asks for no pairs there", async () => {
      accounts([{ account_id: ACCOUNT, name: "Checking", held: 3, stored: 0 }]);
      expect(await service.list(USER)).toEqual({
        rows: [],
        totalCount: 0,
        truncated: false,
        openPreviewFor: ["Checking"],
      });
      expect(load).not.toHaveBeenCalled();
    });

    it("says when there are more than it returns", async () => {
      accounts([{ account_id: ACCOUNT, name: "A", held: 51, stored: 51 }]);
      load.mockResolvedValue(
        Array.from({ length: 51 }, (_, i) => pair(`row-${i}`)),
      );
      const listed = await service.list(USER);
      expect(listed.rows).toHaveLength(50);
      expect(listed).toMatchObject({ totalCount: 51, truncated: true });
    });
  });

  describe("propose", () => {
    const linked = (row: unknown = { account_id: ACCOUNT, is_closed: false }) =>
      answers.push(["FOR UPDATE OF b", row === null ? [] : [row]]);
    const propose = (decision: "merge" | "keep" | "except", reason?: string) =>
      service.propose(USER, PROPOSER, [{ rowId: ROW, decision, reason }]);

    it("stores the decision with what the assistant saw, and writes nothing else", async () => {
      linked();
      expect(await propose("merge", " Same shop ")).toEqual([
        { rowId: ROW, proposed: true },
      ]);
      expect(requests.enqueueBankMatch).toHaveBeenCalledWith(manager, USER, {
        waitingRowId: ROW,
        transactionId: TX,
        instruction: "Same shop",
        claimedBy: "pat:1",
        proposal: expect.objectContaining({
          decision: "merge",
          assistantSource: "mcp",
          assistantName: "Claude Desktop",
          expected: {
            bankDate: "2026-12-10",
            bankAmount: "-50.00000000",
            bankReference: "BANK-1",
            entryDate: "2026-12-08",
            entryAmount: "-50.00000000",
            entryReference: null,
            entryStatus: "UNRECONCILED",
            movesDate: true,
          },
        }),
      });
      const written = manager.query.mock.calls.filter(([sql]) =>
        /^\s*(INSERT|UPDATE|DELETE)/.test(String(sql)),
      );
      expect(written).toEqual([]);
    });

    it("stores a default when no reason was given: the column is not null", async () => {
      linked();
      await propose("keep");
      expect(requests.enqueueBankMatch.mock.calls[0][2].instruction).toBe(
        DEFAULT_BANK_ROW_REASON,
      );
    });

    it.each([
      ["an unknown row", null, "is waiting for a decision"],
      [
        "an unlinked bank account",
        { account_id: null, is_closed: null },
        "is waiting for a decision",
      ],
      [
        "a closed account",
        { account_id: ACCOUNT, is_closed: true },
        "account is closed",
      ],
    ])("refuses %s with the reason", async (_name, row, message) => {
      linked(row);
      const [result] = await propose("merge");
      expect(result).toMatchObject({ rowId: ROW, proposed: false });
      expect(result.error).toContain(message);
      expect(requests.enqueueBankMatch).not.toHaveBeenCalled();
    });

    it("refuses a row that looks like nothing now", async () => {
      linked();
      load.mockResolvedValue([]);
      expect((await propose("merge"))[0].error).toContain("no longer looks");
    });

    it("refuses a merge into a reconciled entry but not keeping it", async () => {
      linked();
      load.mockResolvedValue([
        pair(ROW, { status: TransactionStatus.RECONCILED }),
      ]);
      expect((await propose("merge"))[0].error).toContain("reconciled");
      expect((await propose("keep"))[0].proposed).toBe(true);
    });

    it("refuses a second open proposal, and one refusal does not stop the next item", async () => {
      linked();
      load.mockResolvedValue([pair(ROW), pair(ROW_2)]);
      requests.enqueueBankMatch.mockResolvedValueOnce(null);
      const results = await service.propose(USER, PROPOSER, [
        { rowId: ROW, decision: "merge" },
        { rowId: ROW_2, decision: "merge" },
      ]);
      expect(results[0].error).toContain("already waits");
      expect(results[1]).toEqual({ rowId: ROW_2, proposed: true });
    });

    it("lets a failure of ours through instead of calling it a refusal", async () => {
      linked();
      requests.enqueueBankMatch.mockRejectedValue(new Error("db down"));
      await expect(propose("merge")).rejects.toThrow("db down");
    });
  });

  describe("buildCard", () => {
    const request = (over: Partial<AiReviewRequest> = {}) =>
      Object.assign(new AiReviewRequest(), {
        id: REQUEST,
        transactionId: TX,
        bankSyncWaitingRowId: ROW,
        proposal: {
          decision: "merge",
          expected: pairs.expectationOf(pair()),
          assistantSource: "mcp",
          assistantName: "Claude Desktop",
        },
        ...over,
      });
    beforeEach(() => {
      answers.push([
        "JOIN accounts a ON a.id = b.account_id AND a.user_id = $1",
        [{ id: ACCOUNT, name: "Checking", is_closed: false }],
      ]);
    });

    it("signs the decision with what it was judged on", async () => {
      const action = await service.buildCard(USER, request());
      expect(action.descriptor).toMatchObject({
        type: "decide_bank_row",
        aiReviewRequestId: REQUEST,
        waitingRowId: ROW,
        transactionId: TX,
        decision: "merge",
        expected: pairs.expectationOf(pair()),
      });
      expect(signing.verify(action.descriptor, action.signature)).toBe(true);
      expect(action.preview).toMatchObject({
        accountName: "Checking",
        bankRow: {
          decision: "merge",
          movesDate: true,
          assistantSource: "mcp",
          assistantName: "Claude Desktop",
        },
      });
    });

    it("does not show a connection without a name as the assistant inside Monize", async () => {
      const shownFor = async (proposal: Record<string, unknown>) =>
        (
          await service.buildCard(
            USER,
            request({ proposal: { ...request().proposal, ...proposal } }),
          )
        ).preview.bankRow;
      expect(await shownFor({ assistantName: null })).toMatchObject({
        assistantSource: "mcp",
        assistantName: null,
      });
      expect(
        await shownFor({ assistantSource: "monize", assistantName: null }),
      ).toMatchObject({ assistantSource: "monize", assistantName: null });
    });

    it.each<[string, Partial<WaitingPair["existing"]>]>([
      ["a new date", { transactionDate: "2026-12-09" }],
      ["a new reference", { referenceNumber: "X" }],
      ["a new status", { status: TransactionStatus.CLEARED }],
      ["other legs: it became a transfer", { isTransfer: true }],
    ])("refuses once the entry has %s", async (_name, existing) => {
      loadProposed.mockResolvedValue(pair(ROW, existing));
      await expect(service.buildCard(USER, request())).rejects.toMatchObject({
        status: 409,
      });
    });

    it("asks for the pair the proposal named, and refuses when it no longer fits", async () => {
      loadProposed.mockResolvedValue(null);
      await expect(service.buildCard(USER, request())).rejects.toMatchObject({
        status: 409,
      });
      expect(loadProposed).toHaveBeenCalledWith(
        manager,
        USER,
        ACCOUNT,
        ROW,
        TX,
      );
    });

    it("refuses when the row no longer waits", async () => {
      await expect(
        service.buildCard(USER, request({ bankSyncWaitingRowId: null })),
      ).rejects.toMatchObject({ status: 409 });
      answers.length = 0;
      await expect(service.buildCard(USER, request())).rejects.toMatchObject({
        status: 409,
      });
    });
  });
});
