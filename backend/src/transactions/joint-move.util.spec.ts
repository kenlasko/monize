import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { TransactionStatus } from "./entities/transaction.entity";
import type { Transaction } from "./entities/transaction.entity";
import { assertNothingLeftBehind, movedRowCreateDto } from "./joint-move.util";

describe("joint-move.util", () => {
  const JOINT = "33333333-3333-4333-8333-333333333333";
  const TX = "44444444-4444-4444-8444-444444444444";
  const TARGET = { id: JOINT, currencyCode: "CAD" };

  const row = {
    id: TX,
    accountId: "55555555-5555-4555-8555-555555555555",
    transactionDate: "2026-11-02",
    amount: -42.5,
    currencyCode: "CAD",
    payeeId: "own-payee",
    payeeName: "Grocer",
    categoryId: "own-category",
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: "receipt",
    referenceNumber: null,
    status: TransactionStatus.CLEARED,
    externalId: "bank-7",
    isSplit: false,
  } as unknown as Transaction;

  describe("movedRowCreateDto", () => {
    it("lays the edit over the original, in the target account", () => {
      const dto = movedRowCreateDto(
        row,
        {
          accountId: JOINT,
          amount: -40,
          payeeId: "owner-payee",
          payeeName: "Grocer",
          categoryId: "owner-category",
          description: null as never,
          tagIds: [],
        },
        TARGET,
      );
      expect(dto).toEqual({
        accountId: JOINT,
        transactionDate: "2026-11-02",
        amount: -40,
        currencyCode: "CAD",
        payeeId: "owner-payee",
        payeeName: "Grocer",
        categoryId: "owner-category",
        exchangeRate: undefined,
        originalAmount: null,
        originalCurrencyCode: null,
        description: undefined,
        referenceNumber: undefined,
        status: TransactionStatus.CLEARED,
      });
    });

    it("never carries tags, splits or the external id onto the owner's row", () => {
      const dto = movedRowCreateDto(
        row,
        { accountId: JOINT, tagIds: ["t1"], splits: [] },
        TARGET,
      );
      expect(dto).not.toHaveProperty("tagIds");
      expect(dto).not.toHaveProperty("splits");
      expect(dto).not.toHaveProperty("externalId");
    });

    it("treats an explicitly cleared payee or category as cleared, not as the original's", () => {
      const dto = movedRowCreateDto(
        row,
        {
          accountId: JOINT,
          payeeId: null as never,
          categoryId: null as never,
        },
        TARGET,
      );
      expect(dto.payeeId).toBeUndefined();
      expect(dto.categoryId).toBeUndefined();
      // The pair is the edit's: no name either.
      expect(dto.payeeName).toBeUndefined();
    });

    it("takes the target account's currency when the edit names none", () => {
      const dto = movedRowCreateDto(
        row,
        { accountId: JOINT },
        { id: JOINT, currencyCode: "USD" },
      );
      expect(dto.currencyCode).toBe("USD");
    });

    it("lands a RECONCILED row as CLEARED: it was reconciled against the caller's account", () => {
      expect(
        movedRowCreateDto(
          row,
          { accountId: JOINT, status: TransactionStatus.RECONCILED },
          TARGET,
        ).status,
      ).toBe(TransactionStatus.CLEARED);
      expect(
        movedRowCreateDto(
          { ...row, status: TransactionStatus.RECONCILED } as Transaction,
          { accountId: JOINT },
          TARGET,
        ).status,
      ).toBe(TransactionStatus.CLEARED);
    });

    it("drops the old rate when the edit clears the foreign entry", () => {
      const dto = movedRowCreateDto(
        {
          ...row,
          originalAmount: -37,
          originalCurrencyCode: "USD",
          exchangeRate: 1.35,
        } as unknown as Transaction,
        {
          accountId: JOINT,
          originalAmount: null,
          originalCurrencyCode: null,
        },
        TARGET,
      );
      expect(dto.originalCurrencyCode).toBeNull();
      expect(dto.originalAmount).toBeNull();
      expect(dto.exchangeRate).toBeUndefined();
    });

    it("merges the foreign entry field by field, as an update does", () => {
      const dto = movedRowCreateDto(
        {
          ...row,
          originalAmount: -130,
          originalCurrencyCode: "USD",
          exchangeRate: 0.77,
        } as unknown as Transaction,
        { accountId: JOINT, exchangeRate: 0.78 },
        TARGET,
      );
      expect(dto.originalAmount).toBe(-130);
      expect(dto.originalCurrencyCode).toBe("USD");
      expect(dto.exchangeRate).toBe(0.78);
    });

    it("moves the payee id and name as a pair, never the caller's name beside the owner's id", () => {
      expect(
        movedRowCreateDto(
          row,
          { accountId: JOINT, payeeId: "owner-payee" },
          TARGET,
        ),
      ).toMatchObject({ payeeId: "owner-payee", payeeName: undefined });
      expect(
        movedRowCreateDto(
          row,
          { accountId: JOINT, payeeId: null as never },
          TARGET,
        ),
      ).toMatchObject({ payeeId: undefined, payeeName: undefined });
      // Naming neither keeps the original's pair (its id is then refused by
      // the owner's ledger, inside the create).
      expect(
        movedRowCreateDto(row, { accountId: JOINT }, TARGET),
      ).toMatchObject({
        payeeId: "own-payee",
        payeeName: "Grocer",
      });
    });

    it("keeps a foreign entry as numbers", () => {
      const dto = movedRowCreateDto(
        {
          ...row,
          originalAmount: "-30.00000000",
          originalCurrencyCode: "USD",
          exchangeRate: 1.4166666667,
        } as unknown as Transaction,
        { accountId: JOINT },
        TARGET,
      );
      expect(dto.originalAmount).toBe(-30);
      expect(dto.originalCurrencyCode).toBe("USD");
      expect(dto.exchangeRate).toBe(1.4166666667);
    });
  });

  describe("assertNothingLeftBehind", () => {
    const managerAnswering = (answer: {
      has_tags: boolean;
      has_attachments: boolean;
      has_warranty: boolean;
      has_posting: boolean;
      has_open_review: boolean;
      has_email_receipt: boolean;
      has_shared_expense: boolean;
      has_delivery: boolean;
    }) =>
      ({
        query: jest.fn().mockResolvedValue([answer]),
      }) as unknown as EntityManager;
    const none = {
      has_tags: false,
      has_attachments: false,
      has_warranty: false,
      has_posting: false,
      has_open_review: false,
      has_email_receipt: false,
      has_shared_expense: false,
      has_delivery: false,
    };

    it("passes a row with nothing of the caller's hanging off it", async () => {
      await expect(
        assertNothingLeftBehind(managerAnswering(none), TX, []),
      ).resolves.toBeUndefined();
    });

    it.each([
      [
        "tags on the row",
        { ...none, has_tags: true },
        undefined,
        /Remove its tags/,
      ],
      ["tags in the request", none, ["t1"], /Remove its tags/],
      [
        "attachments",
        { ...none, has_attachments: true },
        undefined,
        /Remove its attachments/,
      ],
      [
        "a linked warranty",
        { ...none, has_warranty: true },
        undefined,
        /Unlink the warranty/,
      ],
      [
        "a scheduled payment it made",
        { ...none, has_posting: true },
        undefined,
        /paid a scheduled transaction/,
      ],
      [
        "an open AI review",
        { ...none, has_open_review: true },
        undefined,
        /AI review of this transaction is still open/,
      ],
      [
        "an email receipt booked to it",
        { ...none, has_email_receipt: true },
        undefined,
        /booked from an email receipt/,
      ],
      [
        "a shared-expense link",
        { ...none, has_shared_expense: true },
        undefined,
        /Unlink it in Shared expenses/,
      ],
      [
        "a tracked delivery",
        { ...none, has_delivery: true },
        undefined,
        /Stop tracking them first/,
      ],
    ])("refuses a row with %s", async (_label, answer, tagIds, message) => {
      const error = await assertNothingLeftBehind(
        managerAnswering(answer),
        TX,
        tagIds,
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toMatch(message);
    });
  });
});
